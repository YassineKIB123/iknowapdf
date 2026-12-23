/**
 * The text of a page as lines that can be edited. Every line knows the exact glyphs that paint it, so
 * they can be taken off the page when the line changes.
 *
 * Coordinates are PDF points on the displayed page, origin at the top left. For text that isn't level
 * they run along and across the text: turn them by `angle` around the origin.
 */
import { docFont } from "../layout/doc-fonts";
import { familyFor } from "../office/fonts";
import { applyAnnotations, readPageContent, type OperatorList, type Picture, type RawGlyph, type Stroke } from "../layout/page-content";
import { findPieces, type Piece, type Unit } from "../layout/text-pieces";

/* eslint-disable @typescript-eslint/no-explicit-any -- pdf.js is loaded as an untyped global script. */

export interface EditStyle {
  /** The PDF's own font (its pdf.js id), or "" for the look-alike. */
  font: string;
  /** The look-alike, for letters the PDF's font doesn't have. */
  family: string;
  /** The look-alike has the same letter shapes: single letters can come from it. */
  twin: boolean;
  bold: boolean;
  italic: boolean;
  size: number;
  color: string;
  /** Extra space after every letter. */
  tracking: number;
  /** Raised (or lowered) by this much. */
  rise: number;
  underline: boolean;
  strike: boolean;
}

export interface EditRun {
  text: string;
  style: EditStyle;
}

export type Anchor = "left" | "center" | "right";

export interface EditLine {
  id: string;
  page: number;
  x: number;
  /** Baseline. */
  y: number;
  width: number;
  size: number;
  angle: number;
  /** Width of the letters compared to their height. */
  stretch: number;
  rtl: boolean;
  /** The side that stays in place when the text gets longer. */
  anchor: Anchor;
  runs: EditRun[];
  text: string;
  /** Left and right end of every character of `text`. */
  spots: Float32Array;
  /** What paints the line: glyphs (see `glyphKey`) and lines under or through the text. */
  glyphs: number[];
  marks: Stroke[];
  /** Address the line links to. */
  url?: string;
}

export interface EditorPage {
  number: number;
  width: number;
  height: number;
  lines: EditLine[];
  raw: RawGlyph[];
  pictures: Picture[];
  list: OperatorList;
  /** The page is a picture (a scan): its text can't be edited. */
  picture: boolean;
}

export const glyphKey = (op: number, index: number) => op * 65536 + index;

const FAMILY_OF_KIND = { roman: "IKSerif", swiss: "IKSans", modern: "IKMono" };

export const sameStyle = (a: EditStyle, b: EditStyle) =>
  a === b ||
  (a.font === b.font && a.family === b.family && a.bold === b.bold && a.italic === b.italic && a.size === b.size && a.color === b.color && Math.abs(a.tracking - b.tracking) < 0.05 && Math.abs(a.rise - b.rise) < 0.05 &&
    a.underline === b.underline && a.strike === b.strike);

export const textOf = (runs: EditRun[]) => runs.map((r) => r.text).join("");

/** Joins neighbours that look the same and drops empty runs. */
export function tidyRuns(runs: EditRun[]): EditRun[] {
  const out: EditRun[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const last = out[out.length - 1];
    if (last && sameStyle(last.style, run.style)) out[out.length - 1] = { ...last, text: last.text + run.text };
    else out.push(run);
  }
  return out;
}

/** Accents that stand on their own, with the character that joins the letter below. */
const ACCENTS: Record<string, string> = {
  "\u00a8": "\u0308", "\u00b4": "\u0301", "\u0060": "\u0300", "\u02c6": "\u0302", "\u005e": "\u0302", "\u02dc": "\u0303", "\u00af": "\u0304", "\u02c9": "\u0304", "\u02d8": "\u0306", "\u02d9": "\u0307",
  "\u02da": "\u030a", "\u02c7": "\u030c", "\u02dd": "\u030b", "\u00b8": "\u0327", "\u02db": "\u0328",
};

/** TeX draws an accent and its letter one over the other: they become one letter again. */
function joinAccents(units: Unit[]): Unit[] {
  const out: Unit[] = [];
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    const mark = ACCENTS[u.text];
    const middle = (u.x0 + u.x1) / 2;
    const over = (v: Unit | undefined) => v !== undefined && /^\p{L}$/u.test(v.text) && middle > v.x0 - 0.1 * v.style.size && middle < v.x1 + 0.1 * v.style.size && Math.min(u.x1, v.x1) - Math.max(u.x0, v.x0) > (v.x1 - v.x0) * 0.4;
    const next = units[i + 1];
    const last = out[out.length - 1];
    const join = (v: Unit): Unit | null => {
      const text = (v.text.replace("\u0131", "i").replace("\u0237", "j") + mark).normalize("NFC");
      return [...text].length === 1 ? { ...v, text, x0: Math.min(u.x0, v.x0), x1: Math.max(u.x1, v.x1) } : null;
    };
    const joined = mark ? (over(next) ? join(next) : over(last) ? join(last) : null) : null;
    if (!joined) out.push(u);
    else if (over(next)) {
      out.push(joined);
      i++;
    } else out[out.length - 1] = joined;
  }
  return out;
}

/** Text in columns keeps the side it is lined up on. */
function findAnchor(piece: Piece, others: Piece[], pageWidth: number): Anchor {
  if (piece.rtl) return "right";
  const near = others.filter((p) => p !== piece && Math.abs(p.y - piece.y) < piece.size * 4.5 && Math.abs(p.y - piece.y) > piece.size * 0.5);
  const close = (a: number, b: number) => Math.abs(a - b) < 0.8;
  const left = near.filter((p) => close(p.x0, piece.x0)).length;
  const right = near.filter((p) => close(p.x1, piece.x1)).length;
  // Numbers of the same length line up on both sides.
  const number = /^[\s\d.,:%()+\-\u2212$\u20ac\u00a3]*\d[\s\d.,:%()+\-\u2212$\u20ac\u00a3]*$/.test(piece.text);
  if (right > left || (right && right === left && number)) return "right";
  if (left) return "left";
  const middle = (piece.x0 + piece.x1) / 2;
  if (close(middle, pageWidth / 2) || near.some((p) => close((p.x0 + p.x1) / 2, middle))) return "center";
  return "left";
}

function readLines(page: number, width: number, pieces: Piece[], angle: number, raw: RawGlyph[], removed: Stroke[], shared: Set<number>, firstId: number): EditLine[] {
  const byKey = new Map<number, RawGlyph>();
  const own = raw.filter((g) => Math.abs(g.angle - angle) < 0.6 || Math.abs(Math.abs(g.angle - angle) - 360) < 0.6);
  for (const g of own) byKey.set(glyphKey(g.op, g.index), g);
  const taken = new Set<number>();

  const drafts = pieces.map((piece) => {
    const keys = new Set<number>();
    for (const u of piece.units) if (u.op !== undefined && u.index !== undefined) keys.add(glyphKey(u.op, u.index));
    for (const key of keys) taken.add(key);
    return { piece, keys };
  });
  // Glyphs without a letter, second copies (shadows, bold made by printing twice) and the spaces.
  for (const g of own) {
    const key = glyphKey(g.op, g.index);
    if (taken.has(key)) continue;
    const middle = (g.x0 + g.x1) / 2;
    const draft = drafts.find(({ piece }) => Math.abs(g.y - piece.y) < Math.min(g.size, piece.size) * 0.3 && middle > piece.x0 - 0.5 && middle < piece.x1 + 0.5);
    draft?.keys.add(key);
  }

  return drafts.flatMap(({ piece, keys }, i) => {
    const glyphs = [...keys].map((k) => byKey.get(k)!).filter(Boolean);
    if (!glyphs.length || !piece.text.trim()) return [];
    const marks = angle ? [] : removed.filter((s) => !shared.has(s.op) && s.start > piece.x0 - 3 && s.end < piece.x1 + 3 && s.at > piece.y - piece.size * 0.45 && s.at < piece.y + piece.size * 0.26);
    const marked = (u: Unit, under: boolean) => {
      const x = (u.x0 + u.x1) / 2;
      return marks.some((s) => x > s.start - 0.5 && x < s.end + 0.5 && s.at > piece.y - piece.size * 0.03 === under);
    };
    const runs: EditRun[] = [];
    const spots: number[] = [];
    for (const u of joinAccents(piece.units)) {
      for (let k = 0; k < u.text.length; k++) spots.push(u.x0, u.x1);
      const g = (u.op !== undefined && u.index !== undefined ? byKey.get(glyphKey(u.op, u.index)) : undefined) ?? glyphs.find((r) => r.op === u.op);
      const last = runs[runs.length - 1];
      if (!g && last && !u.text.trim()) {
        last.text += u.text;
        continue;
      }
      const info = u.style.font;
      const known = docFont(info);
      const named = familyFor(info.name);
      const style: EditStyle = {
        font: info.type3 || !g ? "" : g.font,
        family: known.look ?? (named === "IKSans" ? FAMILY_OF_KIND[known.kind] : named),
        twin: known.look !== null && /arial|helvet|liberation|times|calibri|carlito|cambria|caladea|courier/i.test(info.name),
        bold: info.bold, italic: info.italic,
        size: Math.round((g?.size ?? u.style.size) * 100) / 100,
        color: u.style.color, tracking: u.style.tracking,
        rise: u.y === undefined ? 0 : Math.round((piece.y - u.y) * 100) / 100,
        underline: Boolean(u.style.underline) && marked(u, true),
        strike: Boolean(u.style.strike) && marked(u, false),
      };
      if (last && sameStyle(last.style, style)) last.text += u.text;
      else runs.push({ text: u.text, style });
    }
    const links = new Map<string, number>();
    for (const u of piece.units) if (u.style.link) links.set(u.style.link, (links.get(u.style.link) ?? 0) + u.text.length);
    const [url, linked] = [...links].sort((a, b) => b[1] - a[1])[0] ?? [undefined, 0];
    const stretches = glyphs.map((g) => g.stretch).sort((a, b) => a - b);
    const stretch = stretches[Math.floor(stretches.length / 2)] || 1;
    return [{
      id: `${page}-${firstId + i}`, page, x: piece.x0, y: piece.y, width: piece.x1 - piece.x0, size: piece.size, angle, stretch: Math.abs(stretch - 1) < 0.005 ? 1 : stretch, rtl: piece.rtl,
      anchor: angle ? ("left" as const) : findAnchor(piece, pieces, width), runs, text: textOf(runs), spots: Float32Array.from(spots), glyphs: [...keys], marks, url: linked > piece.text.length / 2 ? url : undefined,
    }];
  });
}

/** Reads a page; `pdfjs` is the global of pdf.js. */
export async function readEditorPage(pdfjs: any, pdf: any, number: number): Promise<EditorPage> {
  const page = await pdf.getPage(number);
  // Form fields are left out: the editor puts real ones there.
  const list: OperatorList = await page.getOperatorList({ annotationMode: pdfjs.AnnotationMode.ENABLE_FORMS });
  const optional = await pdf.getOptionalContentConfig().catch(() => null);
  const viewport = page.getViewport({ scale: 1 });
  const { OPS } = pdfjs;
  const raw: RawGlyph[] = [];
  const content = readPageContent(list, viewport, OPS, (id) => (page.commonObjs.has(id) ? page.commonObjs.get(id) : null), optional ? (group: any) => optional.isVisible(group) : undefined, raw);
  applyAnnotations(content, await page.getAnnotations().catch(() => []), viewport);
  // Notes and form fields are not part of the page's own text.
  const first = list.fnArray.indexOf(OPS.beginAnnotation);
  const end = first < 0 ? Infinity : first;
  const pageRaw = raw.filter((g) => g.op < end);
  const vertical = new Set([...new Set(pageRaw.map((g) => g.font))].filter((id) => page.commonObjs.has(id) && page.commonObjs.get(id)?.vertical));
  const fixed = new Set(pageRaw.filter((g) => vertical.has(g.font)).map((g) => g.op));
  content.glyphs = content.glyphs.filter((g) => !g.hidden && g.op < end && !fixed.has(g.op));
  const before = [...content.strokes];
  const text = findPieces(content, false);
  const left = new Set(content.strokes);
  const removed = before.filter((s) => !left.has(s));
  // A mark can only go when nothing else is painted with it.
  const shared = new Set(content.strokes.map((s) => s.op));
  const lines = readLines(number, content.width, text.pieces, 0, pageRaw, removed, shared, 0);
  for (const { angle, pieces } of text.turned) {
    const exact = content.glyphs.find((g) => Math.round(g.angle) === angle)?.angle ?? angle;
    lines.push(...readLines(number, content.width, pieces, exact, pageRaw, [], shared, 10000 + lines.length));
  }
  const pictures = content.pictures.filter((p) => p.op < end);
  const area = content.width * content.height;
  const picture = lines.length < 3 && pictures.some((p) => p.width * p.height > area * 0.5);
  return { number, width: content.width, height: content.height, lines, raw: pageRaw, pictures, list, picture };
}
