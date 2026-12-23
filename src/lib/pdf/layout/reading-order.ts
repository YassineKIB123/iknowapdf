/** Text in the order it is read, for formats without pages. */
import { isRunning, type Block, type Figure, type PageLayout, type Paragraph, type Table } from "./page-layout";
import type { PdfPage } from "./read-pages";
import { findRunningText } from "./running-text";
import { findPieces, type Piece } from "./text-pieces";

const textOf = (p: Paragraph, line: number) => p.lines[line].pieces.map((x) => x.text).join(" ").trim();
const lengthOf = (p: Paragraph) => p.lines.reduce((n, l) => n + l.pieces.reduce((m, x) => m + x.text.length, 0), 0);

const PAGE_NUMBER = /^\s*[-\u2013]?\s*(page|seite|p\u00e1gina|\u0441\u0442\u0440(\u0430\u043d\u0438\u0446\u0430|\.)?|\u0635\u0641\u062d\u0629)?\s*\d+\s*((\/|of|de|sur|von|\u0438\u0437|\u0645\u0646)\s*\d+)?\s*[-\u2013]?\s*$/iu;

/** The blocks of every page, with headers and footers only on the first one. */
export function pageBodies(pages: PdfPage[]): Block[][] {
  const running = findRunningText(pages);
  return pages.map((page) => {
    const body = running.body(page);
    if (page !== pages[0]) return body;
    const kept = new Set(body);
    return page.layout.blocks.filter((b) => kept.has(b) || (b.kind === "text" && !PAGE_NUMBER.test(b.lines.map((_, i) => textOf(b, i)).join(" "))));
  });
}

/** Joins paragraphs that go on in the next column or on the next page. */
export function joinBrokenParagraphs(pages: Block[][]): Block[][] {
  /** Paragraphs of every column, in reading order. */
  const parts: Paragraph[][] = [];
  const collect = (blocks: Block[]) => {
    let plain: Paragraph[] = [];
    const flush = () => {
      if (plain.length) parts.push(plain);
      plain = [];
    };
    for (const b of blocks) {
      if (b.kind === "text") plain.push(b);
      else if (b.kind === "columns" && isRunning(b)) {
        flush();
        b.columns.forEach((c) => collect(c.blocks));
      }
    }
    flush();
  };
  pages.forEach(collect);

  const sizes = new Map<number, number>();
  for (const p of parts.flat()) sizes.set(Math.round(p.size * 2), (sizes.get(Math.round(p.size * 2)) ?? 0) + lengthOf(p));
  const body = ([...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 20) / 2;
  const isBody = (p: Paragraph) => Math.abs(p.size - body) < 0.6;

  const joined = new Map<Paragraph, Paragraph>();
  const gone = new Map<Paragraph, Paragraph>();
  let open: Paragraph | undefined;
  for (const part of parts) {
    const texts = part.filter(isBody);
    if (!texts.length) continue;
    const next = texts.find((p) => p.lines.length > 1 || p === texts[0]);
    if (open && next && !next.list && !next.tabs.length && /^["'(\u201c\u2018]?\p{Ll}/u.test(textOf(next, 0))) {
      const head = gone.get(open) ?? open;
      const lines = (joined.get(head) ?? head).lines;
      const last = lines[lines.length - 1];
      const full = last.x1 > open.right - Math.max(12, (open.right - open.left) * 0.12);
      if (full && !/[.!?:;][)"'\u201d\u2019\]]?$/.test(last.pieces.map((x) => x.text).join(" ").trim())) {
        joined.set(head, { ...head, lines: [...lines, ...next.lines] });
        gone.set(next, head);
      }
    }
    open = [...texts].reverse().find((p) => !p.tabs.length);
  }
  if (!joined.size) return pages;
  const rewrite = (blocks: Block[]): Block[] => blocks.flatMap((b): Block[] => {
    if (b.kind === "text") return gone.has(b) ? [] : [joined.get(b) ?? b];
    return b.kind === "columns" && isRunning(b) ? [{ ...b, columns: b.columns.map((c) => ({ ...c, blocks: rewrite(c.blocks) })) }] : [b];
  });
  return pages.map(rewrite);
}

/** Labels inside a chart or drawing, row by row, for formats that leave the picture out. */
export function figureText({ content }: PageLayout, figure: Figure): Piece[][] {
  const { x, y, width, height } = figure.box;
  const glyphs = content.glyphs.filter((g) => figure.ops.has(g.op) && (g.angle || (g.x1 > x && g.x0 < x + width && g.y > y && g.y < y + height + g.size)));
  if (!glyphs.some((g) => /[\p{L}\p{N}]/u.test(g.text))) return [];
  const { pieces, turned } = findPieces({ ...content, glyphs, strokes: [], fills: [] }, false);
  const rows: Piece[][] = [];
  for (const p of pieces) {
    const row = rows[rows.length - 1];
    if (row && p.y - row[0].y < Math.min(p.size, row[0].size) * 0.45) row.push(p);
    else rows.push([p]);
  }
  return [...rows.map((row) => row.sort((a, b) => a.x0 - b.x0)), ...turned.flatMap((t) => t.pieces.map((p) => [p]))];
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

export function tablesIn(blocks: Block[]): Table[] {
  return blocks.flatMap((b): Table[] => (b.kind === "table" ? (b.cells.length === 1 ? tablesIn(b.cells[0].blocks) : [b]) : b.kind === "columns" ? b.columns.flatMap((c) => tablesIn(c.blocks)) : []));
}

const linesIn = (blocks: Block[]): number => sum(blocks.map((b) => (b.kind === "text" ? b.lines.length : b.kind === "table" ? sum(b.cells.map((c) => linesIn(c.blocks))) : b.kind === "columns" ? sum(b.columns.map((c) => linesIn(c.blocks))) : 0)));

/** A form drawn as one large grid: its cells hold whole sections, or nearly nothing. */
const isCrowded = (t: Table) => (t.xs.length > 17 && t.cells.filter((c) => c.blocks.length).length < t.cells.length * 0.35) || t.cells.some((c) => c.blocks.some((b) => b.kind !== "text") && linesIn(c.blocks) >= 12);

/** Pages of boxes and labels, or with tables that share no columns, keep the places of their text instead. */
export function isForm(page: PdfPage, blocks: Block[]): boolean {
  const tables = tablesIn(blocks);
  if (tables.some(isCrowded)) return true;
  const kinds: Table[] = [];
  for (const t of tables) if (!kinds.some((k) => t.xs.every((x) => k.xs.some((other) => Math.abs(other - x) < 5)) || k.xs.every((x) => t.xs.some((other) => Math.abs(other - x) < 5)))) kinds.push(t);
  return page.fixed && kinds.length > 2;
}

export interface PlacedLine {
  /** Position among the places where text starts. */
  col: number;
  paragraph: Paragraph;
  /** Index of the first piece in its line. */
  pieces: Paragraph["lines"][number]["pieces"];
}

export interface PlacedText {
  xs: number[];
  rows: { y: number; size: number; cells: PlacedLine[] }[];
}

/** Every text at the place it had on the page. For forms, where boxes and labels don't make one table. */
export function placeText(blocks: Block[], right: number): PlacedText {
  const found: { paragraph: Paragraph; piece: Paragraph["lines"][number]["pieces"][number] }[] = [];
  const visit = (list: Block[]) => {
    for (const b of list) {
      if (b.kind === "text") for (const l of b.lines) for (const piece of l.pieces) found.push({ paragraph: b, piece });
      else if (b.kind === "table") b.cells.forEach((c) => visit(c.blocks));
      else if (b.kind === "columns") b.columns.forEach((c) => visit(c.blocks));
    }
  };
  visit(blocks);
  // Places where text starts, at least 14 points apart.
  const xs: number[] = [];
  for (const x of found.map((f) => f.piece.x0).sort((a, b) => a - b)) if (!xs.length || x - xs[xs.length - 1] > 14) xs.push(x);
  const rows: PlacedText["rows"] = [];
  for (const f of found.sort((a, b) => a.piece.y - b.piece.y || a.piece.x0 - b.piece.x0)) {
    let row = rows[rows.length - 1];
    if (!row || f.piece.y - row.y > Math.min(row.size, f.piece.size) * 0.45) rows.push((row = { y: f.piece.y, size: f.piece.size, cells: [] }));
    let col = 0;
    while (col + 1 < xs.length && f.piece.x0 >= xs[col + 1] - 0.5) col++;
    const same = row.cells.find((c) => c.col === col);
    if (same) same.pieces = [...same.pieces, f.piece].sort((a, b) => a.x0 - b.x0);
    else row.cells.push({ col, paragraph: f.paragraph, pieces: [f.piece] });
  }
  for (const row of rows) row.cells.sort((a, b) => a.col - b.col);
  return { xs: [...xs, Math.max(right, ...found.map((f) => f.piece.x1))], rows };
}
