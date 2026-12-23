import { decodePDFRawStream, PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream } from "pdf-lib";
import type { PDFDocument, PDFPage } from "pdf-lib";

/** A string operand keeps its raw bytes: the font decides what they mean. */
export interface PdfStringToken {
  bytes: Uint8Array;
}
export interface PdfNameToken {
  name: string;
}
export type PdfOperand = number | boolean | null | PdfStringToken | PdfNameToken | PdfOperand[] | { dict: Map<string, PdfOperand> };

export interface ContentOp {
  op: string;
  args: PdfOperand[];
  /** Byte range of the operator including its operands. */
  start: number;
  end: number;
}

export type Matrix = [number, number, number, number, number, number];
export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** Returns the matrix that applies `m` first and `n` second (PDF row-vector order: m x n). */
export function multiply(m: readonly number[], n: readonly number[]): Matrix {
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}

export function applyMatrix(m: readonly number[], x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

export function invert(m: readonly number[]): Matrix | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  return [
    m[3] / det,
    -m[1] / det,
    -m[2] / det,
    m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det,
    (m[1] * m[4] - m[0] * m[5]) / det,
  ];
}

export const isName = (v: PdfOperand | undefined): v is PdfNameToken => typeof v === "object" && v !== null && "name" in v;
export const isString = (v: PdfOperand | undefined): v is PdfStringToken => typeof v === "object" && v !== null && "bytes" in v;

const SPACE = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) SPACE[c] = 1;
const DELIM = new Uint8Array(256);
for (const c of "()<>[]{}/%") DELIM[c.charCodeAt(0)] = 1;

const hexValue = (c: number) =>
  c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1;

/** Splits a decoded content stream into operators. Damaged input ends the list instead of throwing. */
export function parseContentStream(data: Uint8Array): ContentOp[] {
  const ops: ContentOp[] = [];
  const n = data.length;
  let i = 0;
  let args: PdfOperand[] = [];
  let start = -1;

  const skipSpace = () => {
    while (i < n) {
      if (SPACE[data[i]]) i++;
      else if (data[i] === 37) while (i < n && data[i] !== 10 && data[i] !== 13) i++;
      else break;
    }
  };

  const readLiteralString = (): PdfStringToken => {
    const out: number[] = [];
    let depth = 1;
    i++;
    while (i < n) {
      let c = data[i++];
      if (c === 92) {
        c = data[i++];
        if (c === 110) out.push(10);
        else if (c === 114) out.push(13);
        else if (c === 116) out.push(9);
        else if (c === 98) out.push(8);
        else if (c === 102) out.push(12);
        else if (c === 13) {
          if (data[i] === 10) i++;
        } else if (c === 10) {
          // line continuation
        } else if (c >= 48 && c <= 55) {
          let v = c - 48;
          for (let k = 0; k < 2 && data[i] >= 48 && data[i] <= 55; k++) v = v * 8 + data[i++] - 48;
          out.push(v & 255);
        } else if (c !== undefined) out.push(c);
      } else if (c === 40) {
        depth++;
        out.push(c);
      } else if (c === 41) {
        if (--depth === 0) break;
        out.push(c);
      } else out.push(c);
    }
    return { bytes: Uint8Array.from(out) };
  };

  const readHexString = (): PdfStringToken => {
    const out: number[] = [];
    let high = -1;
    i++;
    while (i < n && data[i] !== 62) {
      const v = hexValue(data[i++]);
      if (v < 0) continue;
      if (high < 0) high = v;
      else {
        out.push(high * 16 + v);
        high = -1;
      }
    }
    i++;
    if (high >= 0) out.push(high * 16);
    return { bytes: Uint8Array.from(out) };
  };

  const readRegular = () => {
    const from = i;
    while (i < n && !SPACE[data[i]] && !DELIM[data[i]]) i++;
    let s = "";
    for (let k = from; k < i; k++) s += String.fromCharCode(data[k]);
    return s;
  };

  /** Returns an operand, or { op } for an operator keyword, or undefined at the end / on a stray closer. */
  const readToken = (): { value: PdfOperand } | { op: string } | { close: number } | undefined => {
    skipSpace();
    if (i >= n) return undefined;
    const c = data[i];
    if (c === 40) return { value: readLiteralString() };
    if (c === 47) {
      i++;
      const raw = readRegular();
      return { value: { name: raw.replace(/#([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))) } };
    }
    if (c === 60) {
      if (data[i + 1] !== 60) return { value: readHexString() };
      i += 2;
      const dict = new Map<string, PdfOperand>();
      for (;;) {
        const key = readToken();
        if (!key || "close" in key) break;
        if (!("value" in key) || !isName(key.value)) continue;
        const value = readToken();
        if (!value || "close" in value) break;
        if ("value" in value) dict.set(key.value.name, value.value);
      }
      return { value: { dict } };
    }
    if (c === 91) {
      i++;
      const list: PdfOperand[] = [];
      for (;;) {
        const item = readToken();
        if (!item || "close" in item) break;
        if ("value" in item) list.push(item.value);
      }
      return { value: list };
    }
    if (c === 62) {
      i += data[i + 1] === 62 ? 2 : 1;
      return { close: c };
    }
    if (c === 93 || c === 41 || c === 123 || c === 125) {
      i++;
      return { close: c };
    }
    const word = readRegular();
    if (!word) {
      i++;
      return { close: 0 };
    }
    const first = word.charCodeAt(0);
    if ((first >= 48 && first <= 57) || first === 43 || first === 45 || first === 46) {
      // "12-5" and "--3" occur in the wild; readers take the leading number.
      const num = Number(word);
      return { value: Number.isFinite(num) ? num : parseFloat(word.replace(/^-+/, "-")) || 0 };
    }
    if (word === "true") return { value: true };
    if (word === "false") return { value: false };
    if (word === "null") return { value: null };
    return { op: word };
  };

  while (i < n) {
    skipSpace();
    if (i >= n) break;
    if (start < 0) start = i;
    const token = readToken();
    if (!token) break;
    if ("value" in token) {
      args.push(token.value);
      continue;
    }
    if ("close" in token) continue;
    if (token.op === "ID") {
      // Inline image: skip one whitespace byte, then find EI surrounded by whitespace.
      i++;
      for (; i < n; i++) {
        if (data[i] === 69 && data[i + 1] === 73 && SPACE[data[i - 1]] && (i + 2 >= n || SPACE[data[i + 2]])) {
          // Image bytes can contain " EI ": what follows must look like text.
          let text = true;
          for (let k = i + 2; k < Math.min(n, i + 12); k++) if (data[k] > 126 || (data[k] < 32 && !SPACE[data[k]])) text = false;
          if (text) break;
        }
      }
      i = Math.min(n, i + 2);
      ops.push({ op: "INLINE_IMAGE", args, start, end: i });
    } else if (token.op !== "BI") {
      ops.push({ op: token.op, args, start, end: i });
    } else continue; // keep collecting the inline image's keys into `args`
    args = [];
    start = -1;
  }
  return ops;
}

/** Decoded bytes of a stream, or null when it uses a filter that isn't meant for content. */
export function decodeStream(stream: PDFStream | undefined): Uint8Array | null {
  if (!stream) return null;
  try {
    if (stream instanceof PDFRawStream) return decodePDFRawStream(stream).decode();
    // Streams created by pdf-lib in this session.
    const own = stream as unknown as { getUnencodedContents?: () => Uint8Array; getContents: () => Uint8Array };
    return own.getUnencodedContents ? own.getUnencodedContents() : own.getContents();
  } catch {
    return null;
  }
}

/** The page's content streams joined the way viewers read them (one stream, newline between parts). */
export function getPageContent(page: PDFPage): Uint8Array {
  const contents = page.node.Contents();
  const parts: Uint8Array[] = [];
  if (contents instanceof PDFArray) {
    for (let k = 0; k < contents.size(); k++) {
      const part = contents.lookup(k);
      const bytes = part instanceof PDFStream ? decodeStream(part) : null;
      if (bytes) parts.push(bytes);
    }
  } else if (contents instanceof PDFStream) {
    const bytes = decodeStream(contents);
    if (bytes) parts.push(bytes);
  }
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length + 1, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
    out[offset++] = 10;
  }
  return out;
}

export function numbersOf(array: PDFArray | undefined): number[] | null {
  if (!array) return null;
  const out: number[] = [];
  for (let k = 0; k < array.size(); k++) {
    const v = array.lookup(k);
    if (!(v instanceof PDFNumber)) return null;
    out.push(v.asNumber());
  }
  return out;
}

/** Largest printed size (in points) of every image XObject, keyed by object reference tag. */
export function measureImagePlacements(doc: PDFDocument): Map<string, { width: number; height: number }> {
  const sizes = new Map<string, { width: number; height: number }>();
  const parsed = new Map<PDFStream, ContentOp[]>();

  const walk = (ops: ContentOp[], resources: PDFDict | undefined, ctm: Matrix, depth: number) => {
    const xObjects = resources?.lookupMaybe(PDFName.of("XObject"), PDFDict);
    const stack: Matrix[] = [];
    let matrix = ctm;
    for (const { op, args } of ops) {
      if (op === "q") stack.push(matrix);
      else if (op === "Q") matrix = stack.pop() ?? matrix;
      else if (op === "cm" && args.length >= 6) matrix = multiply(args.slice(-6) as number[], matrix);
      else if (op === "Do" && isName(args[args.length - 1])) {
        const key = PDFName.of((args[args.length - 1] as PdfNameToken).name);
        const ref = xObjects?.get(key);
        const target = xObjects?.lookup(key);
        if (!(target instanceof PDFStream)) continue;
        const subtype = target.dict.lookup(PDFName.of("Subtype"));
        if (subtype === PDFName.of("Image") && ref instanceof PDFRef) {
          const width = Math.hypot(matrix[0], matrix[1]);
          const height = Math.hypot(matrix[2], matrix[3]);
          const known = sizes.get(ref.tag);
          sizes.set(ref.tag, { width: Math.max(width, known?.width ?? 0), height: Math.max(height, known?.height ?? 0) });
        } else if (subtype === PDFName.of("Form") && depth < 6) {
          let inner = parsed.get(target);
          if (!inner) {
            const bytes = decodeStream(target);
            inner = bytes ? parseContentStream(bytes) : [];
            parsed.set(target, inner);
          }
          const own = numbersOf(target.dict.lookupMaybe(PDFName.of("Matrix"), PDFArray));
          walk(inner, target.dict.lookupMaybe(PDFName.of("Resources"), PDFDict) ?? resources, own?.length === 6 ? multiply(own, matrix) : matrix, depth + 1);
        }
      }
    }
  };

  for (const page of doc.getPages()) {
    try {
      const unit = page.node.lookupMaybe(PDFName.of("UserUnit"), PDFNumber)?.asNumber() ?? 1;
      walk(parseContentStream(getPageContent(page)), page.node.Resources(), [unit, 0, 0, unit, 0, 0], 0);
    } catch {
      // One damaged page must not stop the others.
    }
  }
  return sizes;
}
