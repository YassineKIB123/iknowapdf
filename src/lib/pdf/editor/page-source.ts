/**
 * The content stream of a page, matched with what pdf.js shows. This is what makes it possible to take
 * text, lines and pictures out of the file itself instead of covering them.
 */
import { PDFArray, PDFDict, PDFName, PDFStream } from "pdf-lib";
import type { PDFDocument, PDFObject, PDFPage } from "pdf-lib";
import { applyMatrix, decodeStream, getPageContent, isName, isString, multiply, numbersOf, parseContentStream } from "../content-stream";
import type { ContentOp, Matrix, PdfNameToken, PdfOperand } from "../content-stream";
import type { Box, OperatorList } from "../layout/page-content";

/* eslint-disable @typescript-eslint/no-explicit-any -- pdf.js is loaded as an untyped global script. */

/** The page's own stream, or one use of a form (forms can be used many times). */
export interface SourceStream {
  bytes: Uint8Array;
  ops: ContentOp[];
  resources: PDFDict | undefined;
  /** The form, and the `Do` that draws it here. */
  form?: { stream: PDFStream; parent: SourceStream; index: number };
}

export interface TextUse {
  stream: SourceStream;
  index: number;
  /** Strings and numbers of the operator. */
  parts: (Uint8Array | number)[];
  font: PDFObject | undefined;
  /** Operators that set the color, when it is a plain one. */
  color?: string;
  /** Marked content around it that carries its own text. */
  spans: { stream: SourceStream; index: number }[];
}

export interface PathUse {
  stream: SourceStream;
  index: number;
  parts: { first: number; last: number; box: Box }[];
  clip: boolean;
}

export interface ImageUse {
  stream: SourceStream;
  index: number;
  /** Unit square to page. */
  matrix: Matrix;
  box: Box;
  image?: PDFStream;
}

export interface PageSource {
  page: SourceStream;
  texts: TextUse[];
  paths: PathUse[];
  images: ImageUse[];
}

const PAINT = new Set(["f", "F", "f*", "S", "s", "B", "B*", "b", "b*"]);

function boxOf(points: [number, number][], grow = 0): Box {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const x = Math.min(...xs) - grow;
  const y = Math.min(...ys) - grow;
  return { x, y, width: Math.max(...xs) + grow - x, height: Math.max(...ys) + grow - y };
}

/** `toPage` turns the PDF's coordinates into those of the displayed page. */
export function readPageSource(doc: PDFDocument, page: PDFPage, toPage: number[]): PageSource {
  const bytes = getPageContent(page);
  const root: SourceStream = { bytes, ops: parseContentStream(bytes), resources: page.node.Resources() };
  const source: PageSource = { page: root, texts: [], paths: [], images: [] };

  interface State {
    ctm: Matrix;
    font: PDFObject | undefined;
    hasFont: boolean;
    color: string;
    width: number;
  }

  const walk = (stream: SourceStream, start: State, outer: TextUse["spans"], depth: number) => {
    let s = { ...start };
    const stack: State[] = [];
    const spans: ({ stream: SourceStream; index: number } | null)[] = [];
    let parts: { first: number; last: number; points: [number, number][] }[] = [];
    let clip = false;
    const xObjects = stream.resources?.lookupMaybe(PDFName.of("XObject"), PDFDict);
    const fonts = stream.resources?.lookupMaybe(PDFName.of("Font"), PDFDict);
    const addText = (index: number, list: (Uint8Array | number)[]) => {
      if (s.hasFont) source.texts.push({ stream, index, parts: list, font: s.font, color: s.color, spans: [...outer, ...spans.filter((x) => x !== null)] });
    };

    stream.ops.forEach(({ op, args }, index) => {
      const n = args as number[];
      const point = (x: number, y: number) => applyMatrix(s.ctm, x, y);
      const last = parts[parts.length - 1];
      switch (op) {
        case "q": stack.push({ ...s }); break;
        case "Q": s = stack.pop() ?? s; break;
        case "cm": if (n.length >= 6) s.ctm = multiply(n.slice(-6), s.ctm); break;
        case "w": s.width = Number(n[0]) || 0; break;
        case "g": case "rg": case "k":
          if (n.every((v) => typeof v === "number")) s.color = `${n.join(" ")} ${op}`;
          break;
        case "cs": case "sc": case "scn": s.color = ""; break;
        case "gs": {
          const state = isName(args[0]) ? stream.resources?.lookupMaybe(PDFName.of("ExtGState"), PDFDict)?.lookup(PDFName.of(args[0].name)) : undefined;
          const font = state instanceof PDFDict ? state.lookupMaybe(PDFName.of("Font"), PDFArray) : undefined;
          if (font) {
            s.font = font.get(0);
            s.hasFont = true;
          }
          break;
        }
        case "Tf":
          if (isName(args[0])) {
            s.font = fonts?.get(PDFName.of(args[0].name));
            s.hasFont = true;
          }
          break;
        case "Tj": case "'": if (isString(args[args.length - 1])) addText(index, [(args[args.length - 1] as { bytes: Uint8Array }).bytes]); break;
        case '"': if (isString(args[2])) addText(index, [args[2].bytes]); break;
        case "TJ":
          if (Array.isArray(args[0])) addText(index, args[0].flatMap((v: PdfOperand): (Uint8Array | number)[] => (typeof v === "number" ? [v] : isString(v) ? [v.bytes] : [])));
          break;
        case "BMC": spans.push(null); break;
        case "BDC": {
          let props = args[1];
          let own = typeof props === "object" && props !== null && "dict" in props && props.dict.has("ActualText");
          if (isName(props)) {
            const named = stream.resources?.lookupMaybe(PDFName.of("Properties"), PDFDict)?.lookup(PDFName.of((props as PdfNameToken).name));
            own = named instanceof PDFDict && named.has(PDFName.of("ActualText"));
            props = null;
          }
          spans.push(own ? { stream, index } : null);
          break;
        }
        case "EMC": spans.pop(); break;
        case "re": {
          const [x, y, w, h] = n;
          parts.push({ first: index, last: index, points: [point(x, y), point(x + w, y), point(x, y + h), point(x + w, y + h)] });
          break;
        }
        case "m": parts.push({ first: index, last: index, points: [point(n[0], n[1])] }); break;
        case "l": case "c": case "v": case "y":
          if (last) {
            last.last = index;
            for (let k = 0; k + 1 < n.length; k += 2) last.points.push(point(n[k], n[k + 1]));
          }
          break;
        case "h": if (last) last.last = index; break;
        case "W": case "W*": clip = true; break;
        case "n": parts = []; clip = false; break;
        case "Do": {
          const name = args[args.length - 1];
          const target = isName(name) ? xObjects?.lookup(PDFName.of(name.name)) : undefined;
          if (!(target instanceof PDFStream)) break;
          const kind = target.dict.lookup(PDFName.of("Subtype"));
          if (kind === PDFName.of("Image")) {
            source.images.push({ stream, index, matrix: s.ctm, box: boxOf([point(0, 0), point(1, 0), point(0, 1), point(1, 1)]), image: target });
          } else if (kind === PDFName.of("Form") && depth < 12) {
            const inner = decodeStream(target);
            if (!inner) break;
            const matrix = numbersOf(target.dict.lookupMaybe(PDFName.of("Matrix"), PDFArray));
            const form: SourceStream = { bytes: inner, ops: parseContentStream(inner), resources: target.dict.lookupMaybe(PDFName.of("Resources"), PDFDict) ?? stream.resources, form: { stream: target, parent: stream, index } };
            walk(form, { ...s, ctm: matrix?.length === 6 ? multiply(matrix, s.ctm) : s.ctm }, [...outer, ...spans.filter((x) => x !== null)], depth + 1);
          }
          break;
        }
        case "INLINE_IMAGE": source.images.push({ stream, index, matrix: s.ctm, box: boxOf([point(0, 0), point(1, 0), point(0, 1), point(1, 1)]) }); break;
        default:
          if (PAINT.has(op)) {
            const scale = Math.sqrt(Math.abs(s.ctm[0] * s.ctm[3] - s.ctm[1] * s.ctm[2]));
            const grow = /[sSbB]/.test(op) ? (s.width * scale) / 2 : 0;
            if (parts.length) source.paths.push({ stream, index, clip, parts: parts.map((p) => ({ first: p.first, last: p.last, box: boxOf(p.points, grow) })) });
            parts = [];
            clip = false;
          }
      }
    });
  };
  walk(root, { ctm: toPage as Matrix, font: undefined, hasFont: false, color: "0 g", width: 1 }, [], 0);
  return source;
}

export interface TextMatch {
  use: TextUse;
  /** Bytes of every glyph, by its place in the arguments of pdf.js: part, start, end. */
  bytes: Map<number, [number, number, number]>;
}

/** Whether the operator shows exactly these glyphs, and which bytes stand for each of them. */
function matchGlyphs(use: TextUse, glyphs: any[]): TextMatch | null {
  const bytes: TextMatch["bytes"] = new Map();
  let part = 0;
  let at = 0;
  const strings = use.parts;
  for (let i = 0; i < glyphs.length; i++) {
    const glyph = glyphs[i];
    if (!glyph || typeof glyph !== "object") continue;
    while (part < strings.length && (typeof strings[part] === "number" || at >= (strings[part] as Uint8Array).length)) {
      part++;
      at = 0;
    }
    if (part >= strings.length) return null;
    const data = strings[part] as Uint8Array;
    const code: number = glyph.originalCharCode;
    let length = 0;
    // Two-byte codes are the rule in fonts with many letters, and can start with a zero.
    for (const n of [2, 1, 3, 4]) {
      if (at + n > data.length) continue;
      let value = 0;
      for (let k = 0; k < n; k++) value = value * 256 + data[at + k];
      if (value === code) {
        length = n;
        break;
      }
    }
    if (!length) return null;
    bytes.set(i, [part, at, at + length]);
    at += length;
  }
  while (part < strings.length && (typeof strings[part] === "number" || at >= (strings[part] as Uint8Array).length)) {
    part++;
    at = 0;
  }
  return part >= strings.length ? { use, bytes } : null;
}

/** Finds the operator of the file behind every text operator of pdf.js. */
export function matchTexts(source: PageSource, list: OperatorList, OPS: Record<string, number>): Map<number, TextMatch> {
  const shown: { op: number; glyphs: any[] }[] = [];
  const masks: boolean[] = [];
  let masked = 0;
  for (let i = 0; i < list.fnArray.length; i++) {
    const fn = list.fnArray[i];
    if (fn === OPS.beginAnnotation) break;
    if (fn === OPS.beginGroup) {
      const mask = Boolean(list.argsArray[i]?.[0]?.smask);
      masks.push(mask);
      if (mask) masked++;
    } else if (fn === OPS.endGroup) {
      if (masks.pop()) masked--;
    } else if (fn === OPS.showText && !masked) shown.push({ op: i, glyphs: list.argsArray[i][0] ?? [] });
  }
  const found = new Map<number, TextMatch>();
  let a = 0;
  let b = 0;
  while (a < shown.length && b < source.texts.length) {
    const match = matchGlyphs(source.texts[b], shown[a].glyphs);
    if (match) {
      found.set(shown[a].op, match);
      a++;
      b++;
      continue;
    }
    // One side has an operator the other skipped: find the nearest place where both agree again.
    let step: [number, number] | null = null;
    for (let distance = 1; distance <= 60 && !step; distance++) {
      for (let da = 0; da <= distance && !step; da++) {
        const db = distance - da;
        if (a + da >= shown.length || b + db >= source.texts.length) continue;
        if (shown[a + da].glyphs.some((g) => typeof g === "object") && matchGlyphs(source.texts[b + db], shown[a + da].glyphs)) step = [da, db];
      }
    }
    if (!step) break;
    a += step[0];
    b += step[1];
  }
  return found;
}
