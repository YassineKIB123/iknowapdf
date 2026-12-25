/** Makes form fields, comments and stamps a fixed part of the page, or turns whole pages into pictures. */
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRef, PDFStream } from "pdf-lib";
import type { PDFObject, PDFPage } from "pdf-lib";
import { applyMatrix, IDENTITY, numbersOf, type Matrix } from "./content-stream";
import { embedCanvas } from "./editor/erase-pictures";
import { hasSignature, readFields, writeFields, type FormField } from "./editor/fields";
import { placeForms } from "./page-overlay";
import { loadPdfJs, openPdfForEditing, PDFJS_DOC_OPTIONS } from "./pdf-utils";

/* eslint-disable @typescript-eslint/no-explicit-any -- pdf.js is loaded as an untyped global script. */

export interface FlattenOptions {
  fields: boolean;
  /** Comments, highlights, stamps, drawings. */
  comments: boolean;
}

export interface Flattened {
  bytes: Uint8Array;
  fields: number;
  comments: number;
  /** Notes whose text only shows in their window, which a flat page doesn't have. */
  notes: number;
  signed: boolean;
}

const N = (name: string) => PDFName.of(name);
const HIDDEN = 2;
const NO_VIEW = 32;
/** Stay as they are: they do something when clicked, and look like nothing on their own. */
const STAYS = new Set(["Link", "Screen", "RichMedia", "Movie", "Sound", "3D", "FileAttachment", "PrinterMark", "TrapNet"]);

interface Annotation {
  entry: PDFObject;
  dict: PDFDict;
  kind: string;
  hidden: boolean;
}

function annotationsOf(doc: PDFDocument, page: PDFPage): Annotation[] {
  return (page.node.Annots()?.asArray() ?? []).flatMap((entry) => {
    const dict = entry instanceof PDFRef ? doc.context.lookup(entry) : entry;
    if (!(dict instanceof PDFDict)) return [];
    const flags = dict.lookup(N("F"));
    const bits = flags instanceof PDFNumber ? flags.asNumber() : 0;
    return [{ entry, dict, kind: dict.lookupMaybe(N("Subtype"), PDFName)?.decodeText() ?? "", hidden: (bits & (HIDDEN | NO_VIEW)) !== 0 }];
  });
}

/** The form that shows what an annotation looks like now. */
function lookOf(doc: PDFDocument, dict: PDFDict): { ref: PDFRef; stream: PDFStream } | null {
  const looks = dict.lookup(N("AP"));
  if (!(looks instanceof PDFDict)) return null;
  let entry = looks.get(N("N"));
  let look = looks.lookup(N("N"));
  if (look instanceof PDFDict) {
    const state = dict.lookup(N("AS"));
    if (!(state instanceof PDFName)) return null;
    entry = look.get(state);
    look = look.lookup(state);
  }
  if (!(look instanceof PDFStream)) return null;
  return { ref: entry instanceof PDFRef ? entry : doc.context.register(look), stream: look };
}

/** Places a look on its rectangle, the way the PDF standard says. */
function placeOn(rect: number[], stream: PDFStream): Matrix | null {
  const box = numbersOf(stream.dict.lookupMaybe(N("BBox"), PDFArray));
  if (box?.length !== 4) return null;
  const own = numbersOf(stream.dict.lookupMaybe(N("Matrix"), PDFArray));
  const matrix = (own?.length === 6 ? own : IDENTITY) as Matrix;
  const corners = [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]]].map(([x, y]) => applyMatrix(matrix, x, y));
  const [x0, x1] = [Math.min(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[0]))];
  const [y0, y1] = [Math.min(...corners.map((c) => c[1])), Math.max(...corners.map((c) => c[1]))];
  if (x1 - x0 < 1e-4 || y1 - y0 < 1e-4) return null;
  const [left, right] = [Math.min(rect[0], rect[2]), Math.max(rect[0], rect[2])];
  const [bottom, top] = [Math.min(rect[1], rect[3]), Math.max(rect[1], rect[3])];
  const [sx, sy] = [(right - left) / (x1 - x0), (top - bottom) / (y1 - y0)];
  return [sx, 0, 0, sy, left - x0 * sx, bottom - y0 * sy];
}

/** Fields may leave their fonts to the form. */
function lendResources(doc: PDFDocument, stream: PDFStream, shared: PDFDict | undefined) {
  if (!shared) return;
  const own = stream.dict.lookup(N("Resources"));
  if (!(own instanceof PDFDict)) {
    stream.dict.set(N("Resources"), shared);
    return;
  }
  const [fonts, more] = [own.lookup(N("Font")), shared.lookup(N("Font"))];
  if (!(more instanceof PDFDict)) return;
  const missing = more.entries().filter(([name]) => !(fonts instanceof PDFDict && fonts.has(name)));
  if (!missing.length) return;
  const all = (fonts instanceof PDFDict ? fonts.clone(doc.context) : doc.context.obj({})) as PDFDict;
  for (const [name, font] of missing) all.set(name, font);
  const copy = own.clone(doc.context) as PDFDict;
  copy.set(N("Font"), all);
  stream.dict.set(N("Resources"), copy);
}

/** Highlights, lines and shapes that leave their look to the reader. Drawn in the page's coordinates. */
function drawPlain(doc: PDFDocument, dict: PDFDict, kind: string, rect: number[]): PDFRef | null {
  const { context } = doc;
  const paint = (key: string, operators: [string, string, string]): string => {
    const values = numbersOf(dict.lookupMaybe(N(key), PDFArray)) ?? [];
    const operator = values.length === 1 ? operators[0] : values.length === 3 ? operators[1] : values.length === 4 ? operators[2] : "";
    return operator && `${values.join(" ")} ${operator}`;
  };
  const numbers = (key: string) => numbersOf(dict.lookupMaybe(N(key), PDFArray)) ?? [];
  const style = dict.lookupMaybe(N("BS"), PDFDict)?.lookup(N("W"));
  const width = style instanceof PDFNumber ? style.asNumber() : (numbers("Border")[2] ?? 1);
  const [x0, y0, x1, y1] = [Math.min(rect[0], rect[2]), Math.min(rect[1], rect[3]), Math.max(rect[0], rect[2]), Math.max(rect[1], rect[3])];
  const stroke = paint("C", ["G", "RG", "K"]) || "0 0 0 RG";
  const inside = paint("IC", ["g", "rg", "k"]);
  const end = width > 0 ? (inside ? "B" : "S") : inside ? "f" : "n";
  const out: string[] = [];
  const quads = numbers("QuadPoints");
  const each = (draw: (q: number[], low: number) => string) => {
    for (let i = 0; i + 8 <= quads.length; i += 8) {
      const q = quads.slice(i, i + 8);
      out.push(draw(q, Math.abs(q[1] - q[5])));
    }
  };
  if (kind === "Highlight") {
    out.push(paint("C", ["g", "rg", "k"]) || "1 1 0 rg");
    each((q) => `${q[0]} ${q[1]} m ${q[2]} ${q[3]} l ${q[6]} ${q[7]} l ${q[4]} ${q[5]} l h f`);
  } else if (kind === "Underline" || kind === "Squiggly" || kind === "StrikeOut") {
    out.push(stroke);
    each((q, height) => {
      const up = kind === "StrikeOut" ? 0.45 : 0.08;
      const at = (a: number, b: number) => q[a] + (q[b] - q[a]) * up;
      return `${Math.max(0.5, height / 16)} w ${at(4, 0)} ${at(5, 1)} m ${at(6, 2)} ${at(7, 3)} l S`;
    });
  } else if (kind === "Square") out.push(stroke, inside, `${width} w ${x0 + width / 2} ${y0 + width / 2} ${x1 - x0 - width} ${y1 - y0 - width} re ${end}`);
  else if (kind === "Circle") {
    const [cx, cy, rx, ry] = [(x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0 - width) / 2, (y1 - y0 - width) / 2];
    const [kx, ky] = [rx * 0.5523, ry * 0.5523];
    out.push(stroke, inside, `${width} w ${cx + rx} ${cy} m ${cx + rx} ${cy + ky} ${cx + kx} ${cy + ry} ${cx} ${cy + ry} c ${cx - kx} ${cy + ry} ${cx - rx} ${cy + ky} ${cx - rx} ${cy} c ${cx - rx} ${cy - ky} ${cx - kx} ${cy - ry} ${cx} ${cy - ry} c ${cx + kx} ${cy - ry} ${cx + rx} ${cy - ky} ${cx + rx} ${cy} c h ${end}`);
  } else if (kind === "Line" && numbers("L").length === 4) {
    const [a, b, c, d] = numbers("L");
    out.push(stroke, `${width} w ${a} ${b} m ${c} ${d} l S`);
  } else if (kind === "Ink" || kind === "PolyLine" || kind === "Polygon") {
    const list = kind === "Ink" ? dict.lookupMaybe(N("InkList"), PDFArray) : undefined;
    const paths = kind === "Ink" ? (list?.asArray().map((_, i) => numbersOf(list.lookupMaybe(i, PDFArray)) ?? []) ?? []) : [numbers("Vertices")];
    out.push(stroke, kind === "Polygon" ? inside : "", `${width} w 1 J 1 j`);
    for (const p of paths) {
      if (p.length < 4) continue;
      const points = Array.from({ length: Math.floor(p.length / 2) }, (_, i) => `${p[i * 2]} ${p[i * 2 + 1]} ${i ? "l" : "m"}`);
      out.push(`${points.join(" ")} ${kind === "Polygon" ? `h ${end}` : "S"}`);
    }
  } else return null;
  if (out.length < 2) return null;
  const opacity = dict.lookup(N("CA"));
  const state = { Type: "ExtGState", ca: opacity instanceof PDFNumber ? opacity.asNumber() : 1, CA: opacity instanceof PDFNumber ? opacity.asNumber() : 1, BM: kind === "Highlight" ? "Multiply" : "Normal" };
  // Room for thick lines, and for quads that reach out of the rectangle.
  const box = [x0 - 20 - width, y0 - 20 - width, x1 + 20 + width, y1 + 20 + width];
  return context.register(context.flateStream(`/G gs ${out.filter(Boolean).join("\n")}`, { Type: "XObject", Subtype: "Form", BBox: box, Resources: { ExtGState: { G: state } } }));
}

/** Text fields that have a value but no look: the reader is expected to draw them. */
async function drawEmptyFields(doc: PDFDocument, bytes: Uint8Array) {
  const form = doc.catalog.lookupMaybe(N("AcroForm"), PDFDict);
  if (!form) return;
  const all = form.lookup(N("NeedAppearances"))?.toString() === "true";
  const bare = new Set<string>();
  doc.getPages().forEach((page) => {
    for (const { entry, dict, kind } of annotationsOf(doc, page)) if (kind === "Widget" && entry instanceof PDFRef && (all || !lookOf(doc, dict))) bare.add(`${entry.objectNumber}R${entry.generationNumber || ""}`);
  });
  if (!bare.size) return;
  const pdfjs = await loadPdfJs();
  const pdf = await pdfjs.getDocument({ data: bytes.slice(), ...PDFJS_DOC_OPTIONS }).promise;
  try {
    const wanted = new Map<string, FormField>();
    for (let number = 1; number <= pdf.numPages; number++) {
      const page: any = await pdf.getPage(number);
      for (const field of await readFields(page, number)) if (bare.has(field.id) && (field.kind === "text" || field.kind === "choice") && field.initial) wanted.set(field.name, field);
      page.cleanup();
    }
    if (!wanted.size) return;
    const { loadFontkit } = await import("./office/fonts");
    doc.registerFontkit(await loadFontkit());
    await writeFields(doc, [...wanted.values()].map((field) => ({ field, value: field.initial })), [], () => Promise.reject(new Error("No new fields here.")));
  } finally {
    void pdf.destroy();
  }
}

/** What there is to flatten, to show before it is done. */
export function countFlattenable(doc: PDFDocument): { fields: number; comments: number } {
  const count = { fields: 0, comments: 0 };
  for (const page of doc.getPages()) {
    for (const { kind, hidden } of annotationsOf(doc, page)) {
      if (kind === "Widget") count.fields++;
      else if (!hidden && kind !== "Popup" && !STAYS.has(kind)) count.comments++;
    }
  }
  return count;
}

export async function flattenPdf(data: Uint8Array, fileName: string, options: FlattenOptions): Promise<Flattened> {
  const { doc, bytes } = await openPdfForEditing(data, fileName);
  const { context } = doc;
  const signed = hasSignature(doc);
  const form = doc.catalog.lookupMaybe(N("AcroForm"), PDFDict);
  if (options.fields) await drawEmptyFields(doc, bytes);
  const shared = form?.lookupMaybe(N("DR"), PDFDict);
  const result = { fields: 0, comments: 0, notes: 0 };

  for (const page of doc.getPages()) {
    const drawn: { form: PDFRef; matrix: Matrix }[] = [];
    const kept: PDFObject[] = [];
    const list = annotationsOf(doc, page);
    if (!list.length) continue;
    for (const { entry, dict, kind, hidden } of list) {
      const widget = kind === "Widget";
      const mine = widget ? options.fields : options.comments && !STAYS.has(kind);
      if (!mine) {
        // The window of a comment that is still there.
        kept.push(entry);
        continue;
      }
      if (kind === "Popup") continue;
      if (widget) result.fields++;
      if (hidden) continue;
      if (!widget) result.comments++;
      if (kind === "Text") result.notes++;
      const rect = numbersOf(dict.lookupMaybe(N("Rect"), PDFArray));
      if (rect?.length !== 4) continue;
      const look = lookOf(doc, dict);
      if (look) {
        const matrix = placeOn(rect, look.stream);
        if (!matrix) continue;
        look.stream.dict.set(N("Subtype"), N("Form"));
        look.stream.dict.set(N("Type"), N("XObject"));
        if (widget) lendResources(doc, look.stream, shared);
        drawn.push({ form: look.ref, matrix });
      } else if (!widget) {
        const plain = drawPlain(doc, dict, kind, rect);
        if (plain) drawn.push({ form: plain, matrix: IDENTITY });
      }
    }
    if (drawn.length) placeForms(doc, page, drawn);
    if (kept.length) page.node.set(N("Annots"), context.obj(kept));
    else page.node.delete(N("Annots"));
  }
  if (options.fields) {
    doc.catalog.delete(N("AcroForm"));
    doc.catalog.delete(N("Perms"));
  }
  const saved = await doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false });
  return { ...result, bytes: await withoutLeftovers(saved), signed };
}

/** pdf-lib also writes objects nothing uses any more: values of the old form among them. */
export async function withoutLeftovers(bytes: Uint8Array): Promise<Uint8Array> {
  const { runQpdf } = await import("./qpdf");
  const { output } = await runQpdf(["--object-streams=generate", "/in.pdf", "/out.pdf"], bytes);
  return output?.length ? output : bytes;
}

/** Every page as one picture, at its own size. */
export async function pagesToPictures(data: Uint8Array, dpi: number, onProgress: (done: number, total: number) => void, signal?: AbortSignal): Promise<Uint8Array> {
  const pdfjs = await loadPdfJs();
  const pdf = await pdfjs.getDocument({ data: data.slice(), ...PDFJS_DOC_OPTIONS }).promise;
  try {
    const doc = await PDFDocument.create({ updateMetadata: false });
    const { info } = (await pdf.getMetadata().catch(() => ({ info: {} }))) as { info: { Title?: string } };
    if (info.Title) doc.setTitle(info.Title);
    for (let number = 1; number <= pdf.numPages; number++) {
      signal?.throwIfAborted();
      onProgress(number - 1, pdf.numPages);
      const page: any = await pdf.getPage(number);
      const { width, height } = page.getViewport({ scale: 1 });
      // Phones can't hold more than about 16 megapixels in one canvas.
      const scale = Math.min(dpi / 72, Math.sqrt(16_000_000 / (width * height)));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Your browser couldn't create an image canvas.");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: context, viewport: page.getViewport({ scale }) }).promise;
      const picture = await embedCanvas(doc, canvas);
      canvas.width = canvas.height = 0;
      const sheet = doc.addPage([width, height]);
      placeForms(doc, sheet, [{ form: picture, matrix: [width, 0, 0, height, 0, 0] }]);
      page.cleanup();
    }
    return await doc.save({ useObjectStreams: true });
  } finally {
    void pdf.destroy();
  }
}
