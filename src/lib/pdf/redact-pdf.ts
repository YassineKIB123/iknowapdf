/**
 * Takes out everything under a set of boxes: letters, lines, picture pixels, links, comments and
 * form fields. Built on the page editor's save, which removes instead of only covering.
 */
import { PDFDict, PDFHexString, PDFName, PDFStream, PDFString } from "pdf-lib";
import type { PDFDocument } from "pdf-lib";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { EditItem } from "./editor/objects";
import { EMPTY_DOC, EditorSession } from "./editor/session";
import type { Box, RawGlyph } from "./layout/page-content";
import { openPdfForEditing } from "./pdf-utils";
import { runQpdf } from "./qpdf";

/** Points, from the top left of the page as it is shown. */
export interface Blackout extends Box {
  /** From 1. */
  page: number;
}

export interface BlackedOut {
  bytes: Uint8Array;
  /** Pages with something under a box that could only be covered. */
  covered: number[];
  signed: boolean;
}

export async function takeOutUnder(session: EditorSession, boxes: Blackout[], color: string, onProgress?: (done: number, total: number) => void): Promise<BlackedOut> {
  const objects = boxes.map((box, i): EditItem => ({ id: `cover${i}`, kind: "whiteout", color, thickness: 0, page: box.page, x: box.x, y: box.y, width: box.width, height: box.height }));
  const { bytes, covered, signed } = await session.save({ ...EMPTY_DOC, objects }, onProgress);
  return { bytes, covered, signed };
}

// ------------------------------------------------------------------ the text of a page

/** Text with the place of every character: x0, x1, baseline, size and angle for each. */
interface Track {
  text: string;
  spots: Float32Array;
}

export interface PageText {
  /** The same page read in two ways: line by line, and in the order it is stored, hidden text included. */
  tracks: Track[];
  /** Form fields, comments and links, which are covered as a whole. */
  extras: { text: string; box: Box }[];
}

const PER_CHARACTER = 5;

class TrackBuilder {
  private text = "";
  private readonly spots: number[] = [];

  /** `spot`: x0, x1, baseline, size, angle. */
  add(text: string, spot: number[]) {
    for (let i = 0; i < text.length; i++) this.spots.push(...spot);
    this.text += text;
  }

  get length() {
    return this.text.length;
  }

  build = (): Track => ({ text: this.text, spots: Float32Array.from(this.spots) });
}

function storedTrack(raw: RawGlyph[]): Track {
  const track = new TrackBuilder();
  let last: RawGlyph | null = null;
  for (const g of raw) {
    if (!g.text) continue;
    if (last) {
      const newLine = g.angle !== last.angle || Math.abs(g.y - last.y) > last.size * 0.5;
      if (newLine) track.add("\n", [last.x1, last.x1, last.y, last.size, last.angle]);
      else if (g.x0 - last.x1 > last.size * 0.18 || g.x0 < last.x0 - last.size) track.add(" ", [last.x1, last.x1, last.y, last.size, last.angle]);
    }
    const step = (g.x1 - g.x0) / g.text.length;
    [...g.text].forEach((c, i) => track.add(c, [g.x0 + step * i, g.x0 + step * (i + 1), g.y, g.size, g.angle]));
    last = g;
  }
  return track.build();
}

export async function readPageText(session: EditorSession, pdf: PDFDocumentProxy, number: number): Promise<PageText> {
  const page = await session.page(number);
  const shown = new TrackBuilder();
  for (const line of page.lines) {
    // Turned text is in the other track.
    if (line.angle || line.spots.length < line.text.length * 2) continue;
    if (shown.length) shown.add("\n", [line.x, line.x, line.y, line.size, 0]);
    for (let i = 0; i < line.text.length; i++) shown.add(line.text[i], [line.spots[i * 2], line.spots[i * 2 + 1], line.y, line.size, 0]);
  }
  const extras: PageText["extras"] = [];
  for (const field of await session.fieldsOn(number).catch(() => [])) {
    if (typeof field.initial === "string" && field.initial) extras.push({ text: field.initial, box: { x: field.x, y: field.y, width: field.width, height: field.height } });
  }
  const source = await pdf.getPage(number);
  const viewport = source.getViewport({ scale: 1 });
  for (const annotation of await source.getAnnotations().catch(() => [])) {
    const text = [annotation.contentsObj?.str, annotation.titleObj?.str, annotation.unsafeUrl ?? annotation.url].filter(Boolean).join("\n");
    if (!text || annotation.subtype === "Widget" || annotation.subtype === "Popup" || !annotation.rect) continue;
    const [x1, y1] = viewport.convertToViewportPoint(annotation.rect[0], annotation.rect[1]) as number[];
    const [x2, y2] = viewport.convertToViewportPoint(annotation.rect[2], annotation.rect[3]) as number[];
    extras.push({ text: safeDecode(text), box: { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) } });
  }
  return { tracks: [shown.build(), storedTrack(page.raw)], extras };
}

const safeDecode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** The place of a character, a little higher and lower than the letter itself. */
function characterBox(spots: Float32Array, i: number): Box {
  const [x0, x1, y, size, angle] = spots.subarray(i * PER_CHARACTER, (i + 1) * PER_CHARACTER);
  const [left, right] = [Math.min(x0, x1) - 0.5, Math.max(x0, x1) + 0.5];
  const [top, bottom] = [y - size * 0.92, y + size * 0.28];
  if (!angle) return { x: left, y: top, width: right - left, height: bottom - top };
  const cos = Math.cos((angle * Math.PI) / 180);
  const sin = Math.sin((angle * Math.PI) / 180);
  const points = [[left, top], [right, top], [left, bottom], [right, bottom]].map(([a, b]) => [a * cos - b * sin, a * sin + b * cos]);
  return boundsOf(points);
}

function boundsOf(points: number[][]): Box {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

const cornersOf = (b: Box) => [[b.x, b.y], [b.x + b.width, b.y + b.height]];

/** Boxes over the characters `from` to `to`: one per line. */
function boxesOver({ text, spots }: Track, from: number, to: number): Box[] {
  const boxes: Box[] = [];
  let line: { y: number; angle: number } | null = null;
  for (let i = from; i < to; i++) {
    if (text[i] === "\n") line = null;
    if (/\s/.test(text[i])) continue;
    const box = characterBox(spots, i);
    const y = spots[i * PER_CHARACTER + 2];
    const angle = spots[i * PER_CHARACTER + 4];
    const last = boxes[boxes.length - 1];
    // A box around slanted text would hide its surroundings: there every letter gets its own.
    if (line && last && Math.abs(line.y - y) < 0.5 && line.angle === angle && angle % 90 === 0) boxes[boxes.length - 1] = boundsOf([...cornersOf(last), ...cornersOf(box)]);
    else boxes.push(box);
    line = { y, angle };
  }
  return boxes;
}

const shared = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
/** True when `boxes` already hide (nearly) all of `box`. */
export const isUnder = (box: Box, boxes: Box[]) => boxes.some((b) => shared(box, b) >= box.width * box.height * 0.8);

export interface Search {
  pattern: RegExp;
  /** Sorts out what only looks like a match. */
  check?: (text: string) => boolean;
}

/** Every match on the page, as the boxes that cover it. */
export function findOnPage({ tracks, extras }: PageText, { pattern, check = () => true }: Search): Box[][] {
  const found: Box[][] = [];
  for (const track of tracks) {
    for (const match of track.text.matchAll(pattern)) {
      if (!match[0].trim() || !check(match[0])) continue;
      const boxes = boxesOver(track, match.index, match.index + match[0].length);
      const known = found.flat();
      if (boxes.length && !boxes.every((box) => isUnder(box, known))) found.push(boxes);
    }
  }
  for (const { text, box } of extras) {
    if ([...text.matchAll(pattern)].some((m) => m[0].trim() && check(m[0])) && !isUnder(box, found.flat())) found.push([box]);
  }
  return found;
}

/** The word at a place on the page. */
export function wordAt({ tracks }: PageText, x: number, y: number): Box[] {
  for (const track of tracks) {
    for (let i = 0; i < track.text.length; i++) {
      if (/\s/.test(track.text[i])) continue;
      const box = characterBox(track.spots, i);
      if (x < box.x || x > box.x + box.width || y < box.y || y > box.y + box.height) continue;
      let from = i;
      let to = i + 1;
      while (from > 0 && /\S/.test(track.text[from - 1])) from--;
      while (to < track.text.length && /\S/.test(track.text[to])) to++;
      return boxesOver(track, from, to);
    }
  }
  return [];
}

/** What is written under a box. */
function textUnder({ tracks }: PageText, box: Box): string[] {
  return tracks.map(({ text, spots }) => {
    let out = "";
    for (let i = 0; i < text.length; i++) {
      const own = /\s/.test(text[i]) ? null : characterBox(spots, i);
      if (!own) out += out && !out.endsWith(" ") ? " " : "";
      else if (shared(own, box) > own.width * own.height * 0.5) out += text[i];
    }
    return out.trim();
  });
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function searchFor(query: string, matchCase: boolean, wholeWords: boolean): Search | null {
  const words = query.trim().split(/\s+/).filter(Boolean).map(escaped);
  if (!words.length) return null;
  const inside = words.join("[\\s\\u00a0]+");
  return { pattern: new RegExp(wholeWords ? `(?<![\\p{L}\\p{N}])${inside}(?![\\p{L}\\p{N}])` : inside, matchCase ? "gu" : "giu") };
}

const digitsOf = (text: string) => text.replace(/\D/g, "");

/** The check digit of card numbers. */
function isCard(text: string): boolean {
  const digits = digitsOf(text);
  if (digits.length < 13 || digits.length > 19 || /^(\d)\1+$/.test(digits)) return false;
  const sum = [...digits].reverse().reduce((total, d, i) => total + (i % 2 ? (Number(d) * 2 > 9 ? Number(d) * 2 - 9 : Number(d) * 2) : Number(d)), 0);
  return sum % 10 === 0;
}

function isIban(text: string): boolean {
  const code = text.replace(/\s/g, "").toUpperCase();
  if (code.length < 15 || code.length > 34) return false;
  let rest = 0;
  for (const c of code.slice(4) + code.slice(0, 4)) for (const d of String(parseInt(c, 36))) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1;
}

const isPhone = (text: string) => {
  const count = digitsOf(text).length;
  return count >= 8 && count <= 15 && !/^(?:\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{3}-\d{2}-\d{4})$/.test(text.trim());
};

export const PERSONAL: ({ id: string; label: string } & Search)[] = [
  { id: "email", label: "E-mail addresses", pattern: /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu },
  { id: "phone", label: "Phone numbers", pattern: /(?<![\p{L}\p{N}.,+/-])(?<!\d{4}[ \u00a0])(?:\+\(?\d[\d ().\u00a0-]{6,18}\d|\(?0\d[\d ().\u00a0/-]{6,16}\d|\(?\d{3}\)?[ .\u00a0-]\d{3}[ .\u00a0-]\d{4})(?![\p{L}\p{N}])/gu, check: isPhone },
  { id: "card", label: "Card numbers", pattern: /(?<![\d.,-])\d(?:[ \u00a0-]?\d){12,18}(?![\d-])/gu, check: isCard },
  { id: "iban", label: "IBANs", pattern: /(?<![\p{L}\p{N}])[A-Z]{2}\d{2}(?:[ \u00a0]?[A-Z0-9]{4}){2,7}(?:[ \u00a0]?[A-Z0-9]{1,3})?(?![\p{L}\p{N}])/gu, check: isIban },
  { id: "ssn", label: "US Social Security numbers", pattern: /(?<![\d-])\d{3}-\d{2}-\d{4}(?![\d-])/gu },
];

// ------------------------------------------------------------------ saving

export interface RedactOptions {
  color: string;
  /** Also removes the document's properties and attachments. */
  clean: boolean;
}

/** Takes removed words out of the places a page doesn't show: bookmarks, comments and the text for screen readers. */
function cleanHidden(doc: PDFDocument, removed: string[], everything: boolean) {
  const { context, catalog } = doc;
  const name = (key: string) => PDFName.of(key);
  // A second copy of the form and of all its values. Readers use the normal fields without it.
  catalog.lookupMaybe(name("AcroForm"), PDFDict)?.delete(name("XFA"));
  if (everything) {
    delete context.trailerInfo.Info;
    for (const dict of [catalog, ...doc.getPages().map((page) => page.node)]) for (const key of ["Metadata", "PieceInfo", "AF"]) dict.delete(name(key));
    catalog.lookupMaybe(name("Names"), PDFDict)?.delete(name("EmbeddedFiles"));
  }
  const pattern = removed.length ? new RegExp(removed.map((text) => escaped(text).replace(/\s+/g, "\\s+")).join("|"), "giu") : null;
  for (const [, object] of context.enumerateIndirectObjects()) {
    if (everything && object instanceof PDFStream) {
      object.dict.delete(name("Metadata"));
      object.dict.delete(name("PieceInfo"));
    }
    if (!pattern || !(object instanceof PDFDict)) continue;
    const isBookmark = object.has(name("Title")) && object.has(name("Parent"));
    for (const key of isBookmark ? ["Title"] : ["Alt", "E", "T", "TU", "Contents", "ActualText"]) {
      const value = object.lookup(name(key));
      if (!(value instanceof PDFString || value instanceof PDFHexString)) continue;
      // Renaming a form field would cut it off from its value.
      if (key === "T" && object.has(name("FT"))) continue;
      const text = value.decodeText();
      const next = text.replace(pattern, "█████");
      if (next !== text) object.set(name(key), PDFHexString.fromText(next));
    }
  }
}

/** Pages where text is still found under a box. */
async function pagesWithText(bytes: Uint8Array, name: string, boxes: Blackout[]): Promise<number[]> {
  const session = await EditorSession.open(new File([bytes as BlobPart], name, { type: "application/pdf" }));
  const left: number[] = [];
  try {
    for (const number of new Set(boxes.map((b) => b.page))) {
      const own = boxes.filter((b) => b.page === number);
      const { text, spots } = storedTrack((await session.page(number)).raw);
      for (let i = 0; i < text.length; i++) {
        const box = /\s/.test(text[i]) ? null : characterBox(spots, i);
        if (!box || !own.some((b) => shared(box, b) > box.width * box.height * 0.75)) continue;
        left.push(number);
        break;
      }
    }
  } finally {
    session.close();
  }
  return left;
}

export async function redactPdf(session: EditorSession, boxes: Blackout[], texts: ReadonlyMap<number, PageText>, options: RedactOptions, onProgress: (share: number) => void): Promise<BlackedOut> {
  const result = await takeOutUnder(session, boxes, options.color, (done, total) => onProgress((done / total) * 0.8));
  const words = new Set<string>();
  for (const box of boxes) for (const text of texts.has(box.page) ? textUnder(texts.get(box.page)!, box) : []) if (text.length >= 3) words.add(text);
  const { doc } = await openPdfForEditing(result.bytes, session.file.name);
  // Longer ones first, so that a part never leaves the rest behind.
  cleanHidden(doc, [...words].sort((a, b) => b.length - a.length).slice(0, 2000), options.clean);
  // qpdf leaves out everything nothing refers to any more.
  const { output: bytes } = await runQpdf(["/in.pdf", "/out.pdf"], await doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false }));
  if (!bytes?.length) throw new Error("The hidden information couldn't be removed from this PDF.");
  onProgress(0.9);
  const left = await pagesWithText(bytes, session.file.name, boxes);
  return { ...result, bytes, covered: [...new Set([...result.covered, ...left])].sort((a, b) => a - b) };
}

/** Whether a page has only a picture: then there is no text to search. */
export const hasText = ({ tracks }: PageText) => tracks.some((t) => t.text.trim().length > 0);

