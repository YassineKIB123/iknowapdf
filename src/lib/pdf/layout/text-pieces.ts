/**
 * Joins glyphs into pieces of text: runs of words on one baseline, split where the gap is too wide to
 * be a space. Right-to-left text is put back into reading order, raised and lowered characters join
 * the line they belong to, and lines drawn under text become underlines.
 */
import { settleSigns } from "./equations";
import type { Fill, Glyph, PageContent, PdfFont, Stroke } from "./page-content";

export interface TextStyle {
  font: PdfFont;
  size: number;
  color: string;
  /** Extra space after every letter, in points. */
  tracking: number;
  /** Extra room per letter in twentieths of a point, to keep a line as it was. */
  fit?: number;
  link?: string;
  script?: "super" | "sub";
  underline?: boolean;
  strike?: boolean;
  highlight?: string;
}

/** One character (or ligature) in reading order; spaces between words are units too. */
export interface Unit {
  text: string;
  x0: number;
  x1: number;
  style: TextStyle;
  /** Operator that draws it, and the glyph's place in it. */
  op?: number;
  index?: number;
  /** Its own baseline, when that isn't the line's. */
  y?: number;
  /** Top and bottom of a large math sign. */
  tall?: [number, number];
}

export interface Piece {
  x0: number;
  x1: number;
  /** Baseline. */
  y: number;
  size: number;
  units: Unit[];
  text: string;
  rtl: boolean;
  /** Left and right edge of every word, left to right. */
  words: [number, number][];
  /** Read by OCR: the paragraph Tesseract put the line in. */
  ocr?: number;
}

export interface Run {
  text: string;
  style: TextStyle;
}

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
const MARK = /^\p{M}+$/u;
const count = (text: string, re: RegExp) => (text.match(re) || []).length;
export const isRtl = (text: string) =>
  count(text, /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/g) > count(text, /[A-Za-z\u00c0-\u024f\u0370-\u052f\u0900-\u0dff\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/g);

type Direction = "r" | "l" | "n";
const direction = (text: string): Direction => (RTL.test(text) ? "r" : /[\p{L}\p{N}]/u.test(text) ? "l" : "n");

/** Turns units ordered left to right on the page into reading order. */
function readingOrder(units: Unit[], rtl: boolean): Unit[] {
  const dirs = units.map((u) => direction(u.text));
  for (let i = 0; i < dirs.length; i++) {
    if (dirs[i] !== "n") continue;
    let end = i;
    while (end < dirs.length && dirs[end] === "n") end++;
    const before = dirs[i - 1] ?? "n";
    const after = dirs[end] ?? "n";
    const value = before === after && before !== "n" ? before : rtl ? "r" : "l";
    // Signs inside or next to a number stay with it: 12.5, 50%, -3.
    for (let k = i; k < end; k++) {
      const sign = end - i === 1 && /^[.,:/%+\-\u2212$\u20ac]$/.test(units[k].text) && (/\d/.test(units[k - 1]?.text ?? "") || /\d/.test(units[k + 1]?.text ?? ""));
      dirs[k] = sign ? "l" : value;
    }
    i = end - 1;
  }
  const runs: { dir: Direction; units: Unit[] }[] = [];
  units.forEach((u, i) => {
    const last = runs[runs.length - 1];
    if (last?.dir === dirs[i]) last.units.push(u);
    else runs.push({ dir: dirs[i], units: [u] });
  });
  if (rtl) runs.reverse();
  return runs.flatMap((r) => (r.dir === "r" ? r.units.reverse() : r.units));
}

/** The size most of the letters have. */
function mainSize(items: { size: number; text: string }[]): number {
  const weights = new Map<number, number>();
  for (const g of items) {
    const key = Math.round(g.size * 4) / 4;
    weights.set(key, (weights.get(key) ?? 0) + g.text.length);
  }
  let best = 10;
  let most = -1;
  for (const [size, weight] of weights) {
    if (weight > most) {
      best = size;
      most = weight;
    }
  }
  return best;
}

interface Row {
  y: number;
  size: number;
  glyphs: (Glyph & { script?: "super" | "sub" })[];
}

function findRows(glyphs: Glyph[]): Row[] {
  const sorted = [...glyphs].sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const rows: Row[] = [];
  for (const g of sorted) {
    let row: Row | undefined;
    for (let i = rows.length - 1; i >= 0 && i >= rows.length - 4; i--) {
      if (Math.abs(g.y - rows[i].y) <= Math.min(g.size, rows[i].size) * 0.22) {
        row = rows[i];
        break;
      }
    }
    if (!row) rows.push((row = { y: g.y, size: g.size, glyphs: [] }));
    row.glyphs.push(g);
  }
  for (const row of rows) {
    row.size = mainSize(row.glyphs);
    row.glyphs.sort((a, b) => a.x0 - b.x0 || a.x1 - b.x1);
  }
  return rows;
}

/** Footnote numbers, exponents and indices have their own baseline: move them into the line they touch. */
function joinScripts(rows: Row[]) {
  for (const row of rows) {
    const near = rows.filter((r) => r !== row && Math.abs(r.y - row.y) < r.size * 0.75);
    if (!near.length) continue;
    const groups: Glyph[][] = [];
    for (const g of row.glyphs) {
      const last = groups[groups.length - 1];
      if (last && g.x0 - last[last.length - 1].x1 < g.size * 0.5) last.push(g);
      else groups.push([g]);
    }
    const left: Glyph[] = [];
    for (const group of groups) {
      const x0 = group[0].x0;
      const x1 = group[group.length - 1].x1;
      const letters = group.reduce((n, g) => n + g.text.trim().length, 0);
      // The row can hold ordinary text of another column, so sizes are compared for this group only.
      const size = mainSize(group);
      const { y } = group[0];
      const host = letters && letters <= 14
        ? near.find((r) => r.size * 0.88 >= size && y - r.y < r.size * 0.32 && r.y - y < r.size * 0.62 && r.glyphs.some((g) => g.text.trim() && g.size * 0.88 >= size && ((x0 - g.x1 < r.size * 0.3 && x0 - g.x1 > -r.size * 0.35) || (g.x0 - x1 < r.size * 0.25 && g.x0 - x1 > -r.size * 0.2))))
        : undefined;
      if (host) {
        const script = y < host.y ? "super" : "sub";
        host.glyphs.push(...group.map((g) => ({ ...g, script: script as "super" | "sub" })));
        host.glyphs.sort((a, b) => a.x0 - b.x0 || a.x1 - b.x1);
      } else left.push(...group);
    }
    row.glyphs = left;
  }
  return rows.filter((r) => r.glyphs.length);
}

const styleCache = new Map<string, TextStyle>();
function styleOf(g: Glyph & { script?: "super" | "sub" }, tracking: number): TextStyle {
  const size = Math.round(g.size * 10) / 10;
  const gap = Math.abs(tracking) < g.size * 0.015 ? 0 : Math.round(tracking * 20) / 20;
  const key = [g.font.name, g.font.bold, g.font.italic, g.font.kind, size, g.color, gap, g.link ?? "", g.script ?? ""].join("|");
  let style = styleCache.get(key);
  if (!style) {
    if (styleCache.size > 5000) styleCache.clear();
    styleCache.set(key, (style = { font: g.font, size, color: g.color, tracking: gap, link: g.link, script: g.script }));
  }
  return style;
}

function rowPieces(row: Row): Piece[] {
  // Marks above or below a letter have no width of their own: keep them with the letter.
  const glyphs: (Glyph & { script?: "super" | "sub" })[] = [];
  const marks: Glyph[] = [];
  for (const g of row.glyphs) {
    if (MARK.test(g.text) && g.x1 - g.x0 < g.size * 0.6) marks.push(g);
    else {
      const last = glyphs[glyphs.length - 1];
      // Bold made by printing twice, and shadows.
      if (last && last.text === g.text && g.text.trim() && Math.abs(last.x0 - g.x0) < Math.max(0.4, (last.x1 - last.x0) * 0.35)) {
        if (Math.abs(last.x0 - g.x0) > 0.05 && !last.font.bold && last.color === g.color) last.font = { ...last.font, bold: true };
        continue;
      }
      glyphs.push({ ...g });
    }
  }
  if (!glyphs.length) return [];
  for (const m of marks) {
    const center = (m.x0 + m.x1) / 2;
    let host = glyphs[0];
    for (const g of glyphs) if (Math.abs((g.x0 + g.x1) / 2 - center) < Math.abs((host.x0 + host.x1) / 2 - center)) host = g;
    host.text = (host.text + m.text).normalize("NFC");
  }

  // Letters set apart one by one (H E A D I N G) are one word: measure the usual gap first.
  const gaps: number[] = [];
  let printed = 0;
  for (let i = 1; i < glyphs.length; i++) {
    if (!glyphs[i].text.trim() || !glyphs[i - 1].text.trim()) continue;
    printed++;
    gaps.push((glyphs[i].x0 - glyphs[i - 1].x1) / row.size);
  }
  gaps.sort((a, b) => a - b);
  const usual = printed >= 5 ? gaps[Math.floor(gaps.length / 2)] : 0;
  const loose = usual > 0.1 && gaps[Math.floor(gaps.length * 0.2)] > usual * 0.6 ? usual : 0;

  interface Word { glyphs: typeof glyphs; x0: number; x1: number }
  const words: Word[] = [];
  let word: Word | null = null;
  let spaceBefore = 0;
  for (const g of glyphs) {
    if (!g.text.trim()) {
      word = null;
      spaceBefore = Math.max(spaceBefore, g.x1);
      continue;
    }
    const limit = Math.min(g.size, row.size) * (0.16 + loose + (loose ? 0.12 : 0));
    if (word && g.x0 - word.x1 <= limit) {
      word.glyphs.push(g);
      word.x1 = Math.max(word.x1, g.x1);
    } else words.push((word = { glyphs: [g], x0: g.x0, x1: g.x1 }));
  }
  if (!words.length) return [];

  const between = words.slice(1).map((w, i) => w.x0 - words[i].x1).sort((a, b) => a - b);
  const usualSpace = between.length ? between[Math.floor(between.length / 2)] : 0;
  const split = Math.max(row.size * 0.95, Math.min(usualSpace * 1.9, row.size * 1.6));
  const groups: Word[][] = [[words[0]]];
  for (let i = 1; i < words.length; i++) {
    if (words[i].x0 - words[i - 1].x1 > split) groups.push([words[i]]);
    else groups[groups.length - 1].push(words[i]);
  }
  return groups.map((group) => makePiece(group.map((w) => ({
    x0: w.x0, x1: w.x1,
    units: w.glyphs.map((g) => ({ text: g.text, x0: g.x0, x1: g.x1, op: g.op, index: g.index, y: g.script ? g.y : undefined, tall: g.hang && g.top !== undefined ? [g.top, g.top + g.hang] : undefined, style: styleOf(g, g.tracking + loose * row.size) })),
  })), row.y));
}

/** Builds a piece from words ordered left to right. */
export function makePiece(words: { x0: number; x1: number; units: Unit[] }[], y: number, ocr?: number): Piece {
  const visual: Unit[] = [];
  words.forEach((w, i) => {
    if (i) {
      const before = visual[visual.length - 1];
      const next = w.units[0];
      visual.push({ text: " ", x0: words[i - 1].x1, x1: w.x0, style: before.style.script && !next.style.script ? next.style : before.style });
    }
    visual.push(...w.units);
  });
  const plain = visual.map((u) => u.text).join("");
  const rtl = isRtl(plain);
  const units = RTL.test(plain) && ocr === undefined ? readingOrder(visual, rtl) : visual;
  const letters = visual.filter((u) => u.text.trim() && !u.style.script);
  return {
    x0: words[0].x0, x1: Math.max(...words.map((w) => w.x1)), y,
    size: mainSize((letters.length ? letters : visual).map((u) => ({ size: u.style.size, text: u.text }))),
    units, text: units.map((u) => u.text).join(""), rtl, words: words.map((w) => [w.x0, w.x1]), ocr,
  };
}

/** Two pieces of the same line as one; `gap` text goes between them. */
export function joinPieces(a: Piece, b: Piece, gap = " "): Piece {
  const [first, second] = (a.rtl && b.rtl) === a.x0 < b.x0 ? [b, a] : [a, b];
  const units = [...first.units, { text: gap, x0: Math.min(a.x1, b.x1), x1: Math.max(a.x0, b.x0), style: first.units[first.units.length - 1].style }, ...second.units];
  return {
    ...a, x0: Math.min(a.x0, b.x0), x1: Math.max(a.x1, b.x1), size: a.text.length >= b.text.length ? a.size : b.size,
    units, text: units.map((u) => u.text).join(""), words: [...a.words, ...b.words].sort((p, q) => p[0] - q[0]),
  };
}

/** Lines right under or through text belong to it. Returns the ones used. */
function markLines(pieces: Piece[], strokes: Stroke[]): Set<Stroke> {
  const used = new Set<Stroke>();
  for (const s of strokes) {
    if (s.axis !== "h" || s.end - s.start < 1.5) continue;
    const covered: { piece: Piece; under: boolean }[] = [];
    let length = 0;
    for (const p of pieces) {
      if (s.width > p.size * 0.16 || s.start > p.x1 || s.end < p.x0) continue;
      const below = s.at - p.y;
      const under = below > -p.size * 0.03 && below < p.size * 0.24;
      const through = below < -p.size * 0.17 && below > -p.size * 0.42;
      if (!under && !through) continue;
      covered.push({ piece: p, under });
      length += Math.min(p.x1, s.end) - Math.max(p.x0, s.start);
    }
    // A table line or a blank to fill in runs on where there is no text.
    if (!covered.length || length < (s.end - s.start) * 0.82) continue;
    used.add(s);
    for (const { piece, under } of covered) {
      piece.units = piece.units.map((u) => {
        const middle = (u.x0 + u.x1) / 2;
        if (middle < s.start - 0.5 || middle > s.end + 0.5) return u;
        return { ...u, style: withLook(u.style, under ? { underline: true } : { strike: true }) };
      });
    }
  }
  return used;
}

const looks = new WeakMap<TextStyle, Map<string, TextStyle>>();
function withLook(style: TextStyle, change: Partial<TextStyle>): TextStyle {
  const key = JSON.stringify(change);
  let known = looks.get(style);
  if (!known) looks.set(style, (known = new Map()));
  let out = known.get(key);
  if (!out) known.set(key, (out = { ...style, ...change }));
  return out;
}

/** Color bars as high as the text they sit behind are highlighted text. Returns the ones used. */
function markHighlights(pieces: Piece[], fills: Fill[]): Set<Fill> {
  const used = new Set<Fill>();
  for (const f of fills) {
    if (/^#f[c-f]f[c-f]f[c-f]$/.test(f.color)) continue;
    const inside = pieces.filter((p) => p.y > f.y && p.y < f.y + f.height + p.size * 0.1 && p.x1 > f.x && p.x0 < f.x + f.width);
    if (inside.length !== 1) continue;
    const [p] = inside;
    if (f.height > p.size * 1.75 || f.height < p.size * 0.6) continue;
    const hit = p.units.filter((u) => u.text.trim() && (u.x0 + u.x1) / 2 > f.x && (u.x0 + u.x1) / 2 < f.x + f.width);
    if (!hit.length) continue;
    const length = Math.max(...hit.map((u) => u.x1)) - Math.min(...hit.map((u) => u.x0));
    if (length < f.width - p.size * 1.1) continue;
    used.add(f);
    p.units = p.units.map((u) => ((u.x0 + u.x1) / 2 > f.x && (u.x0 + u.x1) / 2 < f.x + f.width ? { ...u, style: withLook(u.style, { highlight: f.color }) } : u));
  }
  return used;
}

export interface PageText {
  pieces: Piece[];
  /** Text that isn't level, by angle; coordinates run along and across the text. */
  turned: { angle: number; pieces: Piece[] }[];
  /** Operators of the lines and boxes that became underlines and highlights. */
  marks: Set<number>;
}

const TICK_FONT: PdfFont = { name: "SegoeUISymbol", bold: false, italic: false, kind: "sans-serif", type3: false };

/** Small empty squares in front of text are boxes to tick: they become characters. */
function findTickBoxes(page: PageContent): Set<Stroke> {
  const used = new Set<Stroke>();
  const short = page.strokes.filter((s) => s.end - s.start > 5 && s.end - s.start < 15);
  if (short.length > 1200) return used;
  const vertical = short.filter((s) => s.axis === "v");
  const near = (a: number, b: number) => Math.abs(a - b) < 1;
  for (const top of short) {
    if (top.axis !== "h" || used.has(top)) continue;
    const side = top.end - top.start;
    const bottom = short.find((s) => s !== top && s.axis === "h" && !used.has(s) && near(s.start, top.start) && near(s.end, top.end) && Math.abs(s.at - top.at - side) < side * 0.2);
    if (!bottom) continue;
    const edges = [top.start, top.end].map((x) => vertical.find((s) => !used.has(s) && near(s.at, x) && near(s.start, top.at) && near(s.end, bottom.at)));
    if (!edges[0] || !edges[1]) continue;
    const inside = page.glyphs.filter((g) => g.angle === 0 && g.text.trim() && g.x0 > top.start - 1 && g.x1 < top.end + 1 && g.y > top.at && g.y < bottom.at + 1.5);
    if (inside.length > 1) continue;
    const middle = (top.at + bottom.at) / 2;
    const beside = page.glyphs.filter((g) => g.angle === 0 && /[\p{L}\p{N}]/u.test(g.text) && Math.abs(g.y - g.size * 0.33 - middle) < Math.max(side, g.size) * 0.55 && ((g.x0 >= top.end - 0.5 && g.x0 < top.end + 16) || (g.x1 <= top.start + 0.5 && g.x1 > top.start - 6)));
    if (!beside.length) continue;
    const line = beside.reduce((a, b) => (Math.abs(a.x0 - top.end) < Math.abs(b.x0 - top.end) ? a : b));
    page.glyphs = page.glyphs.filter((g) => !inside.includes(g));
    page.glyphs.push({ text: inside.length ? "\u2612" : "\u2610", x0: top.start, x1: top.end, y: line.y, size: Math.min(line.size * 1.25, side * 1.05), font: TICK_FONT, color: top.color, angle: 0, tracking: 0, hidden: false, op: top.op });
    for (const s of [top, bottom, edges[0], edges[1]]) used.add(s);
  }
  if (used.size) page.strokes = page.strokes.filter((s) => !used.has(s));
  return used;
}

/** Finds the text of a page. Lines and boxes that belong to text are removed from `page`. */
export function findPieces(page: PageContent, tickBoxes = true): PageText {
  const boxes = tickBoxes ? findTickBoxes(page) : [];
  settleSigns(page.glyphs);
  const level: Glyph[] = [];
  const turnedGlyphs = new Map<number, Glyph[]>();
  for (const g of page.glyphs) {
    if (g.angle === 0) level.push(g);
    else {
      const angle = Math.round(g.angle);
      const list = turnedGlyphs.get(angle);
      if (list) list.push(g);
      else turnedGlyphs.set(angle, [g]);
    }
  }
  const pieces = joinScripts(findRows(level)).flatMap(rowPieces);
  const lines = markLines(pieces, page.strokes);
  if (lines.size) page.strokes = page.strokes.filter((s) => !lines.has(s));
  const bars = markHighlights(pieces, page.fills);
  if (bars.size) page.fills = page.fills.filter((f) => !bars.has(f));
  return {
    marks: new Set([...lines, ...bars, ...boxes].map((m) => m.op)),
    pieces: pieces.sort((a, b) => a.y - b.y || a.x0 - b.x0),
    turned: [...turnedGlyphs].map(([angle, glyphs]) => ({ angle, pieces: joinScripts(findRows(glyphs)).flatMap(rowPieces) })),
  };
}

const sameLook = (a: TextStyle, b: TextStyle) =>
  a === b || (a.font.name === b.font.name && a.font.bold === b.font.bold && a.font.italic === b.font.italic && a.size === b.size && a.color === b.color && Math.abs(a.tracking - b.tracking) < 0.1 && a.fit === b.fit && a.link === b.link &&
    a.script === b.script && Boolean(a.underline) === Boolean(b.underline) && Boolean(a.strike) === Boolean(b.strike) && a.highlight === b.highlight);

/** Merges units into runs with one look each. */
export function toRuns(units: Unit[]): Run[] {
  const runs: Run[] = [];
  for (const u of units) {
    const last = runs[runs.length - 1];
    if (last && (sameLook(last.style, u.style) || (!u.text.trim() && !u.style.underline && !u.style.highlight && !last.style.underline && !last.style.highlight && last.style.script === undefined))) last.text += u.text;
    else runs.push({ text: u.text, style: u.style });
  }
  return runs;
}
