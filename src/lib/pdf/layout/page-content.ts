/**
 * Reads what a PDF page draws, from pdf.js's operator list: every glyph with its exact place, font
 * and color, straight lines, filled boxes, pictures and drawings. The text API of pdf.js has no
 * colors, merges neighbours and hides what covers what, which is not enough to rebuild a document.
 *
 * Coordinates are PDF points on the displayed page, origin at the top left.
 */

import { hangingSign } from "./equations";

/* eslint-disable @typescript-eslint/no-explicit-any -- pdf.js is loaded as an untyped global script. */

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfFont {
  /** PostScript name without the subset prefix. */
  name: string;
  bold: boolean;
  italic: boolean;
  /** "serif", "sans-serif" or "monospace", from the font's own flags. */
  kind: string;
  /** Glyph drawings inside the PDF; there is no font to name in a document. */
  type3: boolean;
}

export interface Glyph {
  text: string;
  /** Start and end along the baseline, and the baseline's height on the page. */
  x0: number;
  x1: number;
  y: number;
  size: number;
  font: PdfFont;
  color: string;
  /** Reading direction in degrees, clockwise. 0 for normal text. */
  angle: number;
  /** Extra space the PDF adds after every letter. */
  tracking: number;
  /** Not painted: the text layer of a scan. */
  hidden: boolean;
  link?: string;
  /** Large math signs hang down from their baseline by this much; `top` is where they start. */
  hang?: number;
  top?: number;
  /** Position in the operator list, and in the glyphs of that operator. */
  op: number;
  index?: number;
}

/** A glyph exactly as the page paints it, also when it stands for no letter. For the editor. */
export interface RawGlyph {
  op: number;
  index: number;
  /** Id of the font in pdf.js. */
  font: string;
  code: number;
  text: string;
  x0: number;
  x1: number;
  y: number;
  size: number;
  angle: number;
  hidden: boolean;
  /** What the pen moves, in the thousandths that TJ uses. */
  move: number;
  /** Width of the letters compared to their height; 1 for normal text. */
  stretch: number;
  color: string;
}

export interface Stroke {
  axis: "h" | "v";
  /** y of a horizontal line, x of a vertical one. */
  at: number;
  start: number;
  end: number;
  width: number;
  color: string;
  dashed: boolean;
  op: number;
}

export interface Fill extends Box {
  color: string;
  op: number;
}

/** Curves, diagonals, gradients: anything that isn't a straight line or a plain box. */
export interface Drawing extends Box {
  op: number;
}

export interface Picture extends Box {
  op: number;
  /** Size in pixels when the PDF says so. */
  pixels?: [number, number];
}

export interface PageContent {
  width: number;
  height: number;
  glyphs: Glyph[];
  strokes: Stroke[];
  fills: Fill[];
  drawings: Drawing[];
  pictures: Picture[];
  /** Glyphs drawn as part of another one, by operator: accents that are drawn on their own. */
  also: Map<number, number[]>;
  /** Boxes of form fields. */
  fields: Box[];
  /** pdf.js operator list, to draw parts of the page later. */
  list: OperatorList;
}

export interface OperatorList {
  fnArray: number[];
  argsArray: any[];
  separateAnnots?: unknown;
}

type Matrix = number[];
const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const at = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

const hex = (rgb: ArrayLike<number>) =>
  "#" + [0, 1, 2].map((i) => Math.max(0, Math.min(255, Math.round(Number(rgb[i]) || 0))).toString(16).padStart(2, "0")).join("");

interface State {
  ctm: Matrix;
  clip: [number, number, number, number];
  fill: string | null;
  stroke: string | null;
  fillAlpha: number;
  strokeAlpha: number;
  lineWidth: number;
  dashed: boolean;
  font: PdfFont;
  fontId: string;
  size: number;
  unit: number;
  charSpacing: number;
  wordSpacing: number;
  hScale: number;
  leading: number;
  rise: number;
  mode: number;
}

const NO_FONT: PdfFont = { name: "", bold: false, italic: false, kind: "sans-serif", type3: false };

/** Letters pictured by the Symbol and Wingdings fonts, which PDFs store as private codes. */
const SYMBOL_CODES: Record<number, string> = {
  0x6c: "\u25cf", 0x6d: "\u274d", 0x6e: "\u25a0", 0x6f: "\u25a1", 0x71: "\u2751", 0x72: "\u2752", 0x75: "\u25c6", 0x76: "\u2756", 0x9f: "\u2022",
  0xa7: "\u25aa", 0xa8: "\u25fb", 0xb7: "\u2022", 0xd8: "\u27a2", 0xe0: "\u2192", 0xe8: "\u2794", 0xf0: "\u21e8", 0xfb: "\u2717", 0xfc: "\u2713", 0xfd: "\u2612", 0xfe: "\u2611",
};

/** Decodes a text string of the file: UTF-16, UTF-8 or single bytes. */
function pdfString(raw: string): string {
  const bytes = (from: number) => Uint8Array.from(raw.slice(from), (c) => c.charCodeAt(0));
  if (raw.startsWith("\xfe\xff")) return new TextDecoder("utf-16be").decode(bytes(2));
  if (raw.startsWith("\xef\xbb\xbf")) return new TextDecoder().decode(bytes(3));
  return raw;
}

function cleanGlyph(text: string): string {
  if (/^[\u0020-\u007e]*$/.test(text)) return text;
  let out = "";
  for (const ch of text.replace(/[\ufb00-\ufb06\ufb50-\ufdff\ufe70-\ufefc]/g, (c) => c.normalize("NFKC"))) {
    const code = ch.codePointAt(0)!;
    if (code === 0xa0 || code === 0x2002 || code === 0x2003 || code === 0x2009 || code === 0x3000) out += " ";
    else if (code < 0x20 || (code >= 0x7f && code < 0xa0) || code === 0xfffd || (code >= 0x200b && code <= 0x200f) || code === 0xfeff) continue;
    else if (code === 0xad) out += "-";
    else if (code >= 0xf020 && code <= 0xf0ff) out += SYMBOL_CODES[code - 0xf000] ?? "\u2022";
    else if (code >= 0xe000 && code <= 0xf8ff) continue;
    else out += ch;
  }
  return out;
}

export function fontInfo(font: any): PdfFont {
  const name = String(font?.name || "").replace(/^[A-Z]{6}\+/, "");
  return {
    name,
    bold: Boolean(font?.bold || font?.black) || /bold|black|heavy|semib|demi|[-_,]bd|-medi(ital)?$|(cm|ec|sf|lm)(ss)?bx/i.test(name),
    italic: Boolean(font?.italic) || /italic|oblique|slanted|(regu|medi|bold|demi|light|book|[-_,])ital\b|[-_,]it\b|cmti|cmmi|cmsl/i.test(name),
    kind: String(font?.fallbackName || "sans-serif"),
    type3: Boolean(font?.isType3Font),
  };
}

interface PathPart {
  /** Axis-parallel boxes and lines, and whether anything else is in the path. */
  boxes: [number, number, number, number][];
  lines: [number, number, number, number][];
  other: boolean;
  bounds: [number, number, number, number];
}

const emptyBounds = (): [number, number, number, number] => [Infinity, Infinity, -Infinity, -Infinity];
const grow = (b: [number, number, number, number], x: number, y: number) => {
  b[0] = Math.min(b[0], x);
  b[1] = Math.min(b[1], y);
  b[2] = Math.max(b[2], x);
  b[3] = Math.max(b[3], y);
};

/** `isVisible` tells whether a layer (optional content) is switched on. */
export function readPageContent(
  list: OperatorList,
  viewport: { transform: number[]; width: number; height: number },
  OPS: Record<string, number>,
  fontById: (id: string) => any,
  isVisible: (group: unknown) => boolean = () => true,
  raw?: RawGlyph[]
): PageContent {
  const page: PageContent = { width: viewport.width, height: viewport.height, glyphs: [], strokes: [], fills: [], drawings: [], pictures: [], also: new Map(), fields: [], list };
  const whole: [number, number, number, number] = [0, 0, viewport.width, viewport.height];
  const initial = (): State => ({
    ctm: viewport.transform, clip: whole, fill: "#000000", stroke: "#000000", fillAlpha: 1, strokeAlpha: 1, lineWidth: 1, dashed: false,
    font: NO_FONT, fontId: "", size: 0, unit: 0.001, charSpacing: 0, wordSpacing: 0, hScale: 1, leading: 0, rise: 0, mode: 0,
  });
  let s = initial();
  const stack: State[] = [];
  const save = () => stack.push({ ...s });
  const restore = () => {
    if (stack.length) s = stack.pop()!;
  };
  const fonts = new Map<string, { info: PdfFont; unit: number }>();
  const setFont = (id: string, size: number) => {
    let known = fonts.get(id);
    if (!known) {
      const font = fontById(id);
      known = { info: fontInfo(font), unit: font?.fontMatrix?.[0] || 0.001 };
      fonts.set(id, known);
    }
    s.font = known.info;
    s.fontId = id;
    s.unit = known.unit;
    s.size = size;
  };

  let text: Matrix = [1, 0, 0, 1, 0, 0];
  let x = 0;
  let y = 0;
  let lineX = 0;
  let lineY = 0;
  const marks: boolean[] = [];
  const groups: boolean[] = [];
  let hiddenLayers = 0;

  // Subpaths of the current path, in page coordinates.
  let subpaths: { points: [number, number][]; closed: boolean; curves: number }[] = [];
  let pendingClip = false;

  const clipped = (b: [number, number, number, number]): Box | null => {
    const left = Math.max(b[0], s.clip[0]);
    const top = Math.max(b[1], s.clip[1]);
    const right = Math.min(b[2], s.clip[2]);
    const bottom = Math.min(b[3], s.clip[3]);
    return right >= left && bottom >= top ? { x: left, y: top, width: right - left, height: bottom - top } : null;
  };

  const readPath = (): PathPart => {
    const part: PathPart = { boxes: [], lines: [], other: false, bounds: emptyBounds() };
    for (const sub of subpaths) {
      const own = emptyBounds();
      for (const [px, py] of sub.points) {
        grow(own, px, py);
        grow(part.bounds, px, py);
      }
      const pts = sub.points.filter((p, i) => i === 0 || Math.hypot(p[0] - sub.points[i - 1][0], p[1] - sub.points[i - 1][1]) > 0.01);
      if (pts.length > 1 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= 0.01) pts.pop();
      const w = own[2] - own[0];
      const h = own[3] - own[1];
      if (sub.curves) {
        // A box with rounded corners is still a box: every point sits near an edge, most of the outline is straight.
        const reach = Math.min(w, h) * 0.3;
        const nearCorner = pts.every(([px, py]) => (Math.min(px - own[0], own[2] - px) < 0.05 || Math.min(py - own[1], own[3] - py) < 0.05 || Math.min(px - own[0], own[2] - px) <= reach && Math.min(py - own[1], own[3] - py) <= reach));
        if (sub.curves === 4 && nearCorner && Math.min(w, h) > 14 && pts.length >= 7) part.boxes.push(own);
        else part.other = true;
        continue;
      }
      const straight = pts.every((p, i) => {
        const q = pts[(i + 1) % pts.length];
        return (i === pts.length - 1 && !sub.closed) || Math.abs(p[0] - q[0]) < 0.6 || Math.abs(p[1] - q[1]) < 0.6;
      });
      if (!straight) part.other = true;
      else if (pts.length === 4 && (sub.closed || pts.length === 4) && w > 0.01 && h > 0.01 && pts.every(([px, py]) => Math.min(px - own[0], own[2] - px) < 0.6 && Math.min(py - own[1], own[3] - py) < 0.6) && (sub.closed || sub.points.length > 4)) part.boxes.push(own);
      else if (pts.length <= 1) continue;
      else if (pts.length > 40) part.other = true;
      else {
        for (let i = 0; i < pts.length - (sub.closed ? 0 : 1); i++) {
          const q = pts[(i + 1) % pts.length];
          part.lines.push([pts[i][0], pts[i][1], q[0], q[1]]);
        }
        if (sub.closed) part.other ||= pts.length > 4;
      }
    }
    return part;
  };

  const addStroke = (x1: number, y1: number, x2: number, y2: number, width: number, color: string, op: number) => {
    const horizontal = Math.abs(y1 - y2) <= Math.abs(x1 - x2);
    const b = clipped([Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)]);
    if (!b) return;
    if (horizontal) page.strokes.push({ axis: "h", at: b.y + b.height / 2, start: b.x, end: b.x + b.width, width, color, dashed: s.dashed, op });
    else page.strokes.push({ axis: "v", at: b.x + b.width / 2, start: b.y, end: b.y + b.height, width, color, dashed: s.dashed, op });
  };

  const paintPath = (fill: boolean, stroke: boolean, op: number) => {
    if (hiddenLayers || !subpaths.length) return;
    const part = readPath();
    const scale = Math.sqrt(Math.abs(s.ctm[0] * s.ctm[3] - s.ctm[1] * s.ctm[2])) || 1;
    if (fill && s.fillAlpha > 0.02) {
      const plain = s.fill !== null && !part.other && part.boxes.length > 0;
      if (plain) {
        for (const box of part.boxes) {
          const b = clipped(box);
          if (!b || (b.width < 0.05 && b.height < 0.05)) continue;
          // Many programs draw their lines as very thin boxes.
          if (Math.min(b.width, b.height) <= 2.6 && Math.max(b.width, b.height) > Math.min(b.width, b.height) * 3) {
            const flat = b.height < b.width;
            const dashed = s.dashed;
            s.dashed = false;
            if (flat) addStroke(b.x, b.y + b.height / 2, b.x + b.width, b.y + b.height / 2, b.height, s.fill!, op);
            else addStroke(b.x + b.width / 2, b.y, b.x + b.width / 2, b.y + b.height, b.width, s.fill!, op);
            s.dashed = dashed;
          } else if (b.height < 6.5 && b.width > 90) page.strokes.push({ axis: "h", at: b.y + b.height / 2, start: b.x, end: b.x + b.width, width: b.height, color: blend(s.fill!, s.fillAlpha), dashed: false, op });
          else page.fills.push({ ...b, color: blend(s.fill!, s.fillAlpha), op });
        }
      } else {
        const b = clipped(part.bounds);
        if (b && (b.width > 0.3 || b.height > 0.3)) page.drawings.push({ ...b, op });
      }
    }
    if (stroke && s.strokeAlpha > 0.02) {
      const width = Math.max(0.1, s.lineWidth * scale);
      const color = s.stroke ?? "#000000";
      if (part.other || s.stroke === null) {
        const b = clipped(part.bounds);
        if (b) page.drawings.push({ ...b, op });
      } else {
        for (const [l, t, r, b] of part.boxes) {
          addStroke(l, t, r, t, width, color, op);
          addStroke(l, b, r, b, width, color, op);
          addStroke(l, t, l, b, width, color, op);
          addStroke(r, t, r, b, width, color, op);
        }
        for (const [x1, y1, x2, y2] of part.lines) {
          if (width > 6 && Math.max(Math.abs(x1 - x2), Math.abs(y1 - y2)) > 2) {
            // A very thick line is a colored bar.
            const flat = Math.abs(y1 - y2) <= Math.abs(x1 - x2);
            const b = clipped(flat ? [Math.min(x1, x2), y1 - width / 2, Math.max(x1, x2), y1 + width / 2] : [x1 - width / 2, Math.min(y1, y2), x1 + width / 2, Math.max(y1, y2)]);
            if (b) page.fills.push({ ...b, color, op });
          } else addStroke(x1, y1, x2, y2, width, color, op);
        }
      }
    }
  };

  const clipTo = (b: [number, number, number, number]) => {
    s.clip = [Math.max(s.clip[0], b[0]), Math.max(s.clip[1], b[1]), Math.min(s.clip[2], b[2]), Math.min(s.clip[3], b[3])];
  };
  const limitTo = (m: Matrix, b: number[]) => {
    const bounds = emptyBounds();
    for (const [px, py] of [[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]]) grow(bounds, ...at(m, px, py));
    clipTo(bounds);
  };

  const endPath = () => {
    if (pendingClip && subpaths.length) {
      const bounds = emptyBounds();
      for (const sub of subpaths) for (const [px, py] of sub.points) grow(bounds, px, py);
      clipTo(bounds);
    }
    pendingClip = false;
    subpaths = [];
  };

  const addPicture = (m: Matrix, op: number, pixels?: [number, number]) => {
    if (hiddenLayers || s.fillAlpha <= 0.02) return;
    const b = emptyBounds();
    for (const [px, py] of [[0, 0], [1, 0], [0, 1], [1, 1]]) grow(b, ...at(m, px, py));
    const box = clipped(b);
    if (box && box.width > 0.5 && box.height > 0.5) page.pictures.push({ ...box, op, pixels });
  };

  // Text the file gives for glyphs that don't stand for letters by themselves.
  let actual: { text: string; depth: number; first: number; x0: number; x1: number; model?: Glyph; ops: Set<number> } | null = null;
  const endActual = () => {
    const span = actual;
    actual = null;
    if (!span?.model || !span.text.trim() || page.glyphs.slice(span.first).some((g) => g.angle !== span.model!.angle || Math.abs(g.y - span.model!.y) > g.size)) return;
    page.glyphs.length = span.first;
    const letters = [...span.text];
    // A few letters stay together, longer text is spread over the room it takes.
    const parts = letters.length <= 4 && !/\s/.test(span.text) ? [span.text] : letters;
    const step = (span.x1 - span.x0) / parts.length;
    const rtl = /[\u0590-\u08ff]/.test(span.text);
    parts.forEach((part, i) => {
      const at = span.x0 + step * (rtl ? parts.length - 1 - i : i);
      page.glyphs.push({ ...span.model!, text: part, x0: at, x1: at + step });
    });
    page.also.set(span.model.op, [...(page.also.get(span.model.op) ?? []), ...span.ops]);
  };

  const showText = (glyphs: any[], op: number) => {
    const m = times(s.ctm, text);
    const size = s.size;
    // Reading direction and letter height on the page.
    const dx = m[0] * size * s.hScale;
    const dy = m[1] * size * s.hScale;
    const height = Math.hypot(m[2], m[3]) * Math.abs(size);
    let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (Math.abs(angle) < 1) angle = 0;
    const cos = Math.cos((angle * Math.PI) / 180);
    const sin = Math.sin((angle * Math.PI) / 180);
    const along = Math.hypot(m[0], m[1]);
    const hidden = s.mode === 3 || s.mode === 7;
    const color = (s.mode === 1 || s.mode === 5 ? s.stroke : s.fill) ?? "#000000";
    const outlined = s.mode === 2 && s.stroke === s.fill && s.lineWidth > 0;
    const font = outlined && !s.font.bold ? { ...s.font, bold: true } : s.font;
    for (const [index, glyph] of glyphs.entries()) {
      if (typeof glyph === "number") {
        x += ((-glyph * size) / 1000) * s.hScale;
        continue;
      }
      if (!glyph) continue;
      const space = s.charSpacing + (glyph.isSpace ? s.wordSpacing : 0);
      const advance = (glyph.width * size * s.unit + space) * s.hScale;
      const [px, py] = at(m, x, y + s.rise);
      if (!hiddenLayers && height > 0.5) {
        const sign = hangingSign(font.name, glyph.originalCharCode, String(glyph.unicode ?? ""));
        const value = cleanGlyph(sign ? sign[0] : String(glyph.unicode ?? ""));
        // Coordinates along and across the reading direction.
        const start = px * cos + py * sin;
        const base = -px * sin + py * cos;
        raw?.push({
          op, index, font: s.fontId, code: glyph.originalCharCode, text: value, x0: start, x1: start + Math.abs(advance) * along, y: base, size: height, angle,
          hidden: hidden || s.fillAlpha <= 0.02, move: glyph.width * s.unit * 1000 + (size ? (space * 1000) / size : 0), stretch: (along * Math.abs(s.hScale * size)) / height, color,
        });
        const inside = px >= s.clip[0] - height && px <= s.clip[2] + height && py >= s.clip[1] - 1 && py <= s.clip[3] + height;
        if ((value || actual) && inside && (hidden || s.fillAlpha > 0.02)) {
          const own: Glyph = {
            text: value, x0: start, x1: start + Math.abs(advance) * along, y: base, size: height, font, color: s.fillAlpha < 1 && !hidden ? blend(color, s.fillAlpha) : color, angle,
            tracking: s.charSpacing * s.hScale * along, hidden, op, index, hang: sign ? sign[1] * height : undefined,
          };
          if (value) page.glyphs.push(own);
          if (actual) {
            actual.model ??= own;
            actual.x0 = Math.min(actual.x0, own.x0);
            actual.x1 = Math.max(actual.x1, own.x1);
            actual.ops.add(op);
          }
        }
      }
      x += advance;
    }
  };

  for (let i = 0; i < list.fnArray.length; i++) {
    const args = list.argsArray[i] ?? [];
    switch (list.fnArray[i]) {
      case OPS.save: save(); break;
      case OPS.restore: restore(); break;
      case OPS.transform: s.ctm = times(s.ctm, args); break;
      case OPS.paintFormXObjectBegin: {
        save();
        if (args[0]) s.ctm = times(s.ctm, args[0]);
        if (args[1]) limitTo(s.ctm, args[1]);
        break;
      }
      case OPS.paintFormXObjectEnd: restore(); break;
      case OPS.beginGroup: {
        // The group's matrix comes again with its form; here it only places the box around it.
        save();
        const { matrix, bbox: b, smask } = args[0] ?? {};
        if (b) limitTo(matrix ? times(s.ctm, matrix) : s.ctm, b);
        // What a soft mask draws is a stencil, not something on the page.
        groups.push(Boolean(smask));
        if (smask) hiddenLayers++;
        break;
      }
      case OPS.endGroup:
        restore();
        if (groups.pop()) hiddenLayers--;
        break;
      case OPS.beginAnnotation: {
        save();
        s = { ...initial() };
        if (args[2]) s.ctm = times(s.ctm, args[2]);
        if (args[3]) s.ctm = times(s.ctm, args[3]);
        break;
      }
      case OPS.endAnnotation: restore(); break;
      case OPS.beginMarkedContent: marks.push(false); break;
      case OPS.beginMarkedContentProps: {
        const off = args[0] === "OC" && !isVisible(args[1]);
        marks.push(off);
        if (off) hiddenLayers++;
        const real: string = !actual && typeof args[2] === "string" ? cleanGlyph(pdfString(args[2])) : "";
        if (real) actual = { text: real, depth: marks.length, first: page.glyphs.length, x0: Infinity, x1: -Infinity, ops: new Set() };
        break;
      }
      case OPS.endMarkedContent:
        if (actual?.depth === marks.length) endActual();
        if (marks.pop()) hiddenLayers--;
        break;
      case OPS.setLineWidth: s.lineWidth = args[0]; break;
      case OPS.setDash: s.dashed = Boolean(args[0]?.length && args[0].some((n: number) => n > 0)); break;
      case OPS.setGState:
        for (const [key, value] of args[0] ?? []) {
          if (key === "ca") s.fillAlpha = value;
          else if (key === "CA") s.strokeAlpha = value;
          else if (key === "LW") s.lineWidth = value;
          else if (key === "Font") setFont(value[0], value[1]);
        }
        break;
      case OPS.setFillRGBColor: s.fill = hex(args); break;
      case OPS.setStrokeRGBColor: s.stroke = hex(args); break;
      case OPS.setFillColorN: s.fill = null; break;
      case OPS.setStrokeColorN: s.stroke = null; break;
      case OPS.setCharSpacing: s.charSpacing = args[0]; break;
      case OPS.setWordSpacing: s.wordSpacing = args[0]; break;
      case OPS.setHScale: s.hScale = args[0] / 100; break;
      case OPS.setLeading: s.leading = -args[0]; break;
      case OPS.setTextRise: s.rise = args[0]; break;
      case OPS.setTextRenderingMode: s.mode = args[0]; break;
      case OPS.setFont: setFont(args[0], args[1]); break;
      case OPS.beginText:
        text = [1, 0, 0, 1, 0, 0];
        x = y = lineX = lineY = 0;
        break;
      case OPS.setTextMatrix:
        text = args as Matrix;
        x = y = lineX = lineY = 0;
        break;
      case OPS.moveText:
        x = lineX += args[0];
        y = lineY += args[1];
        break;
      case OPS.setLeadingMoveText:
        s.leading = args[1];
        x = lineX += args[0];
        y = lineY += args[1];
        break;
      case OPS.nextLine:
        x = lineX;
        y = lineY += s.leading;
        break;
      case OPS.showText: showText(args[0] ?? [], i); break;
      case OPS.constructPath: {
        const [commands, coords] = args as [number[], number[]];
        let k = 0;
        for (const command of commands) {
          if (command === OPS.rectangle) {
            const [rx, ry, w, h] = [coords[k], coords[k + 1], coords[k + 2], coords[k + 3]];
            k += 4;
            subpaths.push({ points: [at(s.ctm, rx, ry), at(s.ctm, rx + w, ry), at(s.ctm, rx + w, ry + h), at(s.ctm, rx, ry + h)], closed: true, curves: 0 });
            continue;
          }
          const current = subpaths[subpaths.length - 1];
          if (command === OPS.closePath) {
            if (current) current.closed = true;
          } else if (command === OPS.moveTo) {
            subpaths.push({ points: [at(s.ctm, coords[k], coords[k + 1])], closed: false, curves: 0 });
            k += 2;
          } else {
            const count = command === OPS.curveTo ? 6 : command === OPS.curveTo2 || command === OPS.curveTo3 ? 4 : 2;
            const target = current ?? (subpaths.push({ points: [], closed: false, curves: 0 }), subpaths[subpaths.length - 1]);
            if (count > 2) target.curves++;
            target.points.push(at(s.ctm, coords[k + count - 2], coords[k + count - 1]));
            k += count;
          }
        }
        break;
      }
      case OPS.clip: case OPS.eoClip: pendingClip = true; break;
      case OPS.fill: case OPS.eoFill: paintPath(true, false, i); endPath(); break;
      case OPS.stroke: case OPS.closeStroke:
        if (list.fnArray[i] === OPS.closeStroke && subpaths.length) subpaths[subpaths.length - 1].closed = true;
        paintPath(false, true, i);
        endPath();
        break;
      case OPS.fillStroke: case OPS.eoFillStroke: case OPS.closeFillStroke: case OPS.closeEOFillStroke:
        if ((list.fnArray[i] === OPS.closeFillStroke || list.fnArray[i] === OPS.closeEOFillStroke) && subpaths.length) subpaths[subpaths.length - 1].closed = true;
        paintPath(true, true, i);
        endPath();
        break;
      case OPS.endPath: endPath(); break;
      case OPS.shadingFill: {
        const b = clipped(whole);
        if (b && !hiddenLayers) page.drawings.push({ ...b, op: i });
        break;
      }
      case OPS.paintImageXObject: addPicture(s.ctm, i, [args[1], args[2]]); break;
      case OPS.paintInlineImageXObject: addPicture(s.ctm, i, [args[0]?.width, args[0]?.height]); break;
      case OPS.paintImageMaskXObject: addPicture(s.ctm, i, [args[0]?.width, args[0]?.height]); break;
      case OPS.paintSolidColorImageMask: {
        const b = emptyBounds();
        for (const [px, py] of [[0, 0], [1, 1]]) grow(b, ...at(s.ctm, px, py));
        subpaths = [{ points: [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]], closed: true, curves: 0 }];
        paintPath(true, false, i);
        subpaths = [];
        break;
      }
      case OPS.paintImageXObjectRepeat: {
        const [, sx, sy, places] = args as [string, number, number, number[]];
        for (let k = 0; k < places.length; k += 2) addPicture(times(s.ctm, [sx, 0, 0, sy, places[k], places[k + 1]]), i);
        break;
      }
      case OPS.paintImageMaskXObjectRepeat: {
        const [, sx, kx = 0, ky = 0, sy, places] = args as [unknown, number, number, number, number, number[]];
        for (let k = 0; k < places.length; k += 2) addPicture(times(s.ctm, [sx, kx, ky, sy, places[k], places[k + 1]]), i);
        break;
      }
      case OPS.paintInlineImageXObjectGroup:
        for (const { transform } of args[1] ?? []) addPicture(times(s.ctm, transform), i);
        break;
      case OPS.paintImageMaskXObjectGroup:
        for (const image of args[0] ?? []) addPicture(times(s.ctm, image.transform), i);
        break;
    }
  }
  hideCovered(page);
  return page;
}

function blend(color: string, alpha: number): string {
  if (alpha >= 1) return color;
  return hex([1, 3, 5].map((i) => 255 + (parseInt(color.slice(i, i + 2), 16) - 255) * alpha));
}

/** Text under a box drawn later can't be seen (whited out, redacted): it doesn't belong in the result. */
function hideCovered(page: PageContent) {
  const covers = page.fills.filter((f) => f.width > 4 && f.height > 4);
  if (covers.length) {
    page.glyphs = page.glyphs.filter((g) => {
      if (g.angle !== 0 || g.hidden) return true;
      const cx = (g.x0 + g.x1) / 2;
      const cy = g.y - g.size * 0.35;
      return !covers.some((f) => f.op > g.op && cx > f.x && cx < f.x + f.width && cy > f.y && cy < f.y + f.height);
    });
  }
  // Scanners put the recognized text below the picture of the page.
  const sheets = page.pictures.filter((p) => p.width * p.height > page.width * page.height * 0.2);
  for (const g of page.glyphs) {
    if (g.angle === 0 && !g.hidden && sheets.some((p) => p.op > g.op && g.x0 >= p.x - 1 && g.x1 <= p.x + p.width + 1 && g.y >= p.y && g.y <= p.y + p.height + 1)) g.hidden = true;
  }
}

/** Takes over form fields, and marks the text that links cover. */
export function applyAnnotations(page: PageContent, annotations: any[], viewport: { convertToViewportRectangle: (rect: number[]) => number[] }) {
  const box = (rect: number[]) => {
    const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(rect);
    return { left: Math.min(x1, x2), right: Math.max(x1, x2), top: Math.min(y1, y2), bottom: Math.max(y1, y2) };
  };
  for (const a of annotations) {
    if (a.subtype !== "Widget" || !Array.isArray(a.rect)) continue;
    const { left, right, top, bottom } = box(a.rect);
    page.fields.push({ x: left, y: top, width: right - left, height: bottom - top });
  }
  const links = annotations
    .filter((a) => a.subtype === "Link" && typeof (a.url ?? a.unsafeUrl) === "string" && /^(https?:|mailto:|tel:)/i.test(a.url ?? a.unsafeUrl))
    .map((a) => ({ url: (a.url ?? a.unsafeUrl) as string, ...box(a.rect) }));
  if (!links.length) return;
  for (const g of page.glyphs) {
    if (g.angle !== 0) continue;
    const cx = (g.x0 + g.x1) / 2;
    const cy = g.y - g.size * 0.3;
    g.link = links.find((l) => cx > l.left && cx < l.right && cy > l.top && cy < l.bottom)?.url;
  }
}
