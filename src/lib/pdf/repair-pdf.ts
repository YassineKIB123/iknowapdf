/**
 * Rebuilds PDFs that don't open. qpdf writes a clean copy of what is in order. Everything else is put
 * together again from the objects found by looking through the whole file, and as a last resort pages
 * are saved as pictures of whatever can still be drawn.
 */
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFParser, PDFRawStream, PDFRef, PDFWriter } from "pdf-lib";
import type { PDFContext, PDFObject } from "pdf-lib";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { loadPdfJs, PDFJS_DOC_OPTIONS } from "./pdf-utils";
import { runQpdf } from "./qpdf";

export interface Repaired {
  bytes: Uint8Array;
  pageCount: number;
  /** What was wrong, in plain words. */
  problems: string[];
  /** Pages with nothing left on them. */
  empty: number[];
  /** Pages of which a part can't be read any more. */
  damaged: number[];
  /** Pages the file should have had, when some are gone. */
  expected?: number;
  /** The file is cut off, and nothing says how many pages it had. */
  maybeMore?: boolean;
  /** The pages could only be saved as pictures. */
  pictures: boolean;
}

/** The file holds something else, or nothing. */
export class NotRepairableError extends Error {
  constructor(message: string, readonly help?: { href: string; label: string }) {
    super(message);
    this.name = "NotRepairableError";
  }
}

const N = (name: string) => PDFName.of(name);
const LATIN = new TextDecoder("latin1");

function whatItIs(bytes: Uint8Array, text: string): NotRepairableError {
  const start = text.slice(0, 2048).trimStart();
  const office = { href: "/tools/convert", label: "Open the converter" };
  const picture = { href: "/tools/images-to-pdf", label: "Open Images to PDF" };
  const begins = (...codes: number[]) => codes.every((c, i) => bytes[i] === c);
  if (begins(0x50, 0x4b, 3, 4)) {
    const kind = text.includes("word/document") ? "Word document (.docx)" : text.includes("xl/workbook") ? "Excel workbook (.xlsx)" : text.includes("ppt/presentation") ? "PowerPoint file (.pptx)" : null;
    return kind
      ? new NotRepairableError(`This isn't a PDF. It is a ${kind} with the wrong file extension. Rename it, and it will open.`, office)
      : new NotRepairableError("This isn't a PDF. It is a ZIP archive with the wrong file extension. Rename it to .zip to open it.");
  }
  if (begins(0xd0, 0xcf, 0x11, 0xe0)) return new NotRepairableError("This isn't a PDF. It is an old Office file (.doc, .xls or .ppt) with the wrong file extension.");
  if (begins(0xff, 0xd8, 0xff) || begins(0x89, 0x50, 0x4e, 0x47) || start.startsWith("GIF8") || (start.startsWith("RIFF") && start.slice(8, 12) === "WEBP") || /^.{4}ftyp(heic|heix|mif1|avif)/.test(text.slice(0, 12)))
    return new NotRepairableError("This isn't a PDF. It is a picture with the wrong file extension.", picture);
  if (/^(<!doctype html|<html|<\?xml|<head|<script)/i.test(start)) return new NotRepairableError("This isn't a PDF. It is a web page, so the download link probably led to a sign-in or error page. Download the PDF again.");
  if (start.startsWith("{\\rtf")) return new NotRepairableError("This isn't a PDF. It is a rich text document (.rtf) with the wrong file extension.");
  if (start.startsWith("%!PS")) return new NotRepairableError("This isn't a PDF. It is a PostScript file (.ps).");
  if (bytes.every((b) => b === 0)) return new NotRepairableError("This file holds only zeros. Its content was lost, usually by a copy that was interrupted or a failing drive. Get a new copy if there is one.");
  return new NotRepairableError("There is no PDF content in this file, so there is nothing to repair. Get a new copy of it.");
}

interface Piece {
  number: number;
  generation: number;
  from: number;
  to: number;
  /** Where its data ends. */
  stop?: number;
  /** The file ends inside its data. */
  cut: boolean;
}

/** Finds every object by looking through the whole file, without trusting its index. */
function findObjects(text: string): Piece[] {
  const pieces: Piece[] = [];
  const head = /(\d{1,10})\s+(\d{1,5})\s+obj\b/g;
  for (let match = head.exec(text); match; match = head.exec(text)) {
    const from = match.index + match[0].length;
    const end = text.indexOf("endobj", from);
    const stream = /stream(?:\r\n|\n|\r)/g;
    stream.lastIndex = from;
    const data = stream.exec(text);
    let to = end < 0 ? text.length : end;
    let cut = end < 0;
    let stop: number | undefined;
    // Data can hold anything, so its end is looked for on its own.
    if (data && (end < 0 || data.index < end) && text.slice(data.index - 3, data.index) !== "end") {
      const tail = text.indexOf("endstream", stream.lastIndex);
      const after = tail < 0 ? -1 : text.indexOf("endobj", tail);
      cut = tail < 0;
      stop = cut ? undefined : tail;
      to = cut ? text.length : after >= 0 && after < tail + 40 ? after : tail + 9;
    } else if (end < 0) {
      // A piece of a dictionary says nothing on its own.
      const next = head.lastIndex;
      const other = /\d{1,10}\s+\d{1,5}\s+obj\b/g;
      other.lastIndex = next;
      const following = other.exec(text);
      if (!following) break;
      to = following.index;
      cut = false;
    }
    pieces.push({ number: Number(match[1]), generation: Number(match[2]), from, to, stop, cut });
    head.lastIndex = to;
  }
  return pieces;
}

async function readObjects(bytes: Uint8Array, pieces: Piece[]): Promise<PDFContext | null> {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [encoder.encode("%PDF-1.7\n")];
  for (const { number, generation, from, to, stop, cut } of pieces) {
    // pdf-lib drops a CR LF in front of "endstream", of which the CR can belong to the data. An extra line break prevents that.
    const body = stop === undefined ? [bytes.subarray(from, to)] : [bytes.subarray(from, stop), encoder.encode("\n"), bytes.subarray(stop, to)];
    parts.push(encoder.encode(`${number} ${generation} obj\n`), ...body, encoder.encode(cut ? "\nendstream\nendobj\n" : "\nendobj\n"));
  }
  const whole = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  const warn = console.warn;
  try {
    console.warn = () => {}; // It reports every object it can't read.
    return await PDFParser.forBytesWithOptions(whole, Infinity, false).parseDocument();
  } catch {
    return null;
  } finally {
    console.warn = warn;
  }
}

interface Salvage {
  bytes: Uint8Array;
  pageCount: number;
  /** Whether the list of pages itself was broken. */
  brokenList: boolean;
  /** Made of the pictures in the file: the pages are gone. */
  fromPictures: boolean;
  /** Streams whose data can't be unpacked, and the pages whose content that is. */
  damagedParts: number;
  damagedPages: number[];
}

/** Puts the pages that are still there into a new document. */
async function salvage(context: PDFContext): Promise<Salvage | null> {
  const isKind = (dict: PDFDict, kind: string) => dict.get(N("Type")) === N(kind);
  const objects = context.enumerateIndirectObjects();
  const dicts = objects.flatMap(([ref, object]) => (object instanceof PDFDict ? [{ ref, dict: object }] : []));
  const refs = new Map(dicts.map(({ ref, dict }) => [dict, ref]));
  const isPage = (dict: PDFDict) => isKind(dict, "Page") || (!dict.has(N("Type")) && dict.has(N("Contents")) && dict.has(N("Parent")) && !dict.has(N("Kids")));
  const all = dicts.map(({ dict }) => dict).filter(isPage);
  const fromPictures = !all.length;
  if (fromPictures) all.push(...picturePages(context));
  if (!all.length) return null;

  const { ref: catalogRef, dict: catalog } = dicts.filter(({ dict }) => isKind(dict, "Catalog")).at(-1) ?? {};
  const ordered: PDFDict[] = [];
  const seen = new Set<PDFObject>();
  let broken = !catalog || fromPictures;
  const walk = (entry: PDFObject | undefined) => {
    const node = entry instanceof PDFRef ? context.lookup(entry) : entry;
    if (!(node instanceof PDFDict) || seen.has(node)) {
      broken = true;
      return;
    }
    seen.add(node);
    if (isPage(node)) {
      ordered.push(node);
      return;
    }
    const kids = node.lookup(N("Kids"));
    if (!(kids instanceof PDFArray)) {
      broken = true;
      return;
    }
    const before = ordered.length;
    for (const kid of kids.asArray()) walk(kid);
    const count = node.lookup(N("Count"));
    if (!(count instanceof PDFNumber) || count.asNumber() !== ordered.length - before) broken = true;
  };
  if (catalog && !fromPictures) walk(catalog.get(N("Pages")));
  if (broken) {
    // Parts of the list that are still there keep their order; the rest follows in the order it was written. Mostly that is the order of the pages too.
    for (const { dict } of dicts) if (isKind(dict, "Pages") && !seen.has(dict) && dict.lookup(N("Kids")) instanceof PDFArray) walk(dict);
    for (const page of all) if (!seen.has(page)) ordered.push(page);
    const written = [...(context as unknown as { indirectObjects: Map<PDFRef, PDFObject> }).indirectObjects.values()];
    const place = new Map(written.map((object, i) => [object, i]));
    const listed = ordered.filter((page) => seen.has(page)).map((page) => place.get(page) ?? 0);
    if (listed.every((at, i) => !i || at > listed[i - 1])) ordered.sort((a, b) => (place.get(a) ?? 0) - (place.get(b) ?? 0));
  }
  if (!ordered.length) return null;

  const inherited = (page: PDFDict, key: string): PDFObject | undefined => {
    const visited = new Set<PDFDict>();
    for (let node: PDFObject | undefined = page; node instanceof PDFDict && !visited.has(node); node = node.lookup(N("Parent"))) {
      visited.add(node);
      const value = node.get(N(key));
      if (value && (!(value instanceof PDFRef) || context.lookup(value))) return value;
    }
    return undefined;
  };
  const values = new Map(ordered.map((page) => [page, ["MediaBox", "CropBox", "Resources", "Rotate"].map((key) => [key, inherited(page, key)] as const)]));
  const usual = [...values.values()].map((v) => v[0][1]).find(Boolean) ?? context.obj([0, 0, 595, 842]);
  const listRef = context.nextRef();
  const kids = ordered.map((page) => {
    for (const [key, value] of values.get(page)!) if (value) page.set(N(key), value);
    if (!page.has(N("MediaBox"))) page.set(N("MediaBox"), usual);
    page.set(N("Type"), N("Page"));
    page.set(N("Parent"), listRef);
    redrawScan(context, page);
    return refs.get(page) ?? context.register(page);
  });
  context.assign(listRef, context.obj({ Type: "Pages", Kids: kids, Count: kids.length }));
  if (catalog && catalogRef) {
    catalog.set(N("Pages"), listRef);
    context.trailerInfo.Root = catalogRef;
  } else context.trailerInfo.Root = context.register(context.obj({ Type: "Catalog", Pages: listRef }));
  delete context.trailerInfo.Encrypt;
  if (context.trailerInfo.Info && !(context.lookup(context.trailerInfo.Info as PDFRef) instanceof PDFDict)) delete context.trailerInfo.Info;

  const bad = new Set<string>();
  for (const [ref, object] of objects) if (object instanceof PDFRawStream && !(await unpacks(object))) bad.add(ref.tag);
  const incomplete = (object: PDFObject | undefined, visited: Set<PDFObject>): boolean => {
    if (object instanceof PDFRef) return bad.has(object.tag) || !context.lookup(object) || incomplete(context.lookup(object), visited);
    if (!object || visited.has(object)) return false;
    visited.add(object);
    if (object instanceof PDFArray) return object.asArray().some((entry) => incomplete(entry, visited));
    const dict = object instanceof PDFRawStream ? object.dict : object instanceof PDFDict ? object : null;
    return !!dict && dict.entries().some(([key, value]) => key !== N("Parent") && key !== N("StructParent") && incomplete(value, visited));
  };
  const damagedPages = ordered.flatMap((page, i) => (["Contents", "Resources"].some((key) => incomplete(page.get(N(key)), new Set())) ? [i + 1] : []));
  const bytes = await PDFWriter.forContext(context, Infinity).serializeToBuffer();
  return { bytes, pageCount: ordered.length, brokenList: broken, fromPictures, damagedParts: bad.size, damagedPages };
}

/** Size of a picture that can be a scanned page, in pixels. */
function scanSize(object: PDFObject | undefined): [number, number] | null {
  if (!(object instanceof PDFRawStream) || object.dict.get(N("Subtype")) !== N("Image") || object.dict.has(N("ImageMask"))) return null;
  const [width, height] = ["Width", "Height"].map((key) => object.dict.lookup(N(key))).map((value) => (value instanceof PDFNumber ? value.asNumber() : 0));
  return width >= 500 && height >= 500 ? [width, height] : null;
}

/** A page that lost its drawing instructions, but still has the picture of a scan, gets that picture back. */
function redrawScan(context: PDFContext, page: PDFDict): void {
  const contents = page.get(N("Contents"));
  if (!(contents instanceof PDFRef) || context.lookup(contents)) return;
  const resources = page.lookup(N("Resources"));
  const pictures = resources instanceof PDFDict ? resources.lookup(N("XObject")) : undefined;
  const box = page.lookup(N("MediaBox"));
  if (!(pictures instanceof PDFDict) || !(box instanceof PDFArray)) return;
  const [found] = pictures.entries().flatMap(([key, value]) => {
    const size = scanSize(value instanceof PDFRef ? context.lookup(value) : value);
    return size ? [{ key, size }] : [];
  }).sort((a, b) => b.size[0] * b.size[1] - a.size[0] * a.size[1]);
  const [x0, y0, x1, y1] = box.asArray().map((_, i) => box.lookup(i)).map((value) => (value instanceof PDFNumber ? value.asNumber() : 0));
  if (!found || !(x1 > x0 && y1 > y0)) return;
  const scale = Math.min((x1 - x0) / found.size[0], (y1 - y0) / found.size[1]);
  let [w, h] = found.size.map((side) => side * scale);
  // A scan covers its page, give or take the rounding of the page size.
  if (w > (x1 - x0) * 0.97 && h > (y1 - y0) * 0.97) [w, h] = [x1 - x0, y1 - y0];
  const matrix = [w, 0, 0, h, x0 + (x1 - x0 - w) / 2, y0 + (y1 - y0 - h) / 2].map((n) => +n.toFixed(3)).join(" ");
  page.set(N("Contents"), context.register(context.flateStream(`q ${matrix} cm ${found.key.toString()} Do Q`)));
}

/** When the pages are gone, the pictures of a scan make new ones. */
function picturePages(context: PDFContext): PDFDict[] {
  const objects = context.enumerateIndirectObjects();
  const masks = new Set(objects.flatMap(([, object]) => (object instanceof PDFRawStream ? [object.dict.get(N("SMask")), object.dict.get(N("Mask"))] : [])));
  return objects.flatMap(([ref, object]) => {
    const size = scanSize(object);
    if (!size || masks.has(ref)) return [];
    const [w, h] = size.map((side) => Math.round((side * 842) / Math.max(...size)));
    const contents = context.register(context.flateStream(`q ${w} 0 0 ${h} 0 0 cm /P Do Q`));
    return [context.obj({ Type: "Page", MediaBox: [0, 0, w, h], Contents: contents, Resources: { XObject: { P: ref } } }) as PDFDict];
  });
}

/** Whether the packed data of a stream is whole. */
async function unpacks(stream: PDFRawStream): Promise<boolean> {
  const filter = stream.dict.lookup(N("Filter"));
  const first = filter instanceof PDFArray ? filter.lookup(0) : filter;
  if (first !== N("FlateDecode") || !stream.contents.length) return true;
  try {
    const reader = new Blob([stream.contents as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return true;
      size += value.length;
      if (size > 200_000_000) return true;
    }
  } catch (reason) {
    // A line break behind the data is no damage.
    return /trailing|junk|after|extra/i.test(String(reason));
  }
}

async function openWithPdfJs(bytes: Uint8Array): Promise<PDFDocumentProxy | null> {
  const pdfjs = await loadPdfJs();
  try {
    const pdf: PDFDocumentProxy = await pdfjs.getDocument({ data: bytes.slice(), ...PDFJS_DOC_OPTIONS }).promise;
    return pdf.numPages > 0 ? pdf : null;
  } catch {
    return null;
  }
}

/** Pages that open, and those with nothing on them. */
async function look(bytes: Uint8Array, onPage?: (done: number, total: number) => void): Promise<{ pageCount: number; empty: number[] } | null> {
  const pdf = await openWithPdfJs(bytes);
  if (!pdf) return null;
  const empty: number[] = [];
  try {
    for (let number = 1; number <= pdf.numPages; number++) {
      onPage?.(number - 1, pdf.numPages);
      try {
        const page = await pdf.getPage(number);
        if ((await page.getOperatorList()).fnArray.length < 2) empty.push(number);
        page.cleanup();
      } catch {
        empty.push(number);
      }
    }
    return { pageCount: pdf.numPages, empty };
  } finally {
    void pdf.loadingTask.destroy();
  }
}

/**
 * Old transfer programs turn every LF into CR LF, which breaks all packed data. When no single LF is
 * left on its own, turning them back gives the exact original.
 */
function undoTextMode(bytes: Uint8Array): Uint8Array | null {
  let pairs = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 10) continue;
    if (bytes[i - 1] !== 13) return null;
    pairs++;
  }
  if (pairs < 200) return null;
  const out = new Uint8Array(bytes.length - pairs);
  let at = 0;
  for (let i = 0; i < bytes.length; i++) if (bytes[i] !== 13 || bytes[i + 1] !== 10) out[at++] = bytes[i];
  return out;
}

const INDEX = "The index that says where everything is in the file was missing or wrong. It was rebuilt.";
const LIST = "The list of pages was broken. The pages were found one by one and put together again.";

export async function repairPdf(data: Uint8Array, onProgress: (text: string, share?: number) => void): Promise<Repaired> {
  if (!data.length) throw new NotRepairableError("This file is empty (0 bytes). The download or copy failed, so there is nothing in it to repair. Get a new copy.");
  let text = LATIN.decode(data);
  const header = text.indexOf("%PDF-");
  if (header < 0 && !/\d+\s+\d+\s+obj\b/.test(text)) throw whatItIs(data, text);

  const problems: string[] = [];
  if (header < 0) problems.push("The start of the file was missing.");
  else if (header > 0) problems.push("There was something else in front of the PDF. It was taken out.");
  const end = text.lastIndexOf("%%EOF");
  const cutOff = end < 0;
  if (cutOff) problems.push("The end of the file is missing, so it was probably not downloaded or copied completely.");
  else if (data.length - end > 1100) problems.push("There was something else behind the PDF. It was taken out.");
  const encrypted = /\/Encrypt\s+\d+\s+\d+\s+R|\/Encrypt\s*<</.test(text);

  onProgress("Reading the file…");
  let input = header > 0 ? data.subarray(header) : data;
  const rebuild = () => runQpdf(["--object-streams=generate", "/in.pdf", "/out.pdf"], input);
  let rebuilt = await rebuild();
  if (encrypted && /invalid password/i.test(rebuilt.log)) {
    throw new NotRepairableError("This PDF is locked with a password, so its pages can't be checked. Remove the password first, then repair the copy if it still doesn't open.", { href: "/tools/unlock-pdf", label: "Open Unlock PDF" });
  }
  if (!rebuilt.output?.length) {
    const original = undoTextMode(input);
    if (original) {
      problems.push("Every line break in the file had been changed, which breaks a PDF. Old file transfer and e-mail programs do this. They were changed back.");
      input = original;
      text = LATIN.decode(input);
      rebuilt = await rebuild();
    }
  }
  if (!rebuilt.output?.length || /xref/i.test(rebuilt.log)) {
    if (/xref|expected n n obj/i.test(rebuilt.log)) problems.push(INDEX);
    else if (/expected endstream/i.test(rebuilt.log)) problems.push("Parts of the file had the wrong length. This was corrected.");
  }

  const checking = (done: number, total: number) => onProgress(`Checking page ${done + 1} of ${total}…`, done / total);
  const first = rebuilt.output?.length ? await look(rebuilt.output, checking) : null;
  // How many pages the list of pages says there are.
  const counts = [...text.matchAll(/\/Type\s*\/Pages\b[^>]{0,20000}?\/Count\s+(\d{1,5})\b|\/Count\s+(\d{1,5})\b[^>]{0,20000}?\/Type\s*\/Pages\b/g)].map((m) => Number(m[1] ?? m[2]));
  const promised = Math.max(0, ...counts);
  if (first && promised <= first.pageCount && !first.empty.length) return { bytes: rebuilt.output!, ...first, problems, damaged: [], pictures: false };

  onProgress("Looking for lost pages…");
  let best: Omit<Repaired, "problems" | "pictures"> | null = first && { bytes: rebuilt.output!, ...first, damaged: [] };
  let trusted = false;
  if (!encrypted) {
    const context = await readObjects(input, findObjects(text));
    const saved = context && (await salvage(context).catch(() => null));
    if (saved && (!best || saved.pageCount > best.pageCount - best.empty.length)) {
      const tidy = await runQpdf(["--object-streams=generate", "/in.pdf", "/out.pdf"], saved.bytes);
      const bytes = tidy.output?.length ? tidy.output : saved.bytes;
      const seen = await look(bytes, checking);
      if (seen && (!best || seen.pageCount - seen.empty.length > best.pageCount - best.empty.length)) {
        best = { bytes, ...seen, damaged: saved.damagedPages.filter((n) => !seen.empty.includes(n)) };
        trusted = !saved.brokenList;
        if (saved.fromPictures) problems.push("The pages were gone, but the pictures of a scan were still there. Each of them was put on a page of its own.");
        else if (saved.brokenList) problems.push(LIST);
        else if (!problems.length) problems.push("Parts of the file could not be found through its index. They were put back in place.");
        if (saved.damagedParts) problems.push(`The data of ${saved.damagedParts === 1 ? "one part" : `${saved.damagedParts} parts`} of the file is damaged. Text, a font or a picture can be missing there.`);
      }
    }
  }
  if (best && best.pageCount > best.empty.length) {
    const missing = !trusted && promised > best.pageCount && promised < best.pageCount * 50;
    return { ...best, problems: [...new Set(problems)], expected: missing ? promised : undefined, maybeMore: cutOff && !trusted && !missing, pictures: false };
  }

  // pdf.js sometimes still draws what nothing else can put together.
  const seen = await look(input);
  if (seen && seen.pageCount > seen.empty.length) {
    const { pagesToPictures } = await import("./flatten-pdf");
    const bytes = await pagesToPictures(input, 200, checking);
    return { bytes, pageCount: seen.pageCount, problems: [...new Set(problems)], empty: seen.empty, damaged: [], pictures: true };
  }
  throw new NotRepairableError(
    cutOff
      ? "The part of this file that holds the pages is missing, so nothing could be recovered. The file was probably not downloaded or copied completely. Download it again or ask for a new copy."
      : "No page could be recovered from this file. Too much of it is damaged. Ask for a new copy, or look for an older version of it."
  );
}
