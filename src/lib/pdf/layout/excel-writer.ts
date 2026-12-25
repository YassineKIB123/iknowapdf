/**
 * Writes the pages of a PDF as a workbook. Tables get a column of their own for every column, with
 * real numbers and dates; a table that goes on over several pages stays one table. The text around
 * them is kept, one paragraph per row.
 */
import { docFont } from "./doc-fonts";
import { readValue, readValueStyle, type ValueStyle } from "./cell-values";
import { isRunning, type Block, type Figure, type Line, type Paragraph, type Table, type TableCell } from "./page-layout";
import { paragraphsOf, type PdfPage } from "./read-pages";
import { figureText, isForm, joinBrokenParagraphs, pageBodies, placeText, tablesIn } from "./reading-order";
import { cellParagraphs, splitColumns, splitRows, tabbedCells } from "./table-rows";
import { toRuns, type Run, type Unit } from "./text-pieces";
import { buildVocabulary, paragraphText, paragraphUnits, type Vocabulary } from "./word-text";
import { writeWorkbook, type Sheet, type SheetCell } from "./workbook";

/** Space Excel leaves beside the text of a cell. */
const PADDING = 6;
/** Fonts differ a little from the PDF's. */
const SLACK = 1.06;
/** Width of a sheet that only holds text. */
const TEXT_WIDTH = 480;
const DEFAULT_COLUMN = 48;

const lineWidth = (l: Line) => l.x1 - l.x0;
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const textOf = (runs: Run[]) => runs.map((r) => r.text).join("");
const lineHeightOf = (p: Paragraph) => {
  const unit = p.lines[0].pieces[0]?.units.find((u) => u.text.trim());
  return p.size * (unit ? docFont(unit.style.font).lineHeight : 1.2) * 1.04;
};
const isLink = (link: string | undefined) => link !== undefined && /^(https?|mailto|tel|ftp):/i.test(link);

function linkOf(runs: Run[]): string | undefined {
  const links = new Set(runs.filter((r) => r.text.trim()).map((r) => r.style.link));
  const [first] = [...links].filter(isLink);
  return first;
}

/** Cells of a sheet before their columns have widths. */
interface Placed extends SheetCell {
  /** Width of the text on one line, and the height of a line. */
  natural: number;
  lineHeight: number;
  /** Text outside tables: may run over the cells next to it. */
  free?: boolean;
  /** Height of the cell in the PDF. */
  tall?: number;
}

class SheetWriter {
  private cells: Placed[] = [];
  private widths: number[] = [];
  private heights = new Map<number, number>();
  private row = 0;
  /** Left and right edges of the table that sets the columns, and the sheet column it starts at. */
  private guide: { xs: number[]; cols: number[] } | null = null;
  private lastTable: { table: Table; end: number; header: string[] } | null = null;
  private bottom: number | null = null;

  constructor(private page: PdfPage, private readonly vocabulary: Vocabulary, private readonly values: ValueStyle, private readonly rtl: boolean) {}

  /** The table with the most columns decides where columns are. */
  setGuide(blocks: Block[]) {
    let best: Table | null = null;
    for (const table of tablesIn(blocks)) if (!best || table.xs.length > best.xs.length) best = table;
    if (best) this.guide = { xs: best.xs, cols: best.xs.map((_, i) => i) };
  }

  /** Whether this table is the rest of the one the sheet ends with. */
  continues(table: Table): boolean {
    const last = this.lastTable;
    return Boolean(last && last.end === this.row && sameColumns(last.table, table));
  }

  addPage(page: PdfPage, blocks: Block[], continued: boolean) {
    this.page = page;
    if (!continued && this.row) this.row += 1;
    this.bottom = null;
    if (!continued && isForm(page, blocks)) {
      this.form(blocks);
      return;
    }
    const [head, ...rest] = blocks;
    if (continued && head?.kind === "table") {
      this.table(head, 0, true);
      this.bottom = head.bottom;
      this.blocks(rest, 0);
    } else this.blocks(blocks, 0);
  }

  private blocks(blocks: Block[], col: number) {
    for (const block of blocks) {
      if (block.kind === "rule") continue;
      if (block.kind === "figure") {
        this.labels(block, col);
        continue;
      }
      const { bottom } = this;
      const size = block.kind === "text" ? block.size : 10;
      // A clear gap on the page becomes an empty row.
      if (this.row && bottom !== null && (block.top - bottom > size * 1.1 || (block.kind === "table" && block.ruled))) this.row++;
      if (block.kind === "text") this.text(block, col);
      else if (block.kind === "table") {
        const frame = block.cells.length === 1 ? block.cells[0] : null;
        if (frame) this.blocks(frame.blocks, col);
        else this.table(block, col, false);
      } else this.columns(block, col);
      this.bottom = Math.max(this.bottom ?? 0, block.bottom);
    }
  }

  /** Pictures stay out of the sheet, but not the words in them. */
  private labels(figure: Figure, col: number) {
    const rows = figureText(this.page.layout, figure);
    if (rows.length && this.row) this.row++;
    for (const row of rows) {
      row.forEach((piece, i) => {
        const line: Line = { pieces: [piece], x0: piece.x0, x1: piece.x1, y: piece.y, size: piece.size };
        const runs = cleanRuns(piece.units);
        if (textOf(runs).trim()) this.cells.push({ row: this.row, col: col + i, rowSpan: 1, colSpan: 1, runs, natural: lineWidth(line), lineHeight: piece.size * 1.2, ...this.valueOf(runs, true) });
      });
      this.row++;
    }
  }

  private columns(block: Extract<Block, { kind: "columns" }>, col: number) {
    if (isRunning(block)) {
      for (const column of this.rtl ? [...block.columns].reverse() : block.columns) {
        this.bottom = null;
        this.blocks(column.blocks, col);
      }
      return;
    }
    const top = this.row;
    let next = col;
    let deepest = top;
    for (const column of this.rtl ? [...block.columns].reverse() : block.columns) {
      this.row = top;
      this.bottom = null;
      const at = Math.max(next, this.columnAt(column.x0 + 4) ?? 0);
      const before = this.cells.length;
      this.blocks(column.blocks, at);
      deepest = Math.max(deepest, this.row);
      const own = this.cells.slice(before);
      next = Math.max(at + 1, ...own.map((c) => c.col + c.colSpan));
    }
    this.row = deepest;
  }

  /** Sheet column of a place on the page, when a table shows where columns are. */
  private columnAt(x: number): number | null {
    if (!this.guide) return null;
    const { xs, cols } = this.guide;
    if (x < xs[0] - 6 || x > xs[xs.length - 1] + 6) return null;
    let i = 0;
    while (i < xs.length - 2 && x >= xs[i + 1]) i++;
    return this.rtl ? xs.length - 2 - i : cols[i];
  }

  private text(p: Paragraph, col: number) {
    const mark = Boolean(p.list) || p.lines.length === 1 && p.lines[0].pieces.length === 1;
    if (!mark && (p.tabs.length || p.lines.some((l) => l.pieces.length > 1))) {
      this.tabbed(p, col);
      return;
    }
    const units = paragraphUnits(p, this.vocabulary).map((u): Unit => (u.text === "\t" ? { ...u, text: " " } : u));
    const runs = cleanRuns(units);
    if (!textOf(runs).trim()) return;
    const natural = sum(p.lines.map(lineWidth)) + (p.lines.length - 1) * p.size * 0.25;
    const at = p.lines.length === 1 && !p.list && !col ? this.columnOfLine(p) : col;
    this.cells.push({ row: this.row, col: at, rowSpan: 1, colSpan: 1, runs, link: linkOf(runs), natural, lineHeight: lineHeightOf(p), free: true, align: p.align === "center" ? "center" : p.align === "right" ? "right" : undefined, ...this.valueOf(runs, at > 0 && p.lines.length === 1) });
    this.row++;
  }

  /** A short line in the right part of the page goes to the column it stands over. */
  private columnOfLine(p: Paragraph): number {
    if (p.align === "center" || !this.guide) return 0;
    const [line] = p.lines;
    const left = this.guide.xs[0];
    const right = this.guide.xs[this.guide.xs.length - 1];
    if (line.x0 < left + (right - left) * 0.45) return 0;
    return this.columnAt(p.align === "right" ? line.x1 - 4 : line.x0 + 2) ?? 0;
  }

  /** Parts of a line that stand apart get cells of their own. */
  private tabbed(p: Paragraph, col: number) {
    const rows = tabbedCells(p);
    const guided = !col && this.guide ? rows.map((row) => row.map(({ line }) => ({ line, col: this.columnAt((line.x0 + line.x1) / 2), end: this.columnAt(line.x1 - 2) }))) : null;
    const fits = guided?.every((row) => row.every((c, i) => c.col !== null && (!i || (c.end ?? c.col) > (row[i - 1].end ?? row[i - 1].col!))));
    rows.forEach((row, r) => {
      const cells = row.map((c, i) => ({ line: c.line, col: fits ? (guided![r][i].end ?? guided![r][i].col!) : col + c.col }));
      if (this.rtl && !fits) {
        const last = Math.max(...cells.map((c) => c.col));
        for (const c of cells) c.col = last - c.col + col;
      }
      for (const cell of cells) {
        const own: Paragraph = { ...p, lines: [cell.line], tabs: [], list: undefined };
        const runs = cleanRuns(paragraphUnits(own, this.vocabulary));
        if (!textOf(runs).trim()) continue;
        const value = this.valueOf(runs, true);
        this.cells.push({ row: this.row, col: cell.col, rowSpan: 1, colSpan: 1, runs, link: linkOf(runs), natural: lineWidth(cell.line), lineHeight: lineHeightOf(own), align: fits && !value.value && cell.col ? "right" : undefined, ...value });
      }
      this.row++;
    });
  }

  /** Text where it stands on the page, one row per line. */
  private form(blocks: Block[]) {
    const { xs, rows } = placeText(blocks, this.page.width * 0.94);
    for (let i = 0; i + 1 < xs.length; i++) this.widths[i] = Math.max(this.widths[i] ?? 0, xs[i + 1] - xs[i]);
    rows.forEach((row, r) => {
      for (const cell of row.cells) {
        const x1 = Math.max(...cell.pieces.map((p) => p.x1));
        const line: Line = { pieces: cell.pieces, x0: cell.pieces[0].x0, x1, y: row.y, size: row.size };
        const own: Paragraph = { ...cell.paragraph, lines: [line], tabs: [], list: undefined };
        const runs = cleanRuns(paragraphUnits(own, this.vocabulary).map((u) => (u.text === "\t" ? { ...u, text: " " } : u)));
        if (!textOf(runs).trim()) continue;
        // Unlike text, a number needs a column that is wide enough.
        const value = (x1 - line.x0) * SLACK + PADDING < xs[cell.col + 1] - xs[cell.col] ? this.valueOf(runs, true) : {};
        this.cells.push({ row: this.row, col: cell.col, rowSpan: 1, colSpan: 1, runs, link: linkOf(runs), natural: 0, lineHeight: lineHeightOf(own), align: value.value === undefined ? undefined : "left", ...value });
      }
      // Text stands at the bottom of its row.
      const tallest = Math.max(...row.cells.flatMap((c) => c.pieces.map((p) => p.size)));
      this.heights.set(this.row, Math.max(tallest * 1.3, Math.min(40, r ? row.y - rows[r - 1].y : 15)));
      this.row++;
    });
  }

  private table(source: Table, col: number, continued: boolean) {
    let table = splitColumns(splitRows(source));
    const count = table.xs.length - 1;
    const header = rowTexts(table, 0, this.vocabulary);
    if (continued && this.lastTable) {
      // Headings are repeated on every page.
      const same = header.filter(Boolean).length > 0 && header.join("|") === this.lastTable.header.join("|");
      if (same) table = dropRow(table);
    }
    const at = this.columnsFor(table, col);
    const rows = table.ys.length - 1;
    for (let i = 0; i < count; i++) {
      const [from, to] = [at[i], at[i + 1]];
      if (to - from === 1) this.widths[from] = Math.max(this.widths[from] ?? 0, table.xs[i + 1] - table.xs[i]);
    }
    const values = this.columnValues(table);
    for (const cell of table.cells) {
      const first = this.rtl ? count - cell.col - cell.colSpan : cell.col;
      const paragraphs = cellParagraphs(cell);
      const units: Unit[] = [];
      paragraphs.forEach((p) => {
        const own = paragraphUnits(p, this.vocabulary);
        if (!own.length) return;
        if (units.length) units.push({ text: "\n", x0: 0, x1: 0, style: units[units.length - 1].style });
        units.push(...own.map((u) => (u.text === "\t" ? { ...u, text: " " } : u)));
      });
      const runs = cleanRuns(units);
      const value = values.get(cell);
      const [lead] = paragraphs;
      const width = table.xs[cell.col + cell.colSpan] - table.xs[cell.col];
      this.cells.push({
        row: this.row + cell.row, col: at[first], rowSpan: cell.rowSpan, colSpan: at[first + cell.colSpan] - at[first], runs, ...value, link: linkOf(runs),
        align: alignOf(cell, paragraphs, value !== undefined), valign: placeOf(cell, paragraphs), wrap: value === undefined && runs.length > 0,
        shade: cell.shade, borders: this.rtl ? { ...cell.borders, left: cell.borders.right, right: cell.borders.left } : cell.borders,
        natural: Math.max(0, ...paragraphs.map((p) => (p.lines.length === 1 ? sum(p.lines[0].pieces.map((q) => q.x1 - q.x0)) + (p.lines[0].pieces.length - 1) * 4 : 0)).filter((w) => w <= width)), lineHeight: lead ? lineHeightOf(lead) : 0, tall: cell.rowSpan === 1 ? cell.box.height : undefined,
      });
    }
    this.row += rows;
    this.lastTable = { table: source, end: this.row, header: continued && this.lastTable ? this.lastTable.header : header };
  }

  /** Sheet columns of the column edges of a table: those of the main table when they are the same places. */
  private columnsFor(table: Table, col: number): number[] {
    const own = table.xs.map((_, i) => col + i);
    if (!this.guide || table.xs === this.guide.xs || this.rtl) return own;
    const { xs, cols } = this.guide;
    const matched = table.xs.map((x) => xs.findIndex((g) => Math.abs(g - x) < 5));
    return matched.every((m, i) => m >= 0 && (!i || m > matched[i - 1])) && cols[matched[0]] >= col ? matched.map((m) => cols[m]) : own;
  }

  private columnValues(table: Table): Map<TableCell, { value: number; format: string }> {
    const found = new Map<TableCell, { value: number; format: string }>();
    for (let c = 0; c + 1 < table.xs.length; c++) {
      const read = table.cells.filter((cell) => cell.col === c).map((cell) => ({ cell, text: cellParagraphs(cell).map((p) => paragraphText(p, this.vocabulary)).join("\n").trim() })).filter((r) => r.text);
      // Codes: 00123 next to 10456.
      if (read.some((r) => /^0\d+$/.test(r.text))) continue;
      const numbers = read.map((r) => ({ ...r, value: readValue(r.text, this.values) })).filter((r) => r.value);
      // "(1)" down a whole column numbers the rows; between other numbers it is negative.
      const counted = numbers.length > 0 && numbers.every((r) => /^\(\d{1,3}\)$/.test(r.text));
      if (!counted) for (const r of numbers) found.set(r.cell, r.value!);
    }
    return found;
  }

  private valueOf(runs: Run[], inTable: boolean): Partial<SheetCell> {
    if (!inTable) return {};
    const text = textOf(runs).trim();
    if (/^\(\d{1,3}\)$/.test(text)) return {};
    return readValue(text, this.values) ?? {};
  }

  /** Text at an angle, and labels of pictures beside the text, go below the rest. */
  addLoose(page: PdfPage) {
    for (const figure of page.layout.floats) this.labels(figure, 0);
    for (const { pieces } of page.layout.turned) {
      for (const piece of pieces) {
        const runs = cleanRuns(piece.units);
        if (!textOf(runs).trim()) continue;
        this.cells.push({ row: this.row, col: 0, rowSpan: 1, colSpan: 1, runs, natural: piece.x1 - piece.x0, lineHeight: piece.size * 1.2, free: true });
        this.row++;
      }
    }
  }

  get empty() {
    return !this.cells.length;
  }

  finish(name: string): Sheet {
    const { cells, widths } = this;
    const count = Math.max(1, ...cells.map((c) => c.col + c.colSpan));
    const hasTable = widths.some((w) => w > 0);
    for (const c of cells) c.runs = readable(c.runs, c.shade);
    // Columns are wide enough for their numbers and short texts.
    for (const c of cells) {
      if (c.free && c.value === undefined) continue;
      const wanted = c.natural * SLACK + PADDING;
      if (c.colSpan === 1) widths[c.col] = Math.max(widths[c.col] ?? 0, c.wrap || c.value !== undefined ? wanted : Math.min(wanted, 260));
      else {
        const have = sum(Array.from({ length: c.colSpan }, (_, i) => widths[c.col + i] ?? 0));
        if (c.value !== undefined && wanted > have) widths[c.col + c.colSpan - 1] = (widths[c.col + c.colSpan - 1] ?? 0) + wanted - have;
      }
    }
    for (let i = 0; i < count; i++) widths[i] ??= DEFAULT_COLUMN;
    if (count === 1 && !hasTable) widths[0] = TEXT_WIDTH;
    for (const c of cells) if (c.value === undefined && !c.free && !c.wrap && c.natural * SLACK + PADDING > widths[c.col]) c.wrap = true;

    const taken = new Set(cells.filter((c) => c.runs.length).flatMap((c) => Array.from({ length: c.rowSpan * c.colSpan }, (_, i) => `${c.row + Math.floor(i / c.colSpan)},${c.col + (i % c.colSpan)}`)));
    for (const c of cells) {
      if (!c.free || c.value !== undefined) continue;
      // Free text runs over empty cells to its right; longer text gets a merged cell and wraps.
      let end = c.col + 1;
      let room = widths[c.col];
      const wanted = c.natural * SLACK + PADDING;
      const last = Math.max(count, c.col + 1);
      const enough = c.align || wanted > sum(widths.slice(c.col, last)) ? last : c.col + 1;
      while (!taken.has(`${c.row},${end}`) && (end < enough || (end >= count && room < TEXT_WIDTH * 0.9 && wanted > room))) {
        widths[end] ??= DEFAULT_COLUMN;
        room += widths[end];
        end++;
      }
      const blocked = taken.has(`${c.row},${end}`);
      if (c.align === "right" && c.col > 0) continue;
      if (wanted > room && (enough === last || blocked)) {
        c.colSpan = end - c.col;
        c.wrap = true;
        c.valign = "top";
        const lines = Math.ceil((c.natural * SLACK) / Math.max(20, room - PADDING) + 0.15);
        if (c.colSpan > 1) this.heights.set(c.row, Math.max(this.heights.get(c.row) ?? 0, lines * c.lineHeight + 2));
      } else if (c.align && end - c.col > 1) c.colSpan = end - c.col;
    }
    // Rows keep the height they had, unless the text needs more.
    const tall = new Map<number, number>();
    const unsure = new Set<number>();
    for (const c of cells) {
      if (c.tall === undefined) continue;
      tall.set(c.row, Math.max(tall.get(c.row) ?? 0, c.tall));
      const lines = textOf(c.runs).split("\n");
      const width = sum(widths.slice(c.col, c.col + c.colSpan)) - PADDING;
      const estimate = sum(lines.map((l) => Math.max(1, Math.ceil((l.length * (c.runs[0]?.style.size ?? 10) * 0.52) / Math.max(10, width)))));
      if (c.runs.length && estimate * c.lineHeight > c.tall + 1) unsure.add(c.row);
    }
    for (const [row, height] of tall) if (!unsure.has(row) && height > 8) this.heights.set(row, Math.max(this.heights.get(row) ?? 0, height));
    return { name, cells, widths, heights: this.heights, landscape: this.page.width > this.page.height, rtl: this.rtl };
  }
}

/** Runs without spaces around the text, and without the marks only Word understands. */
function cleanRuns(units: Unit[]): Run[] {
  const own = units.map((u) => (/[\u00ad\u200b]/.test(u.text) ? { ...u, text: u.text.replace(/[\u00ad\u200b]/g, "") } : u)).filter((u) => u.text);
  let [start, end] = [0, own.length];
  while (start < end && !own[start].text.trim()) start++;
  while (end > start && !own[end - 1].text.trim()) end--;
  return toRuns(own.slice(start, end));
}

/** Yellow or white text only shows on the dark background it had. */
function readable(runs: Run[], shade: string | undefined): Run[] {
  const light = (color: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255);
    return 0.2126 * r ** 2.2 + 0.7152 * g ** 2.2 + 0.0722 * b ** 2.2;
  };
  const ground = light(shade ?? "#ffffff");
  return runs.map((r) => {
    const own = light(r.style.color);
    return (Math.max(own, ground) + 0.05) / (Math.min(own, ground) + 0.05) < 1.6 ? { ...r, style: { ...r.style, color: ground > 0.4 ? "#000000" : "#ffffff" } } : r;
  });
}

/** The same columns at the same distances. */
export function sameColumns(a: Table, b: Table): boolean {
  if (a.xs.length !== b.xs.length || a.xs.length < 3) return false;
  const shift = b.xs[0] - a.xs[0];
  return a.xs.every((x, i) => Math.abs(b.xs[i] - x - shift) < 4);
}

function rowTexts(table: Table, row: number, vocabulary: Vocabulary): string[] {
  return Array.from({ length: table.xs.length - 1 }, (_, c) => {
    const cell = table.cells.find((k) => k.row === row && k.col === c);
    return cell ? cellParagraphs(cell).map((p) => paragraphText(p, vocabulary)).join(" ").trim() : "";
  });
}

function dropRow(table: Table): Table {
  const cells = table.cells.flatMap((c) => (c.row ? [{ ...c, row: c.row - 1 }] : c.rowSpan > 1 ? [{ ...c, rowSpan: c.rowSpan - 1 }] : []));
  return { ...table, ys: table.ys.slice(1), cells };
}

function alignOf(cell: TableCell, paragraphs: Paragraph[], number: boolean): SheetCell["align"] {
  const lines = paragraphs.flatMap((p) => p.lines);
  if (!lines.length) return undefined;
  const left = Math.min(...lines.map((l) => l.x0)) - cell.box.x;
  const right = cell.box.x + cell.box.width - Math.max(...lines.map((l) => l.x1));
  const align = paragraphs.every((p) => p.align === "center") || (lines.length === 1 && Math.abs(left - right) < 2.5 && left > 6) ? "center" : paragraphs.every((p) => p.align === "right") || (lines.length === 1 && left > right * 2.5 && left > 12) ? "right" : "left";
  // Excel puts numbers on the right and text on the left by itself.
  return align === (number ? "right" : "left") ? undefined : align;
}

function placeOf(cell: TableCell, paragraphs: Paragraph[]): SheetCell["valign"] {
  if (!paragraphs.length) return undefined;
  const above = Math.min(...paragraphs.map((p) => p.lines[0].y - p.size * 0.72)) - cell.box.y;
  const below = cell.box.y + cell.box.height - Math.max(...paragraphs.map((p) => p.lines[p.lines.length - 1].y + p.size * 0.1));
  if (Math.abs(above - below) < 4 || (above > 3 && below > 3 && Math.max(above, below) < Math.min(above, below) * 1.8)) return "center";
  return above < below ? "top" : "bottom";
}

function sheetsOf(pages: PdfPage[]): Sheet[] {
  const paragraphs = pages.flatMap((p) => paragraphsOf(p.layout));
  const vocabulary = buildVocabulary(paragraphs);
  const values = readValueStyle(paragraphs.flatMap((p) => p.lines.flatMap((l) => l.pieces.map((piece) => piece.text))));
  const rtl = paragraphs.filter((p) => p.rtl).length > paragraphs.length / 2;

  const bodies = joinBrokenParagraphs(pageBodies(pages));
  const anyTable = bodies.some((b) => tablesIn(b).length);

  const sheets: { writer: SheetWriter; from: number; to: number }[] = [];
  pages.forEach((page, i) => {
    const blocks = bodies[i];
    const last = sheets[sheets.length - 1];
    const [head] = blocks;
    const continued = Boolean(last && head?.kind === "table" && last.writer.continues(head));
    let writer: SheetWriter;
    if (last && (continued || !anyTable)) {
      last.to = page.number;
      writer = last.writer;
    } else {
      writer = new SheetWriter(page, vocabulary, values, rtl);
      writer.setGuide(blocks);
      sheets.push({ writer, from: page.number, to: page.number });
    }
    writer.addPage(page, blocks, continued);
    writer.addLoose(page);
  });
  const named = sheets.map(({ writer, from, to }) => ({ writer, name: from === to ? `Page ${from}` : `Pages ${from}-${to}` })).filter((s, i, all) => !s.writer.empty || all.length === 1);
  return (named.length ? named : [{ writer: sheets[0].writer, name: "Page 1" }]).map((s) => s.writer.finish(s.name));
}

export const writeExcel = (pages: PdfPage[]): Promise<Blob> => writeWorkbook(sheetsOf(pages));

/** Dates and percentages stay as they are written. Other numbers get no currency and no thousands marks, so that every program can read them. */
function csvText({ runs, value, format = "" }: SheetCell): string {
  const text = textOf(runs).trim();
  const [plain] = format.replace(/"[^"]*"/g, "").split(";");
  if (value === undefined || /[%ymd]/.test(plain)) return text;
  return value.toFixed(/\.(0+)/.exec(plain)?.[1].length ?? 0);
}

/** The same rows and columns as the workbook. A CSV file has one sheet: the pages follow each other after an empty row. */
export function writeCsv(pages: PdfPage[]): string {
  const parts = sheetsOf(pages).map(({ cells }) => {
    const rows: string[][] = [];
    for (const cell of cells) {
      const row = (rows[cell.row] ??= []);
      row[cell.col] = [row[cell.col], csvText(cell)].filter(Boolean).join(" ");
    }
    return Array.from(rows, (row) => Array.from(row ?? [], (text = "") => (/[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text)).join(",")).join("\r\n");
  });
  return `${parts.join("\r\n\r\n")}\r\n`;
}
