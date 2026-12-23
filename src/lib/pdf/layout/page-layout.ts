/**
 * Works out how a page is built: columns, tables, paragraphs with their alignment and spacing, lists,
 * pictures. Used by PDF to Word, Excel, PowerPoint and Text.
 */
import { findFormulas } from "./equations";
import type { Box, PageContent } from "./page-content";
import { findRuledTables, holds, splitAtLines, strokeBox, type Edge, type Grid } from "./ruled-tables";
import { joinPieces, makePiece, toRuns, type PageText, type Piece, type Run, type Unit } from "./text-pieces";

export type Align = "left" | "right" | "center" | "justify";

export interface Tab {
  x: number;
  align: "left" | "right" | "center";
  leader: boolean;
}

export interface ListMark {
  text: string;
  kind: "bullet" | "decimal" | "lowerLetter" | "upperLetter" | "lowerRoman" | "upperRoman";
  /** What stands around the number, e.g. "(%)" or "%.". */
  pattern: string;
  value: number;
}

export interface Line {
  /** Left to right; more than one when tabs separate them. */
  pieces: Piece[];
  x0: number;
  x1: number;
  y: number;
  size: number;
}

export interface Paragraph {
  kind: "text";
  lines: Line[];
  align: Align;
  rtl: boolean;
  size: number;
  /** Baseline to baseline. */
  leading: number;
  /** Where its lines start and end, and where the first one starts. */
  left: number;
  right: number;
  first: number;
  /** The widest the text may run without changing where lines break. */
  limit: number;
  tabs: Tab[];
  list?: ListMark;
  /** x of the text after the list mark. */
  body?: number;
  top: number;
  bottom: number;
}

export interface TableCell {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
  box: Box;
  blocks: Block[];
  shade?: string;
  borders: { top?: Edge; right?: Edge; bottom?: Edge; left?: Edge };
}

export interface Table {
  kind: "table";
  xs: number[];
  ys: number[];
  cells: TableCell[];
  box: Box;
  top: number;
  bottom: number;
  /** Drawn with lines or colors, not only lined up. */
  ruled: boolean;
}

export interface Figure {
  kind: "figure";
  box: Box;
  /** Operators that draw it; text inside is part of the picture. */
  ops: Set<number>;
  /** A photo or logo as stored in the PDF, not a drawing. */
  picture: boolean;
  pixels?: [number, number];
  /** Text runs next to it or over it, so it can't be a line of its own. */
  beside: boolean;
  top: number;
  bottom: number;
}

export interface RuleLine {
  kind: "rule";
  x0: number;
  x1: number;
  y: number;
  width: number;
  color: string;
  top: number;
  bottom: number;
}

export interface Columns {
  kind: "columns";
  columns: { x0: number; x1: number; blocks: Block[] }[];
  top: number;
  bottom: number;
}

export type Block = Paragraph | Table | Figure | RuleLine | Columns;

export interface PageLayout {
  width: number;
  height: number;
  content: PageContent;
  blocks: Block[];
  /** Pictures behind or beside text, placed where they were. */
  floats: Figure[];
  /** Text at an angle. */
  turned: PageText["turned"];
  /** 0 when the page reads like a document, towards 1 when text is scattered over it. */
  scatter: number;
  /** Text lines on the page. */
  lineCount: number;
}

const median = (values: number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};
const wordCount = (text: string) => (text.match(/\S*[\p{L}\p{N}]\S*/gu) || []).length;
const topOf = (p: Piece) => p.y - p.size * 0.78;
const bottomOf = (p: Piece) => p.y + p.size * 0.22;

// ------------------------------------------------------------------
// Pictures and drawings
// ------------------------------------------------------------------

const CELL = 4;

/** Groups what touches or nearly touches, on a coarse grid of the page. */
function cluster<T extends Box>(items: T[], width: number, height: number): T[][] {
  const cols = Math.ceil(width / CELL) + 2;
  const rows = Math.ceil(height / CELL) + 2;
  const owner = new Int32Array(cols * rows).fill(-1);
  const parent = items.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  items.forEach((b, i) => {
    const c0 = Math.max(0, Math.floor((b.x - 1) / CELL));
    const c1 = Math.min(cols - 1, Math.floor((b.x + b.width + 1) / CELL));
    const r0 = Math.max(0, Math.floor((b.y - 1) / CELL));
    const r1 = Math.min(rows - 1, Math.floor((b.y + b.height + 1) / CELL));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const k = r * cols + c;
        if (owner[k] >= 0) parent[find(i)] = find(owner[k]);
        else owner[k] = i;
      }
    }
  });
  const groups = new Map<number, T[]>();
  items.forEach((item, i) => {
    const id = find(i);
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  });
  return [...groups.values()];
}

const unite = (boxes: Box[]): Box => {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) - x, height: Math.max(...boxes.map((b) => b.y + b.height)) - y };
};

interface Art extends Box {
  op: number;
  type: "picture" | "drawing" | "stroke" | "fill";
  pixels?: [number, number];
}

function findFigures(page: PageContent, pieces: Piece[], charts: Box[], liveLabels: boolean): { figures: Figure[]; rest: Piece[] } {
  const strokes: Art[] = page.strokes.map((s) => ({ ...(s.axis === "h" ? { x: s.start, y: s.at, width: s.end - s.start, height: 0 } : { x: s.at, y: s.start, width: 0, height: s.end - s.start }), op: s.op, type: "stroke" }));
  const behindText = (b: Box) => pieces.some((p) => holds(b, p, 0));
  const fills: Art[] = page.fills.filter((f) => !/^#f[ef]f[ef]f[ef]$/.test(f.color) || f.width * f.height < page.width * page.height * 0.2).map((f) => ({ x: f.x, y: f.y, width: f.width, height: f.height, op: f.op, type: "fill" }));
  const art: Art[] = [
    ...page.pictures.map((p): Art => ({ ...p, type: "picture" })),
    ...page.drawings.map((d): Art => ({ ...d, type: "drawing" })),
    ...strokes,
    ...fills,
  ];
  const figures: Figure[] = [];
  const usedOps = new Set<Art>();
  const taken = new Set<Piece>();
  const loneRule = (a: Art) => a.type === "stroke" && (a.width > 60 || a.height > 60);
  const inChart = (a: Box) => charts.find((c) => a.x >= c.x - 3 && a.y >= c.y - 3 && a.x + a.width <= c.x + c.width + 3 && a.y + a.height <= c.y + c.height + 3);
  const groups = [
    ...charts.map((c) => art.filter((a) => inChart(a) === c)),
    ...cluster(art.filter((a) => !loneRule(a) && !inChart(a)), page.width, page.height),
  ];
  for (const [index, group] of groups.entries()) {
    const chart = index < charts.length;
    const real = group.filter((a) => a.type === "picture" || a.type === "drawing");
    const bars = group.filter((a) => a.type === "fill" && !behindText(a));
    if (!chart && !real.length && bars.length < 3 && !(bars.length && group.every((a) => a.type !== "stroke"))) continue;
    let box = unite(group);
    const members = [...group];
    // Axes and grid lines of a chart, frames of a picture.
    for (let pass = 0; pass < 2; pass++) {
      for (const a of art) {
        if (!loneRule(a) || members.includes(a)) continue;
        const near = a.x + a.width > box.x - 4 && a.x < box.x + box.width + 4 && a.y + a.height > box.y - 4 && a.y < box.y + box.height + 4;
        const fits = a.width <= Math.max(box.width * 1.6, 40) && a.height <= Math.max(box.height * 1.6, 40);
        if (near && fits && box.width > 40 && box.height > 40) {
          members.push(a);
          box = unite([box, a]);
        }
      }
    }
    if (box.width < 1.5 && box.height < 1.5) continue;
    if (group.every((a) => usedOps.has(a))) continue;
    const pictures = members.filter((a) => a.type === "picture");
    const onlyPicture = pictures.length > 0 && members.every((a) => a.type === "picture" || a.type === "stroke");
    const inside = pieces.filter((p) => !taken.has(p) && holds(box, p, 0));
    const sentences = inside.filter((p) => wordCount(p.text) >= 6).length;
    const words = inside.reduce((n, p) => n + wordCount(p.text), 0);
    const covers = box.width * box.height > page.width * page.height * 0.75;
    // Running text on top of a picture or panel stays text.
    // A frame or colored field with text in it, not a drawing with labels.
    const panel = !chart && !pictures.length && inside.length > 0 && inside.length <= 6 && real.length <= 8 && box.height < 90 && real.every((a) => {
      const edges = [Math.abs(a.x - box.x), Math.abs(a.y - box.y), Math.abs(a.x + a.width - box.x - box.width), Math.abs(a.y + a.height - box.y - box.height)];
      return edges.filter((d) => d < 3).length >= 3;
    });
    const live = liveLabels || (!chart && (covers || onlyPicture || panel || sentences >= 2 || words > 60));
    if (!live && (inside.length || (box.width > 60 && box.height > 40 && (bars.length >= 3 || real.length >= 2)))) {
      const labels = new Set(inside);
      const running = (p: Piece) => pieces.some((q) => q !== p && !labels.has(q) && wordCount(q.text) >= 5 && Math.abs(q.size - p.size) < 0.4 && Math.abs(q.y - p.y) < p.size * 1.7 && Math.abs(q.x0 - p.x0) < p.size * 2.5);
      // Axis numbers, names and the legend sit just outside the drawing.
      for (let pass = 0; pass < 4; pass++) {
        for (const p of pieces) {
          if (labels.has(p) || taken.has(p) || /^(fig|abb|tab|table|chart|\u0440\u0438\u0441)/i.test(p.text)) continue;
          const row = [...labels].some((q) => Math.abs(q.y - p.y) < p.size * 0.4);
          if (p.text.length > (row ? 120 : 28) || wordCount(p.text) > (row ? 14 : 4)) continue;
          const reach = p.size * (pass ? 1.5 : 1.2);
          const cy = p.y - p.size * 0.3;
          if (p.x1 > box.x - reach && p.x0 < box.x + box.width + reach && cy > box.y - reach && cy < box.y + box.height + reach && p.x0 > box.x - 60 && p.x1 < box.x + box.width + 60) {
            const beside = pieces.some((q) => q !== p && !labels.has(q) && Math.abs(q.y - p.y) < p.size * 0.4 && wordCount(q.text) > 4 && Math.min(Math.abs(q.x0 - p.x1), Math.abs(p.x0 - q.x1)) < 30);
            if (!beside && !running(p)) labels.add(p);
          }
        }
        box = unite([box, ...[...labels].map((p) => ({ x: p.x0, y: topOf(p), width: p.x1 - p.x0, height: bottomOf(p) - topOf(p) }))]);
        for (const a of art) {
          if (members.includes(a) || usedOps.has(a) || a.width > 60 || a.height > 20) continue;
          if (a.x >= box.x - 14 && a.y >= box.y - 2 && a.x + a.width <= box.x + box.width + 14 && a.y + a.height <= box.y + box.height + 2) members.push(a);
        }
        box = unite([box, ...members]);
      }
      for (const p of labels) taken.add(p);
    }
    for (const a of members) usedOps.add(a);
    const ops = new Set(members.map((a) => a.op));
    if (!live) for (const p of pieces) if (taken.has(p) && holds(box, p, 0)) for (const u of p.units) if (u.op !== undefined) ops.add(u.op);
    figures.push({ kind: "figure", box, ops, picture: onlyPicture, pixels: pictures.length === 1 ? pictures[0].pixels : undefined, beside: live && inside.length > 0, top: box.y, bottom: box.y + box.height });
  }
  const gone = (type: Art["type"]) => new Set([...usedOps].filter((a) => a.type === type).map((a) => `${a.op}|${a.x}|${a.y}`));
  const strokesGone = gone("stroke");
  const fillsGone = gone("fill");
  page.strokes = page.strokes.filter((s) => !strokesGone.has(`${s.op}|${s.axis === "h" ? s.start : s.at}|${s.axis === "h" ? s.at : s.start}`));
  page.fills = page.fills.filter((f) => !fillsGone.has(`${f.op}|${f.x}|${f.y}`));
  return { figures: joinDrawings(joinParts(joinStrips(figures), pieces, taken, page.fields), pieces, taken), rest: pieces.filter((p) => !taken.has(p)) };
}

function mergeInto(host: Figure, f: Figure) {
  host.box = unite([host.box, f.box]);
  host.top = host.box.y;
  host.bottom = host.box.y + host.box.height;
  host.pixels = undefined;
  host.beside ||= f.beside;
  for (const op of f.ops) host.ops.add(op);
}

/** Drawings side by side with only short labels around them are one figure. */
function joinParts(figures: Figure[], pieces: Piece[], taken: Set<Piece>, fields: Box[]): Figure[] {
  const out = [...figures];
  const isField = ({ box }: Figure) => fields.some((w) => Math.abs(w.x + w.width / 2 - box.x - box.width / 2) < 3 && Math.abs(w.y + w.height / 2 - box.y - box.height / 2) < 3);
  const isPart = (f: Figure) => !f.picture && !isField(f) && f.box.width * f.box.height > 500 && f.box.height > 8 && f.box.width > 8;
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = 0; i < out.length && !changed; i++) {
      if (!isPart(out[i])) continue;
      for (let k = i + 1; k < out.length && !changed; k++) {
        if (!isPart(out[k])) continue;
        const [a, b] = [out[i].box, out[k].box];
        const gapX = Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width);
        const gapY = Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height);
        const near = (gapX < 60 && -gapY > Math.min(a.height, b.height) * 0.6) || (gapY < 26 && -gapX > Math.min(a.width, b.width) * 0.6);
        if (!near) continue;
        const box = unite([a, b]);
        const inside = pieces.filter((p) => holds(box, p, 0));
        const around = inside.filter((p) => !taken.has(p));
        // Labels are short and there are several of them; sentences mean two separate figures.
        if (inside.some((p) => wordCount(p.text) >= 6) || (around.length && !around.some((p) => wordCount(p.text) <= 5)) || (!around.length && gapX > 24 && gapY > 0)) continue;
        if (inside.some((p) => /^(\(?[a-h]\)|fig|figure|table|abb|\u0440\u0438\u0441)/i.test(p.text.trim()))) continue;
        mergeInto(out[i], out[k]);
        out.splice(k, 1);
        for (const p of around) {
          taken.add(p);
          for (const u of p.units) if (u.op !== undefined) out[i].ops.add(u.op);
        }
        out[i].beside = false;
        changed = true;
      }
    }
  }
  return out;
}

/** Parts of one chart that don't touch: slices pulled out of a pie, the legend with its color marks. */
function joinDrawings(figures: Figure[], pieces: Piece[], taken: Set<Piece>): Figure[] {
  const out = figures.filter((f) => !f.picture && !f.beside && f.box.width > 60 && f.box.height > 60).sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height);
  const rest = figures.filter((f) => !out.includes(f));
  for (let i = 0; i < out.length; i++) {
    for (let k = out.length - 1; k > i; k--) {
      const [a, b] = [out[i].box, out[k].box];
      if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) mergeInto(out[i], out.splice(k, 1)[0]);
    }
  }
  for (const chart of out) {
    for (let k = rest.length - 1; k >= 0; k--) {
      const mark = rest[k];
      if (mark.picture || mark.box.width > 40 || mark.box.height > 14) continue;
      const { box } = chart;
      const cy = mark.box.y + mark.box.height / 2;
      const near = mark.box.x > box.x - 90 && mark.box.x < box.x + box.width + 90 && cy > box.y - 40 && cy < box.y + box.height + 40;
      const label = near ? pieces.find((p) => (!taken.has(p) || holds(box, p)) && wordCount(p.text) <= 6 && Math.abs(p.y - p.size * 0.33 - cy) < p.size * 0.5 && p.x0 - mark.box.x - mark.box.width > -1 && p.x0 - mark.box.x - mark.box.width < p.size * 1.4) : undefined;
      if (!label) continue;
      taken.add(label);
      mergeInto(chart, { ...mark, box: unite([mark.box, { x: label.x0, y: topOf(label), width: label.x1 - label.x0, height: bottomOf(label) - topOf(label) }]), ops: new Set([...mark.ops, ...label.units.flatMap((u) => u.op ?? [])]) });
      rest.splice(k, 1);
    }
  }
  return [...out, ...rest];
}

/** Pictures saved in strips are one picture. */
function joinStrips(figures: Figure[]): Figure[] {
  const out: Figure[] = [];
  for (const f of [...figures].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)) {
    const host = out.find((o) => o.picture && f.picture && ((Math.abs(o.box.x - f.box.x) < 1.5 && Math.abs(o.box.width - f.box.width) < 2 && Math.abs(o.box.y + o.box.height - f.box.y) < 1.5) || (Math.abs(o.box.y - f.box.y) < 1.5 && Math.abs(o.box.height - f.box.height) < 2 && Math.abs(o.box.x + o.box.width - f.box.x) < 1.5)));
    if (!host) {
      out.push(f);
      continue;
    }
    mergeInto(host, f);
  }
  return out;
}

// ------------------------------------------------------------------
// Regions
// ------------------------------------------------------------------

/** A piece of text or a finished block with a place on the page. */
interface Atom {
  x0: number;
  x1: number;
  top: number;
  bottom: number;
  piece?: Piece;
  block?: Table | Figure | RuleLine;
}

const pieceAtom = (piece: Piece): Atom => ({ x0: piece.x0, x1: piece.x1, top: topOf(piece), bottom: bottomOf(piece), piece });

interface Row {
  pieces: Piece[];
  y: number;
  size: number;
  x0: number;
  x1: number;
}

function toRows(pieces: Piece[]): Row[] {
  const rows: Row[] = [];
  for (const p of [...pieces].sort((a, b) => a.y - b.y || a.x0 - b.x0)) {
    const last = rows[rows.length - 1];
    if (last && Math.abs(p.y - last.y) <= Math.min(p.size, last.size) * 0.3 && last.pieces.every((q) => p.x0 >= q.x1 - 1 || p.x1 <= q.x0 + 1)) {
      last.pieces.push(p);
      last.x0 = Math.min(last.x0, p.x0);
      last.x1 = Math.max(last.x1, p.x1);
      if (p.text.length > Math.max(...last.pieces.map((q) => q.text.length)) * 0.8) last.size = Math.max(last.size, p.size);
    } else rows.push({ pieces: [p], y: p.y, size: p.size, x0: p.x0, x1: p.x1 });
  }
  for (const row of rows) row.pieces.sort((a, b) => a.x0 - b.x0);
  return rows;
}

interface Side {
  rows: Row[];
  x0: number;
  x1: number;
  top: number;
  bottom: number;
  solid: number;
}

function sideOf(atoms: Atom[]): Side {
  const rows = toRows(atoms.flatMap((a) => a.piece ?? []));
  return {
    rows, x0: Math.min(...atoms.map((a) => a.x0)), x1: Math.max(...atoms.map((a) => a.x1)), top: Math.min(...atoms.map((a) => a.top)), bottom: Math.max(...atoms.map((a) => a.bottom)),
    solid: atoms.reduce((n, a) => n + (a.block && a.block.kind !== "rule" ? a.bottom - a.top : 0), 0),
  };
}

/** Whether text on both sides of a gap is two columns that are read one after the other. */
function areColumns(left: Side, right: Side, size: number): boolean {
  const enough = (s: Side) => s.rows.length >= 3 || s.solid >= 50;
  if (!enough(left) || !enough(right) || (!left.rows.length && !right.rows.length)) return false;
  const top = Math.max(left.top, right.top);
  const bottom = Math.min(left.bottom, right.bottom);
  if (bottom - top < Math.max(34, size * 3.4)) return false;
  const measure = (s: Side) => {
    const width = Math.max(1, s.x1 - s.x0);
    const n = Math.max(1, s.rows.length);
    return {
      full: s.rows.filter((r) => r.x1 - r.x0 > width * 0.62 && r.pieces.length <= 2).length / n,
      filled: s.rows.filter((r) => r.x1 - r.x0 > width * 0.82 && r.pieces.length === 1).length / n,
      pieces: s.rows.reduce((sum, r) => sum + r.pieces.length, 0) / n,
      numbers: s.rows.filter((r) => r.pieces.every((p) => NUMBER.test(p.text.trim()))).length / n,
      words: s.rows.reduce((sum, r) => sum + wordCount(r.pieces.map((p) => p.text).join(" ")), 0) / n,
    };
  };
  const l = measure(left);
  const r = measure(right);
  if (left.solid >= 50 && right.solid >= 50) return true;
  if ((left.solid >= 50 && r.full >= 0.4 && r.words >= 3) || (right.solid >= 50 && l.full >= 0.4 && l.words >= 3)) return true;
  const inside = left.rows.filter((row) => row.y > top && row.y < bottom + size * 0.3);
  const matched = inside.filter((row) => right.rows.some((q) => Math.abs(q.y - row.y) < 1.2)).length;
  // Rows that line up all the way down with short entries are a table.
  const table = matched >= inside.length * 0.8 && (l.pieces >= 1.5 || r.pieces >= 1.5 || l.numbers > 0.5 || r.numbers > 0.5 || l.filled < 0.45 || r.filled < 0.45);
  if (table) return false;
  if (l.full >= 0.4 && r.full >= 0.4 && l.words >= 3.2 && r.words >= 3.2) return true;
  // A narrow column beside the main text: its lines don't match the lines next to it.
  return inside.length >= 4 && right.rows.length >= 4 && matched / inside.length < 0.45 && l.words >= 1.3 && r.words >= 1.3 && (l.full >= 0.35 || r.full >= 0.35);
}

interface ColumnSplit {
  before: Atom[];
  left: Atom[];
  right: Atom[];
  after: Atom[];
  at: number;
}

function findColumns(atoms: Atom[], x0: number, x1: number, size: number): ColumnSplit | null {
  if (atoms.length < 6 || x1 - x0 < size * 14) return null;
  const sorted = [...atoms].sort((a, b) => a.top - b.top || a.x0 - b.x0);
  const half = Math.max(3.2, size * 0.34);
  let best: ColumnSplit | null = null;
  let bestScore = 0;
  for (let at = x0 + (x1 - x0) * 0.12; at < x1 - (x1 - x0) * 0.12; at += 2) {
    let start = 0;
    const consider = (limit: number) => {
      let first = start;
      let end = limit;
      // Nor is a page number below them.
      while (end - first > 6) {
        const a = sorted[end - 1];
        const above = Math.max(...sorted.slice(first, end - 1).map((b) => b.bottom));
        if (a.block || a.top - above < size * 1.2 || a.x1 - a.x0 > (x1 - x0) * 0.4) break;
        end--;
      }
      // A line of its own above the columns (author, date) isn't part of them.
      while (end - first > 6) {
        const a = sorted[first];
        const next = sorted[first + 1];
        if (next.top - a.bottom < size * 1.7 || a.block) break;
        first++;
      }
      const part = sorted.slice(first, end);
      const left = part.filter((a) => a.x1 <= at - half);
      const right = part.filter((a) => a.x0 >= at + half);
      if (left.length + (left.some((a) => a.block) ? 2 : 0) < 3 || right.length + (right.some((a) => a.block) ? 2 : 0) < 3) return;
      const top = Math.max(left[0].top, right[0].top);
      const bottom = Math.min(Math.max(...left.map((a) => a.bottom)), Math.max(...right.map((a) => a.bottom)));
      const clear = Math.min(...right.map((a) => a.x0)) - Math.max(...left.map((a) => a.x1));
      const centered = Math.abs((Math.min(...right.map((a) => a.x0)) + Math.max(...left.map((a) => a.x1))) / 2 - at);
      const score = bottom - top + Math.min(clear, 40) * 0.5 - centered * 0.05;
      if (score <= bestScore || !areColumns(sideOf(left), sideOf(right), size)) return;
      bestScore = score;
      best = { before: sorted.slice(0, first), left, right, after: sorted.slice(end), at };
    };
    for (let i = 0; i < sorted.length; i++) {
      const a = sorted[i];
      if (a.x1 > at - half && a.x0 < at + half) {
        consider(i);
        start = i + 1;
      }
    }
    consider(sorted.length);
  }
  return best;
}

interface Context {
  /** Letters and roman numerals that count up on the page, as "kind|pattern|value". */
  marks: Set<string>;
  page: PageContent;
  size: number;
  floats: Figure[];
  /** Usual baseline distance per font size. */
  leading: Map<number, number>;
  stats: { rows: number; loose: number };
}

function layoutRegion(atoms: Atom[], x0: number, x1: number, ctx: Context, depth = 0): Block[] {
  if (!atoms.length) return [];
  const split = depth < 6 ? findColumns(atoms, x0, x1, ctx.size) : null;
  if (!split) return layoutFlow(atoms, x0, x1, ctx);
  const leftEdge = Math.max(...split.left.map((a) => a.x1));
  const rightEdge = Math.min(...split.right.map((a) => a.x0));
  const left = layoutRegion(split.left, x0, leftEdge, ctx, depth + 1);
  const right = layoutRegion(split.right, rightEdge, x1, ctx, depth + 1);
  const columns: Columns["columns"] = [];
  for (const [blocks, from, to] of [[left, x0, leftEdge], [right, rightEdge, x1]] as const) {
    // Three columns are found as two, one of which holds two more.
    if (blocks.length === 1 && blocks[0].kind === "columns") columns.push(...blocks[0].columns);
    else columns.push({ x0: from, x1: to, blocks });
  }
  const rtl = [...split.left, ...split.right].filter((a) => a.piece?.rtl).length > (split.left.length + split.right.length) / 2;
  if (rtl) columns.reverse();
  const all = [...split.left, ...split.right];
  return [
    ...layoutRegion(split.before, x0, x1, ctx, depth + 1),
    { kind: "columns", columns, top: Math.min(...all.map((a) => a.top)), bottom: Math.max(...all.map((a) => a.bottom)) },
    ...layoutRegion(split.after, x0, x1, ctx, depth + 1),
  ];
}

// ------------------------------------------------------------------
// Lined-up text without lines around it
// ------------------------------------------------------------------

/** x ranges no text enters, over all rows. A few titles across may be ignored. */
function gutters(rows: Row[], minWidth: number, spare: number): [number, number][] {
  const events: [number, number][] = [];
  for (const row of rows) for (const p of row.pieces) events.push([p.x0, 1], [p.x1, -1]);
  events.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const out: [number, number][] = [];
  let open = 0;
  let since = 0;
  for (const [x, change] of events) {
    if (open <= spare && open + change > spare && since && x - since >= minWidth) out.push([since, x]);
    open += change;
    if (open <= spare && change < 0 && open - change > spare) since = x;
  }
  return out;
}

const NUMBER = /^[-+(\u2212]?\s?[$\u20ac\u00a3\u00a5]?\s?\d[\d.,\s]*\s?(%|[$\u20ac\u00a3\u00a5]|[A-Z]{3})?\)?$/;

interface Lined {
  end: number;
  cols: [number, number][];
}

/** The longest run of rows from `start` whose pieces fall into the same columns. */
function findLined(rows: Row[], start: number, x0: number, x1: number, stops: number[]): Lined | null {
  const size = rows[start].size;
  let best: Lined | null = null;
  const limit = Math.min(rows.length, start + 400);
  let end = start + 1;
  let pitch = 0;
  for (; end < limit; end++) {
    const row = rows[end];
    const gap = row.y - rows[end - 1].y;
    if (stops.some((y) => y > rows[end - 1].y && y < row.y)) break;
    if (gap > Math.max(size * 3.4, pitch * 2.6)) break;
    pitch = Math.max(pitch, Math.min(gap, size * 3));
    // Running text ends the table.
    if (row.pieces.length === 1 && wordCount(row.pieces[0].text) >= 9 && row.x1 - row.x0 > (x1 - x0) * 0.55) break;
  }
  // A line of its own after a gap (a title, a closing line) isn't the last row.
  const pitches = rows.slice(start + 1, end).map((r, i) => r.y - rows[start + i].y);
  const typical = median(pitches);
  while (end - start > 2 && rows[end - 1].pieces.length === 1 && rows[end - 1].y - rows[end - 2].y > typical * 1.3) end--;
  // Shrink until the columns hold.
  for (let stop = end; stop - start >= 2; stop = stop > start + 12 ? Math.floor(start + (stop - start) * 0.85) : stop - 1) {
    const part = rows.slice(start, stop);
    const multi = part.filter((r) => r.pieces.length >= 2).length;
    if (multi < 2) return best;
    const spare = part.length >= 5 ? Math.min(2, Math.floor(part.filter((r) => r.pieces.length === 1).length)) : 0;
    for (const allowed of spare ? [0, 1, spare] : [0]) {
      const free = gutters(part, size * 0.55, allowed);
      if (!free.length) continue;
      const left = Math.min(...part.map((r) => r.x0));
      const right = Math.max(...part.map((r) => r.x1));
      let cols: [number, number][] = [];
      let from = left;
      for (const [a, b] of free) {
        cols.push([from, a]);
        from = b;
      }
      cols.push([from, right]);
      // Every column needs text in more than one row.
      const used = cols.map(([a, b]) => part.filter((r) => r.pieces.some((p) => p.x0 >= a - 1 && p.x1 <= b + 1)).length);
      cols = cols.filter((_, i) => used[i] > 0);
      if (cols.length < 2) continue;
      if (used.some((n) => n === 1) && part.length > 3 && cols.length === 2) continue;
      const cells = part.reduce((n, r) => n + r.pieces.length, 0);
      const words = part.reduce((n, r) => n + wordCount(r.pieces.map((p) => p.text).join(" ")), 0) / cells;
      const filled = part.filter((r) => r.pieces.length >= 2).length / part.length;
      const numeric = part.reduce((n, r) => n + r.pieces.filter((p) => NUMBER.test(p.text.trim())).length, 0) / cells;
      const crowded = part.filter((r) => r.pieces.some((p, k) => k > 0 && cols.some(([a, b]) => p.x0 >= a - 1 && p.x1 <= b + 1 && r.pieces[k - 1].x0 >= a - 1 && r.pieces[k - 1].x1 <= b + 1))).length;
      if (crowded > part.length * 0.1) continue;
      const enough = (part.length >= 3 && (cols.length >= 3 || filled >= 0.5)) || (part.length === 2 && cols.length >= 3 && filled === 1);
      if (enough && filled >= 0.34 && (words <= 7 || cols.length >= 3 || numeric > 0.25)) return { end: stop, cols };
      if (!best) best = null;
    }
  }
  return best;
}

interface Slot { col: number; span: number; pieces: Piece[] }
interface SlotRow { slots: Slot[]; top: number; bottom: number; y: number }

/** Sorts lined-up rows into columns and joins lines that belong to the same table row. */
function groupRows(rows: Row[], cols: [number, number][], xs: number[], rules: { y: number }[]): SlotRow[] {
  const place = (row: Row): Slot[] => {
    const slots: Slot[] = [];
    for (const p of row.pieces) {
      let first = xs.findIndex((x, i) => i > 0 && p.x0 < x - 0.5) - 1;
      if (first < 0) first = cols.length - 1;
      let last = first;
      while (last < cols.length - 1 && (p.x1 > cols[last + 1][0] + 1 || (p.x1 > xs[last + 1] + 2 && !row.pieces.some((q) => q !== p && q.x1 > xs[last + 1] && q.x0 < xs[last + 2])))) last++;
      const same = slots.find((s) => first <= s.col + s.span - 1 && last >= s.col);
      if (same) {
        const end = Math.max(same.col + same.span - 1, last);
        same.col = Math.min(same.col, first);
        same.span = end - same.col + 1;
        same.pieces.push(p);
      } else slots.push({ col: first, span: last - first + 1, pieces: [p] });
    }
    return slots;
  };

  // Lines of text that belong to the same table row.
  const pitches = rows.slice(1).map((r, i) => r.y - rows[i].y);
  const ruled = (a: number, b: number) => rules.some((r) => r.y > a - 1 && r.y < b);
  const tight = Math.min(...pitches, Infinity);
  const wide = Math.max(...pitches, 0);
  const spread = wide > tight * 1.22;
  const out: SlotRow[] = [];
  rows.forEach((row, i) => {
    const slots = place(row);
    const prev = out[out.length - 1];
    const gap = i ? row.y - rows[i - 1].y : Infinity;
    let joins = false;
    if (prev && !ruled(rows[i - 1].y, row.y - row.size * 0.5)) {
      const above = (s: Slot) => prev.slots.find((q) => q.col === s.col && q.span === s.span);
      if (gap < row.size * 0.85) joins = true;
      else if (gap <= row.size * 1.42) {
        const firstEmpty = !slots.some((s) => s.col === 0);
        const text = slots.length === 1 ? slots[0].pieces.map((p) => p.text).join(" ") : "";
        const column = slots.length === 1 ? cols[slots[0].col] : null;
        const host = slots.length === 1 ? above(slots[0]) : undefined;
        const hostFull = host && column ? Math.max(...host.pieces.map((p) => p.x1)) > column[0] + (column[1] - column[0]) * 0.72 : false;
        if (spread && gap <= tight * 1.12 && slots.length < Math.max(2, prev.slots.length + 1) && slots.every((s) => above(s)) && !slots.every((s) => s.pieces.every((p) => NUMBER.test(p.text)))) joins = true;
        else if (firstEmpty && host && hostFull && (/^[\p{Ll}(]/u.test(text) || slots.length < prev.slots.length) && !NUMBER.test(text)) joins = true;
      }
    }
    if (joins && prev) {
      for (const s of slots) {
        const host = prev.slots.find((q) => s.col <= q.col + q.span - 1 && s.col + s.span - 1 >= q.col);
        if (host) host.pieces.push(...s.pieces);
        else prev.slots.push(s);
      }
      prev.bottom = Math.max(prev.bottom, row.y + row.size * 0.22);
      prev.y = row.y;
    } else out.push({ slots, top: row.y - row.size * 0.78, bottom: row.y + row.size * 0.22, y: row.y });
  });
  return out;
}

function linedTable(rows: Row[], cols: [number, number][], x0: number, x1: number, ctx: Context, rules: RuleLine[]): Table {
  // Column borders run through the middle of the gaps.
  const spare = rules.length ? 0 : 4;
  const xs = [Math.max(x0 - spare, Math.min(cols[0][0] - spare, ...rules.map((r) => r.x0)))];
  for (let i = 1; i < cols.length; i++) xs.push((cols[i - 1][1] + cols[i][0]) / 2);
  xs.push(Math.max(cols[cols.length - 1][1] + spare, ...rules.map((r) => Math.min(r.x1, x1 + 6))));

  const out = groupRows(rows, cols, xs, rules);
  const ys = [Math.min(out[0].top - 1, ...rules.filter((r) => r.y < out[0].top + 2).map((r) => r.y))];
  for (let i = 1; i < out.length; i++) {
    const rule = rules.find((r) => r.y > out[i - 1].y && r.y < out[i].top + out[i].bottom - out[i].top);
    const between = rule && rule.y > out[i - 1].bottom - 4 && rule.y < out[i].top + 4 ? rule.y : (out[i - 1].bottom + out[i].top) / 2;
    ys.push(Math.max(ys[i - 1] + 1, between));
  }
  const tail = out[out.length - 1];
  ys.push(Math.max(tail.bottom + 1, ...rules.filter((r) => r.y > tail.y && r.y < tail.bottom + tail.bottom - tail.top).map((r) => r.y)));

  const cells: TableCell[] = [];
  const shades = new Set<PageContent["fills"][number]>();
  out.forEach((row, r) => {
    for (let c = 0; c < cols.length; ) {
      const slot = row.slots.find((s) => s.col === c);
      const span = slot?.span ?? 1;
      const box: Box = { x: xs[c], y: ys[r], width: xs[c + span] - xs[c], height: ys[r + 1] - ys[r] };
      const line = (y: number): Edge | undefined => {
        const rule = rules.find((q) => Math.abs(q.y - y) < 2.5 && Math.min(q.x1, box.x + box.width) - Math.max(q.x0, box.x) > box.width * 0.5);
        return rule ? { width: rule.width, color: rule.color, dashed: false } : undefined;
      };
      let shade: string | undefined;
      for (const f of ctx.page.fills) {
        const w = Math.min(f.x + f.width, box.x + box.width) - Math.max(f.x, box.x);
        const h = Math.min(f.y + f.height, box.y + box.height) - Math.max(f.y, box.y);
        if (w > box.width * 0.6 && h > box.height * 0.6 && !/^#f[ef]f[ef]f[ef]$/.test(f.color)) {
          shade = f.color;
          shades.add(f);
        }
      }
      cells.push({ row: r, col: c, rowSpan: 1, colSpan: span, box, shade, borders: { top: line(ys[r]), bottom: line(ys[r + 1]) }, blocks: slot ? cellBlocks(slot.pieces, box, ctx) : [] });
      c += span;
    }
  });
  if (shades.size) ctx.page.fills = ctx.page.fills.filter((f) => !shades.has(f));
  alignColumns(cells, cols.length);
  return { kind: "table", xs, ys, cells, box: { x: xs[0], y: ys[0], width: xs[xs.length - 1] - xs[0], height: ys[ys.length - 1] - ys[0] }, top: ys[0], bottom: ys[ys.length - 1], ruled: false };
}

function cellBlocks(pieces: Piece[], box: Box, ctx: Context): Block[] {
  return flowText(toRows(pieces), box.x, box.x + box.width, ctx, true);
}

/** Cells of a column share one alignment; a single line can't tell which on its own. */
function alignColumns(cells: TableCell[], count: number) {
  for (let c = 0; c < count; c++) {
    const inColumn = cells.filter((cell) => cell.col === c && cell.colSpan === 1);
    const lines = inColumn.flatMap((cell) => cell.blocks.flatMap((b) => (b.kind === "text" && !b.list && b.tabs.length === 0 ? b.lines.map((l) => ({ l, cell })) : [])));
    if (!lines.length) continue;
    const spread = (values: number[]) => {
      const mid = median(values);
      return values.reduce((n, v) => n + Math.min(12, Math.abs(v - mid)), 0) / values.length;
    };
    const left = spread(lines.map(({ l }) => l.x0));
    const right = spread(lines.map(({ l }) => l.x1));
    const center = spread(lines.map(({ l }) => (l.x0 + l.x1) / 2));
    let align: Align = "left";
    if (lines.length === 1 || Math.max(left, right, center) < 0.6) {
      // Nothing to compare: look at the space on both sides of the cell.
      const [{ l, cell }] = lines;
      const before = l.x0 - cell.box.x;
      const after = cell.box.x + cell.box.width - l.x1;
      align = Math.abs(before - after) < Math.max(2, cell.box.width * 0.04) && before > 6 ? "center" : after < before * 0.5 && before > 10 ? "right" : "left";
    } else if (right < left * 0.6 && right <= center) align = "right";
    else if (center < left * 0.6 && center < right) align = "center";
    for (const cell of inColumn) {
      for (const b of cell.blocks) {
        if (b.kind !== "text" || b.list || b.tabs.length) continue;
        let own = align;
        if (lines.length > 2) {
          // Headings may differ from the numbers below them.
          const { l } = { l: b.lines[0] };
          const off = {
            left: Math.abs(l.x0 - median(lines.map((q) => q.l.x0))), right: Math.abs(l.x1 - median(lines.map((q) => q.l.x1))),
            center: Math.abs((l.x0 + l.x1) / 2 - (cell.box.x + cell.box.width / 2)),
          };
          if (align !== "center" && off[align as "left" | "right"] > 2.5) own = off.center < 2 ? "center" : off.left < 2 ? "left" : off.right < 2 ? "right" : b.align === "justify" ? align : b.align;
          if (align === "center" && off.center > 3) own = off.left < 2 ? "left" : off.right < 2 ? "right" : "center";
        }
        if (b.align !== "justify" || b.lines.length < 3) b.align = own;
      }
    }
  }
}

// ------------------------------------------------------------------
// Paragraphs
// ------------------------------------------------------------------

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
const romanValue = (text: string) => {
  const digits = [...text.toLowerCase()].map((ch) => ROMAN[ch] ?? 0);
  return digits.reduce((sum, d, i) => sum + (d < (digits[i + 1] ?? 0) ? -d : d), 0);
};
const BULLET = /^[\u2022\u25cf\u25cb\u25e6\u25aa\u25ab\u25a0\u25a1\u25fb\u25c6\u25c7\u2756\u27a2\u2794\u2192\u21e8\u2713\u2714\u2717\u2023\u2043\u2219\u00b7\u204c\u2751\u2752\u274d\u2611\u2612\u2610\uf0b7]$/;

export function readMark(text: string): ListMark | null {
  if (BULLET.test(text)) return { text, kind: "bullet", pattern: "%", value: 0 };
  const m = /^(\(?)([0-9]{1,3}|[a-zA-Z]|[ivxIVX]{2,5})([.)]|\.\))$/.exec(text);
  if (!m) return null;
  const pattern = `${m[1]}%${m[3]}`;
  const value = m[2];
  if (/^\d+$/.test(value)) return { text, kind: "decimal", pattern, value: Number(value) };
  if (value.length > 1 || /^[ivx]$/i.test(value)) return { text, kind: value === value.toLowerCase() ? "lowerRoman" : "upperRoman", pattern, value: romanValue(value) };
  return { text, kind: value === value.toLowerCase() ? "lowerLetter" : "upperLetter", pattern, value: value.toLowerCase().charCodeAt(0) - 96 };
}

/** The list mark at the start of a row and where the text after it begins. */
function markOf(row: Row): { mark: ListMark; body: number } | null {
  const lead = row.pieces[0].rtl ? row.pieces[row.pieces.length - 1] : row.pieces[0];
  const token = /^\S+/.exec(lead.text)?.[0] ?? "";
  if (token === "-" || token === "\u2013" || token === "o" || token === "\u2212") {
    // A dash or the letter o can be anything unless it stands apart from the text.
    const next = lead.text.length > 1 ? lead.words[1]?.[0] : row.pieces[1]?.x0;
    if (next === undefined || lead.rtl || next - lead.words[0][1] < lead.size * 0.3) return null;
    return { mark: { text: token, kind: "bullet", pattern: "%", value: 0 }, body: next };
  }
  const mark = readMark(token);
  if (!mark) return null;
  if (lead.text.trim() === token) {
    if (row.pieces.length < 2) return null;
    const next = lead.rtl ? row.pieces[row.pieces.length - 2] : row.pieces[1];
    const gap = lead.rtl ? lead.x0 - next.x1 : next.x0 - lead.x1;
    if (gap > lead.size * 6) return null;
    return { mark, body: lead.rtl ? next.x1 : next.x0 };
  }
  const word = lead.rtl ? lead.words[lead.words.length - 2]?.[1] : lead.words[1]?.[0];
  return word === undefined ? null : { mark, body: word };
}

/** Dots that lead from a title to its page number. */
const LEADER = /^[.\u2026\u00b7_\s]{3,}$/;

function rowToLine(row: Row): { line: Line; leaders: Set<number> } {
  const pieces: Piece[] = [];
  const leaders = new Set<number>();
  for (const p of row.pieces) {
    if (LEADER.test(p.text) || /^[.\u00b7]$/.test(p.text.trim())) {
      if (pieces.length) leaders.add(pieces.length);
      continue;
    }
    const tail = /[.\u2026\u00b7_](?:\s?[.\u2026\u00b7_]){4,}\s*$/.exec(p.text);
    if (tail && tail.index > 0 && !p.rtl) {
      const kept = trimPiece(p, tail.index);
      if (kept) {
        pieces.push(kept);
        leaders.add(pieces.length);
        continue;
      }
    }
    // The whole entry in one piece: title, dots, number.
    const middle = /\s?(?:[.\u2026\u00b7_]\s?){5,}/.exec(p.text);
    if (middle && middle.index > 0 && !p.rtl && middle.index + middle[0].length < p.text.length) {
      const first = trimPiece(p, middle.index);
      const second = trimPiece(p, p.text.length, middle.index + middle[0].length);
      if (first && second) {
        pieces.push(first);
        leaders.add(pieces.length);
        pieces.push(second);
        continue;
      }
    }
    pieces.push(p);
  }
  const kept = pieces.length ? pieces : row.pieces;
  return { line: { pieces: kept, x0: Math.min(...kept.map((p) => p.x0)), x1: Math.max(...kept.map((p) => p.x1)), y: row.y, size: row.size }, leaders: pieces.length ? leaders : new Set() };
}

/** Part of a left-to-right piece, by character position in its text. */
function trimPiece(p: Piece, end: number, start = 0): Piece | null {
  const words: { x0: number; x1: number; units: Unit[] }[] = [];
  let at = 0;
  let word: (typeof words)[number] | null = null;
  for (const u of p.units) {
    const from = at;
    at += u.text.length;
    if (from < start || from >= end) continue;
    if (!u.text.trim()) {
      word = null;
      continue;
    }
    if (!word) words.push((word = { x0: u.x0, x1: u.x1, units: [] }));
    word.units.push(u);
    word.x1 = u.x1;
  }
  return words.length ? makePiece(words, p.y, p.ocr) : null;
}

/** Splits a piece at the gap between words nearest to `x`. */
function splitPiece(p: Piece, x: number): Piece[] {
  if (p.rtl || p.ocr !== undefined) return [p];
  let position = -1;
  let at = 0;
  for (const u of p.units) {
    if (!u.text.trim() && u.x0 - 0.8 <= x && u.x1 + 0.8 >= x) position = at;
    at += u.text.length;
  }
  if (position < 0) {
    // No space there, but the line can run right between two letters of neighbouring cells.
    at = 0;
    for (let i = 1; i < p.units.length; i++) {
      at += p.units[i - 1].text.length;
      if (p.units[i - 1].x1 <= x + 0.4 && p.units[i].x0 >= x - 0.4) position = at;
    }
  }
  if (position <= 0) return [p];
  const first = trimPiece(p, position);
  const second = trimPiece(p, p.text.length, position);
  return first && second ? [first, second] : [p];
}

/** Usual space between the words of a line. */
const wordGap = (line: Line) => {
  const { words } = line.pieces[0];
  return median(words.slice(1).map((w, i) => w[0] - words[i][1])) || line.size * 0.26;
};

const uniform = (line: Line) => {
  const styles = line.pieces.flatMap((p) => p.units).filter((u) => u.text.trim());
  const first = styles[0]?.style;
  return first && styles.every((u) => u.style.font.bold === first.font.bold && u.style.color === first.color && u.style.font.name === first.font.name) ? first : null;
};

function firstWordWidth(line: Line): number {
  const p = line.pieces[0].rtl ? line.pieces[line.pieces.length - 1] : line.pieces[0];
  const w = p.rtl ? p.words[p.words.length - 1] : p.words[0];
  return w[1] - w[0];
}

/** Turns rows into paragraphs; wide gaps inside a row become tabs. */
function flowText(rows: Row[], x0: number, x1: number, ctx: Context, inCell = false): Paragraph[] {
  if (!rows.length) return [];
  interface Item { line: Line; leaders: Set<number>; mark: ReturnType<typeof markOf>; row: Row }
  // Justified lines can have gaps as wide as tabs: rejoin them when the lines around fill the same width.
  const full = median(rows.filter((r) => r.pieces.length === 1).map((r) => r.x1));
  const start = Math.min(...rows.map((r) => r.x0));
  const items: Item[] = rows.map((row, i) => {
    let mark = markOf(row);
    // "R. Okafor" is a name: letters are list marks only next to the letter before or after.
    if (mark && mark.mark.kind !== "bullet" && mark.mark.kind !== "decimal") {
      const { kind, pattern, value } = mark.mark;
      if (![value - 1, value + 1].some((v) => ctx.marks.has(`${kind}|${pattern}|${v}`))) mark = null;
    }
    // "CIFAR-" and "10. The next sentence": a number that only happens to start a line.
    const above = rows[i - 1];
    if (mark?.mark.kind === "decimal" && above && row.y - above.y < row.size * 1.6 && above.x1 > x1 - row.size * 3 && Math.abs(row.x0 - start) < row.size * 2.5 && /[-,(\p{Ll}]$/u.test(above.pieces[above.pieces.length - 1].text.trim())) {
      const { pattern, value } = mark.mark;
      if (!ctx.marks.has(`decimal|${pattern}|${value - 1}`)) mark = null;
    }
    if (row.pieces.length >= 2 && row.pieces.length <= 4) {
      const near = [rows[i - 1], rows[i + 1]].filter((r) => r && r.pieces.length === 1 && Math.abs(r.y - row.y) < row.size * 2 && Math.abs(r.x1 - row.x1) < 1.5 && Math.abs(r.x0 - row.x0) < row.size * 2.5 && r.x1 - r.x0 > (x1 - x0) * 0.6);
      const widest = Math.max(...row.pieces.slice(1).map((p, k) => p.x0 - row.pieces[k].x1));
      if (near.length && widest < row.size * 2.4) {
        const from = mark && row.pieces[0].text.trim() === mark.mark.text ? 1 : 0;
        const joined = row.pieces.slice(from).reduce((a, b) => joinPieces(a, b));
        return { ...rowToLine({ ...row, pieces: [...row.pieces.slice(0, from), joined] }), mark, row };
      }
    }
    return { ...rowToLine(row), mark, row };
  });
  const right = Math.max(...items.map((i) => i.line.x1), inCell ? 0 : Math.min(x1, full || x1));

  const groups: Item[][] = [];
  const tabbed = (item: Item) => item.line.pieces.length - (item.mark && item.line.pieces[0].text.trim() === item.mark.mark.text ? 1 : 0) > 1 || item.leaders.size > 0;
  const starts = (group: Item[], item: Item): boolean => {
    const prev = group[group.length - 1];
    const [a, b] = [prev.line, item.line];
    const ocrA = a.pieces[0].ocr;
    const ocrB = b.pieces[0].ocr;
    if (ocrA !== undefined && ocrB !== undefined) return ocrA !== ocrB;
    if (item.mark || tabbed(item) || tabbed(prev)) return true;
    const rtl = b.pieces[0].rtl;
    if (rtl !== a.pieces[0].rtl) return true;
    if (Math.abs(a.size - b.size) > Math.max(a.size, b.size) * 0.12) return true;
    const pitch = b.y - a.y;
    const usual = group.length > 1 ? (a.y - group[0].line.y) / (group.length - 1) : ctx.leading.get(Math.round(b.size)) ?? b.size * 1.3;
    if (pitch > usual * 1.22 + 0.5 || pitch > b.size * 2.4 || pitch <= 0) return true;
    const [la, lb] = [uniform(a), uniform(b)];
    if (la && lb && (la.font.bold !== lb.font.bold || la.color !== lb.color) && group.every((g) => uniform(g.line))) return true;
    // Would the first word of this line have fitted on the line above?
    const space = b.size * 0.25;
    const word = firstWordWidth(b);
    const middle = (l: Line) => (l.x0 + l.x1) / 2;
    const centered = Math.abs(middle(a) - middle(b)) < 1.5 && Math.abs(a.x0 - b.x0) > 3;
    if (centered) return a.x1 - a.x0 + space + word < (right - start) * 0.96 || group.some((g) => Math.abs(middle(g.line) - middle(b)) > 2);
    if (rtl ? a.x0 - space - word > start + 1 : a.x1 + space + word < right - 1) return true;
    const body = group[0].mark?.body;
    if (!rtl) {
      // Under a list mark the text hangs below its own start, or runs back to the margin.
      if (body !== undefined) return group.length > 1 && Math.abs(b.x0 - a.x0) > b.size * 0.8;
      const reference = group.length > 1 ? a.x0 : Math.min(a.x0, b.x0);
      if (b.x0 > reference + b.size * 0.8 && group.length > 1) return true;
      if (group.length === 1 && b.x0 > a.x0 + b.size * 0.8) return false; // hanging indent
      if (group.length > 1 && b.x0 < a.x0 - b.size * 0.8) return true;
    } else if (group.length > 1 && Math.abs(b.x1 - a.x1) > b.size * 0.8) return true;
    return false;
  };
  for (const item of items) {
    const group = groups[groups.length - 1];
    if (!group || starts(group, item)) groups.push([item]);
    else group.push(item);
  }

  const paragraphs = groups.map((group) => {
    const lines = group.map((g) => g.line);
    const rtl = lines.filter((l) => l.pieces[0].rtl).length > lines.length / 2;
    const size = median(lines.map((l) => l.size));
    let mark = group[0].mark;
    if (mark && lines.length === 1 && lines[0].x0 - x0 > (x1 - x0) * 0.12 && Math.abs(lines[0].x0 - x0 - (x1 - lines[0].x1)) < Math.max(3, (x1 - x0) * 0.012)) mark = null; // a centered title
    const pitches = lines.slice(1).map((l, i) => l.y - lines[i].y);
    const leading = median(pitches) || ctx.leading.get(Math.round(size)) || size * 1.22;
    const rest = lines.slice(1);
    const left = Math.min(...(rest.length ? rest : lines).map((l) => l.x0));
    const maxRight = Math.max(...lines.map((l) => l.x1));
    const spread = (values: number[]) => (values.length ? Math.max(...values) - Math.min(...values) : 0);
    const tolerance = Math.max(1, size * 0.12);

    // Hyphens and commas may stick out a little.
    const flush = (edges: number[], slack: number) => edges.length >= 4 && spread(edges) < size * 0.6 && edges.filter((e) => Math.abs(e - median(edges)) < slack).length >= edges.length * 0.7;
    let align: Align = rtl ? "right" : "left";
    if (lines.length >= 2 && !mark) {
      const bodyLines = lines.slice(0, -1);
      const lefts = spread(rest.map((l) => l.x0));
      const rights = spread((bodyLines.length > 1 ? bodyLines : lines).map((l) => l.x1));
      const middles = spread(lines.map((l) => (l.x0 + l.x1) / 2));
      if (middles < tolerance * 1.5 && spread(lines.map((l) => l.x0)) > tolerance * 2) align = "center";
      else if (lefts > tolerance * 2 && spread(lines.map((l) => l.x1)) < tolerance) align = "right";
      else if (lefts < tolerance && (lines.length >= 3 && rights < tolerance || flush(bodyLines.map((l) => l.x1), tolerance))) align = "justify";
      else if (lines.length === 2 && !rtl && Math.abs(lines[0].x1 - right) < tolerance && lines[0].pieces[0].words.length > 3 && Math.abs(wordGap(lines[0]) - wordGap(lines[1])) > size * 0.02) align = "justify";
    } else if (mark && lines.length >= 3 && spread(lines.slice(0, -1).map((l) => l.x1)) < tolerance) align = "justify";
    else if (!mark && lines.length === 1 && lines[0].pieces.length === 1) {
      const [l] = lines;
      const before = l.x0 - x0;
      const after = x1 - l.x1;
      const roomy = Math.max(size * 1.2, (x1 - x0) * 0.04);
      if (before > roomy && after > roomy && Math.abs(before - after) < Math.max(3, (x1 - x0) * 0.012)) align = "center";
      else if (!rtl && before > (x1 - x0) * 0.3 && after < Math.max(2.5, size * 0.4)) align = "right";
      else if (rtl && after > (x1 - x0) * 0.3 && before < Math.max(2.5, size * 0.4)) align = "left";
    }

    // How far the text may run before a word moves up a line.
    let limit = maxRight;
    if (align === "left" && lines.length > 1) {
      let room = Infinity;
      for (let i = 0; i < lines.length - 1; i++) room = Math.min(room, lines[i].x1 + size * 0.22 + firstWordWidth(lines[i + 1]));
      if (room > maxRight) limit = maxRight + Math.min((room - maxRight) * 0.6, size * 1.5);
    }

    const tabs: Tab[] = [];
    if (lines.length === 1) {
      const [{ line, leaders }] = group;
      const from = mark && line.pieces[0].text.trim() === mark.mark.text ? 2 : 1;
      for (let i = from; i < line.pieces.length; i++) {
        const p = line.pieces[i];
        const last = i === line.pieces.length - 1;
        const toEdge = last && Math.abs(p.x1 - right) < Math.max(2, size * 0.3);
        tabs.push(toEdge && !p.rtl ? { x: p.x1, align: "right", leader: leaders.has(i) } : { x: p.x0, align: "left", leader: leaders.has(i) });
      }
      if (leaders.has(line.pieces.length) && line.pieces.length) tabs.push({ x: right, align: "right", leader: true });
    }
    const list = mark ? mark.mark : undefined;
    return {
      kind: "text", lines, align, rtl, size, leading, left: mark && !rtl ? Math.min(mark.body, ...rest.map((l) => l.x0)) : left, right: maxRight, first: lines[0].x0, limit, tabs, list, body: mark?.body,
      top: lines[0].y - size * 0.78, bottom: lines[lines.length - 1].y + size * 0.22,
    } as Paragraph;
  });
  // The widest line of a centered title has no room beside it to show that it's centered.
  const middle = (p: Paragraph) => (Math.min(...p.lines.map((l) => l.x0)) + Math.max(...p.lines.map((l) => l.x1))) / 2;
  paragraphs.forEach((p, i) => {
    if (p.align === "center" || p.lines.length > 1 || p.tabs.length || p.list) return;
    const next = [paragraphs[i - 1], paragraphs[i + 1]].filter((q) => q?.align === "center" && Math.abs(middle(q) - middle(p)) < 1.5 && Math.abs(q.lines[0].y - p.lines[0].y) < p.size * 3);
    if (next.length) p.align = "center";
  });
  return paragraphs;
}

// ------------------------------------------------------------------
// A region without columns
// ------------------------------------------------------------------

function layoutFlow(atoms: Atom[], x0: number, x1: number, ctx: Context): Block[] {
  const rows = toRows(atoms.flatMap((a) => a.piece ?? []));
  const objects = atoms.flatMap((a) => a.block ?? []).sort((a, b) => a.top - b.top);
  const rules = objects.filter((o): o is RuleLine => o.kind === "rule");
  const solid = objects.filter((o): o is Table | Figure => o.kind !== "rule");
  const blocks: Block[] = [];
  const usedRules = new Set<RuleLine>();
  const stops = solid.map((o) => (o.top + o.bottom) / 2);

  let pending: Row[] = [];
  const flush = () => {
    if (pending.length) {
      ctx.stats.rows += pending.length;
      ctx.stats.loose += pending.filter((r) => r.pieces.length >= 3).length;
      blocks.push(...flowText(pending, x0, x1, ctx));
    }
    pending = [];
  };
  for (let i = 0; i < rows.length; ) {
    const row = rows[i];
    const mark = markOf(row);
    const count = row.pieces.length - (mark ? 1 : 0);
    if (count >= 2) {
      const lined = findLined(rows, i, x0, x1, stops);
      if (lined) {
        // A single line right above that lines up with the columns is not part of it; keep it as text.
        flush();
        const part = rows.slice(i, lined.end);
        const top = part[0].y - part[0].size * 1.6;
        const bottom = part[part.length - 1].y + part[part.length - 1].size * 1.1;
        const own = rules.filter((r) => r.y > top && r.y < bottom && r.x1 > lined.cols[0][0] && r.x0 < lined.cols[lined.cols.length - 1][1]);
        own.forEach((r) => usedRules.add(r));
        blocks.push(linedTable(part, lined.cols, x0, x1, ctx, own));
        ctx.stats.rows += part.length;
        i = lined.end;
        continue;
      }
    }
    pending.push(row);
    // Paragraphs don't run past a picture, table or line.
    const next = rows[i + 1];
    if (next && objects.some((o) => (o.kind === "rule" ? o.y > row.y && o.y < next.y - next.size * 0.5 : (o.top + o.bottom) / 2 > row.y && (o.top + o.bottom) / 2 < next.y && !(o.kind === "figure" && o.beside)))) flush();
    i++;
  }
  flush();

  for (const o of solid) {
    if (o.kind === "figure") {
      const beside = rows.some((r) => r.y - r.size * 0.4 > o.top + 1 && r.y - r.size * 0.4 < o.bottom - 1);
      if (beside || o.beside) {
        o.beside = true;
        ctx.floats.push(o);
        continue;
      }
    }
    blocks.push(o);
  }
  blocks.push(...rules.filter((r) => !usedRules.has(r)));
  return blocks.sort((a, b) => a.top - b.top || a.bottom - b.bottom);
}

/**
 * Some tables only have lines between columns, or keep many entries in one tall row. When a cell is a
 * stack of numbers, every line of it is a row of its own.
 */
function splitStacked(grid: Grid): Grid {
  let { ys, cells } = grid;
  for (let r = ys.length - 2; r >= 0; r--) {
    const inRow = cells.filter((c) => c.row === r);
    if (inRow.length < 2 || inRow.some((c) => c.rowSpan > 1 || c.inner.length) || cells.some((c) => c.row < r && c.row + c.rowSpan > r)) continue;
    const stacked = inRow.some((c) => c.pieces.length >= 3 && c.pieces.filter((p) => NUMBER.test(p.text.trim()) || /^[-\u2013\u2014\u20ac$\u00a3%]$/.test(p.text.trim())).length >= c.pieces.length * 0.8 && new Set(c.pieces.map((p) => Math.round(p.y))).size >= 3);
    if (!stacked) continue;
    const xs = inRow.map((c) => c.box.x);
    xs.push(inRow[inRow.length - 1].box.x + inRow[inRow.length - 1].box.width);
    const cols = inRow.map((c): [number, number] => [Math.min(c.box.x + 1, ...c.pieces.map((p) => p.x0)), Math.max(c.box.x + 2, ...c.pieces.map((p) => p.x1))]);
    const parts = groupRows(toRows(inRow.flatMap((c) => c.pieces)), cols, xs, []);
    if (parts.length < 3) continue;
    const cuts = parts.slice(1).map((p, i) => (parts[i].bottom + p.top) / 2);
    const extra = cuts.length;
    const edges = [ys[r], ...cuts, ys[r + 1]];
    ys = [...ys.slice(0, r + 1), ...cuts, ...ys.slice(r + 1)];
    cells = [
      ...cells.filter((c) => c.row !== r).map((c) => (c.row > r ? { ...c, row: c.row + extra } : c)),
      ...parts.flatMap((part, i) => inRow.map((c, k) => ({
        ...c, row: r + i, box: { ...c.box, y: edges[i], height: edges[i + 1] - edges[i] }, pieces: part.slots.filter((s) => s.col === k).flatMap((s) => s.pieces),
        borders: { ...c.borders, top: i ? undefined : c.borders.top, bottom: i < extra ? undefined : c.borders.bottom },
      }))),
    ].sort((a, b) => a.row - b.row || a.col - b.col);
  }
  return { ...grid, ys, cells };
}

function gridToTable(source: Grid, ctx: Context, figures: Figure[]): Table {
  const grid = splitStacked(source);
  const cells: TableCell[] = grid.cells.map((c) => {
    const atoms: Atom[] = c.pieces.map(pieceAtom);
    for (const inner of c.inner) {
      const table = gridToTable(inner, ctx, figures);
      atoms.push({ x0: table.box.x, x1: table.box.x + table.box.width, top: table.top, bottom: table.bottom, block: table });
    }
    for (const f of figures) {
      const cx = f.box.x + f.box.width / 2;
      const cy = f.box.y + f.box.height / 2;
      if (cx > c.box.x && cx < c.box.x + c.box.width && cy > c.box.y && cy < c.box.y + c.box.height) atoms.push({ x0: f.box.x, x1: f.box.x + f.box.width, top: f.top, bottom: f.bottom, block: f });
    }
    const plain = atoms.every((a) => a.piece);
    const blocks = plain && (c.box.width < 220 || atoms.length < 8) ? cellBlocks(c.pieces, c.box, ctx) : layoutRegion(atoms, c.box.x, c.box.x + c.box.width, ctx, 4);
    return { row: c.row, col: c.col, rowSpan: c.rowSpan, colSpan: c.colSpan, box: c.box, blocks, shade: c.shade, borders: c.borders };
  });
  alignColumns(cells, grid.xs.length - 1);
  return { kind: "table", xs: grid.xs, ys: grid.ys, cells, box: grid.box, top: grid.box.y, bottom: grid.box.y + grid.box.height, ruled: true };
}

/** Usual distance between lines of running text, per font size. */
function usualLeading(pieces: Piece[]): Map<number, number> {
  const found = new Map<number, number[]>();
  const rows = [...pieces].filter((p) => wordCount(p.text) >= 4);
  for (let i = 0; i < rows.length; i++) {
    for (let k = i + 1; k < rows.length && rows[k].y - rows[i].y < rows[i].size * 2.2; k++) {
      const [a, b] = [rows[i], rows[k]];
      if (Math.abs(a.size - b.size) > 0.3 || b.y - a.y < a.size * 0.8 || Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) < Math.min(a.x1 - a.x0, b.x1 - b.x0) * 0.5) continue;
      const key = Math.round(a.size);
      const list = found.get(key);
      if (list) list.push(b.y - a.y);
      else found.set(key, [b.y - a.y]);
      break;
    }
  }
  return new Map([...found].map(([size, values]) => [size, median(values)]));
}

/** Paragraphs of a justified page that end a little unevenly are justified too, short ones follow the rest. */
function settleAlignment(blocks: Block[]) {
  const found: Paragraph[] = [];
  const visit = (list: Block[]) => {
    for (const b of list) {
      if (b.kind === "text") found.push(b);
      else if (b.kind === "columns") b.columns.forEach((c) => visit(c.blocks));
    }
  };
  visit(blocks);
  const long = found.filter((p) => p.lines.length >= 3 && !p.rtl && p.lines.every((l) => l.pieces[0].ocr === undefined));
  const justified = long.filter((p) => p.align === "justify").length;
  if (justified < 2 || justified < long.length * 0.45) return;
  for (const p of found) {
    if (p.align !== "left" || p.lines.length < 2 || p.rtl) continue;
    const body = p.lines.slice(0, -1);
    const lefts = p.lines.slice(1).map((l) => l.x0);
    if (body.every((l) => p.right - l.x1 < p.size * 0.6) && Math.max(...lefts) - Math.min(...lefts) < p.size * 0.2) p.align = "justify";
  }
}

/** One line drawn in several parts. */
function joinStrokes(strokes: PageContent["strokes"]): PageContent["strokes"] {
  const out: PageContent["strokes"] = [];
  for (const s of [...strokes].sort((a, b) => a.axis.localeCompare(b.axis) || a.at - b.at || a.start - b.start)) {
    const host = out.findLast((o) => o.axis === s.axis && Math.abs(o.at - s.at) < 0.8 && s.start <= o.end + 2 && s.end >= o.start - 2 && o.color === s.color && Math.abs(o.width - s.width) < 0.8);
    if (host) {
      host.start = Math.min(host.start, s.start);
      host.end = Math.max(host.end, s.end);
    } else out.push({ ...s });
  }
  return out;
}

/**
 * `content` is used up in the process: lines and boxes move into the blocks they belong to.
 * With `liveLabels` words in charts and diagrams stay text instead of becoming part of the picture.
 */
export function layoutPage(content: PageContent, text: PageText, liveLabels = false): PageLayout {
  const verticals = content.strokes.filter((s) => s.axis === "v").map((s) => ({ at: s.at, start: s.start, end: s.end }));
  const split = verticals.length < 2000 ? splitAtLines(text.pieces, verticals, splitPiece) : text.pieces;
  const sizes = new Map<number, number>();
  for (const p of split) sizes.set(Math.round(p.size), (sizes.get(Math.round(p.size)) ?? 0) + p.text.length);
  const size = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10;
  const marks = new Set<string>();
  for (const row of toRows(split)) {
    for (const p of row.pieces) {
      const mark = readMark(/^\S+/.exec(p.text)?.[0] ?? "");
      if (mark) marks.add(`${mark.kind}|${mark.pattern}|${mark.value}`);
    }
  }
  const ctx: Context = { marks, page: content, size, floats: [], leading: usualLeading(split), stats: { rows: 0, loose: 0 } };

  const strokes = content.strokes.slice();
  const fills = content.fills.slice();
  const found = findRuledTables(content, split);
  const { charts, loose } = found;
  const { formulas, rest } = findFormulas(content, found.rest);
  let { grids } = found;
  for (const cell of grids.flatMap((g) => g.cells)) {
    if (!cell.pieces.some((p) => p.units.some((u) => u.tall))) continue;
    const own = findFormulas(content, cell.pieces);
    cell.pieces = own.rest;
    formulas.push(...own.formulas);
  }
  const { figures, rest: free } = findFigures(content, rest, charts, liveLabels);
  // Boxes inside a diagram are part of it, not tables.
  if (!liveLabels) grids = grids.filter((g) => {
    const host = figures.find((f) => !f.picture && !f.beside && f.box.width * f.box.height > g.box.width * g.box.height * 2 && g.box.x > f.box.x - 3 && g.box.y > f.box.y - 3 && g.box.x + g.box.width < f.box.x + f.box.width + 3 && g.box.y + g.box.height < f.box.y + f.box.height + 3);
    if (!host) return true;
    const within = (b: Box) => b.x > g.box.x - 3 && b.y > g.box.y - 3 && b.x + b.width < g.box.x + g.box.width + 3 && b.y + b.height < g.box.y + g.box.height + 3;
    for (const s of strokes) if (within(strokeBox(s))) host.ops.add(s.op);
    for (const f of fills) if (within(f)) host.ops.add(f.op);
    for (const c of g.cells) for (const p of [...c.pieces, ...c.inner.flatMap((i) => i.cells.flatMap((k) => k.pieces))]) for (const u of p.units) if (u.op !== undefined) host.ops.add(u.op);
    return false;
  });
  for (const { box, ops } of formulas) figures.push({ kind: "figure", box, ops, picture: false, beside: false, top: box.y, bottom: box.y + box.height });
  const inGrid = (f: Figure) => grids.some((g) => {
    const cx = f.box.x + f.box.width / 2;
    const cy = f.box.y + f.box.height / 2;
    return cx > g.box.x && cx < g.box.x + g.box.width && cy > g.box.y && cy < g.box.y + g.box.height && f.box.width < g.box.width * 1.02 && f.box.height < g.box.height * 1.02;
  });
  const inside = figures.filter(inGrid);
  const outside = figures.filter((f) => !inside.includes(f));
  const atoms: Atom[] = free.map(pieceAtom);
  for (const grid of grids) {
    const table = gridToTable(grid, ctx, inside);
    atoms.push({ x0: table.box.x, x1: table.box.x + table.box.width, top: table.top, bottom: table.bottom, block: table });
  }
  for (const f of outside) {
    if (f.beside) ctx.floats.push(f);
    else atoms.push({ x0: f.box.x, x1: f.box.x + f.box.width, top: f.top, bottom: f.bottom, block: f });
  }
  content.strokes = joinStrokes(content.strokes);
  for (const s of content.strokes) {
    if (s.axis !== "h" || s.end - s.start < 24) continue;
    atoms.push({ x0: s.start, x1: s.end, top: s.at - s.width / 2, bottom: s.at + s.width / 2, block: { kind: "rule", x0: s.start, x1: s.end, y: s.at, width: s.width, color: s.color, top: s.at - s.width / 2, bottom: s.at + s.width / 2 } });
  }
  const texts = atoms.filter((a) => a.piece || a.block?.kind !== "rule");
  const x0 = texts.length ? Math.min(...texts.map((a) => a.x0)) : 0;
  const x1 = texts.length ? Math.max(...texts.map((a) => a.x1)) : content.width;
  const blocks = layoutRegion(atoms, x0, x1, ctx);
  settleAlignment(blocks);

  // Anything drawn that found no place yet stays as a small picture where it was.
  const dividers = (s: PageContent["strokes"][number]) => blocks.some((b) => b.kind === "columns" && s.end - s.start > (b.bottom - b.top) * 0.6 && b.columns.some((c, i) => i && s.at > b.columns[i - 1].x1 && s.at < c.x0));
  for (const s of content.strokes) if ((s.axis === "v" && !dividers(s)) || (s.axis === "h" && s.end - s.start < 24)) loose.push({ ...strokeBox(s), op: s.op });
  for (const f of content.fills) if (!/^#f[ef]f[ef]f[ef]$/.test(f.color) && f.width * f.height < content.width * content.height * 0.5) loose.push({ x: f.x, y: f.y, width: f.width, height: f.height, op: f.op });
  const scraps = cluster(loose, content.width, content.height).map(unite).map((box, i, all) => ({ box: { x: box.x - 0.8, y: box.y - 0.8, width: box.width + 1.6, height: box.height + 1.6 }, i, all }));
  if (scraps.length <= 80) {
    for (const { box } of scraps) {
      if (box.width < 4 && box.height < 4) continue;
      const ops = new Set(loose.filter((l) => l.x >= box.x && l.y >= box.y && l.x + l.width <= box.x + box.width && l.y + l.height <= box.y + box.height).map((l) => l.op));
      ctx.floats.push({ kind: "figure", box, ops, picture: false, beside: true, top: box.y, bottom: box.y + box.height });
    }
  }
  return { width: content.width, height: content.height, content, blocks, floats: ctx.floats, turned: text.turned, scatter: ctx.stats.rows ? ctx.stats.loose / ctx.stats.rows : 0, lineCount: text.pieces.length };
}

/** Text of a line; tabs between its pieces. */
export const lineRuns = (line: Line, from = 0): Run[][] => line.pieces.slice(from).map((p) => toRuns(p.units));

const lineCount = (blocks: Block[]): number => blocks.reduce((n, b) => n + (b.kind === "text" ? b.lines.length : b.kind === "columns" ? Math.max(...b.columns.map((c) => lineCount(c.blocks))) : b.kind === "table" ? b.ys.length : b.kind === "figure" ? Math.round(b.box.height / 14) : 0), 0);

/** Columns of text that is read down one and then the next, unlike short blocks that stand side by side. */
export const isRunning = (c: Columns) => c.columns.every((column) => lineCount(column.blocks) >= 8) && c.columns.some((column) => column.blocks.some((b) => b.kind === "text" && b.lines.length >= 4));
