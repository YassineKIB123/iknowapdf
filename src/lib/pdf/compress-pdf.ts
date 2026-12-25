import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFObjectCopier, PDFRawStream, PDFRef, PDFStream } from "pdf-lib";
import type { PDFObject } from "pdf-lib";
import { measureImagePlacements } from "./content-stream";
import { ensureUnlockedPdf, loadPdfJs, openPdfForEditing, PDFJS_DOC_OPTIONS, readJpegOrientation } from "./pdf-utils";
import { runQpdf } from "./qpdf";
import { canvasBlob } from "@/lib/background";

/**
 * PDF compression that works on the pictures inside the file: every embedded image is resampled to
 * the resolution it is actually printed at and re-encoded, while text, links, bookmarks and form
 * fields stay exactly as they were. Pages are only turned into images when a size limit was asked
 * for and nothing else reaches it (`flattened` tells the caller, so the page can say so).
 */

export type CompressionLevel = "extreme" | "recommended" | "low";

export interface CompressOptions {
  level: CompressionLevel;
  /** Own numbers for the pictures, instead of the ones of the level. */
  images?: ImageSettings;
  /** Keep the file under this size, in KB. */
  targetKb?: number;
  gray?: boolean;
  onProgress?: (current: number, total: number) => void;
  signal?: AbortSignal;
}

export interface CompressResult {
  bytes: Uint8Array;
  /** Pages were replaced by images to get under the requested size: text is no longer selectable. */
  flattened: boolean;
}

export interface ImageSettings {
  dpi: number;
  /** 0 to 1. */
  quality: number;
}

const PRESETS: Record<"extreme" | "recommended", ImageSettings> = {
  recommended: { dpi: 150, quality: 0.62 },
  extreme: { dpi: 100, quality: 0.5 },
};

/** Tried from best to smallest when the user needs the file under a size limit. */
const TARGET_LADDER: ImageSettings[] = [
  { dpi: 200, quality: 0.8 },
  { dpi: 150, quality: 0.72 },
  { dpi: 125, quality: 0.62 },
  { dpi: 100, quality: 0.5 },
  { dpi: 80, quality: 0.42 },
  { dpi: 65, quality: 0.34 },
  { dpi: 50, quality: 0.28 },
];

const FLATTEN_LADDER: ImageSettings[] = [
  { dpi: 130, quality: 0.6 },
  { dpi: 105, quality: 0.5 },
  { dpi: 88, quality: 0.42 },
  { dpi: 72, quality: 0.35 },
  { dpi: 60, quality: 0.3 },
];

const MAX_CANVAS_PIXELS = 16_000_000;
const name = (key: string) => PDFName.of(key);

interface Candidate {
  ref: PDFRef;
  stream: PDFRawStream;
  width: number;
  height: number;
  /** Largest size it is shown at, in points; undefined when no page paints it directly. */
  shown?: { width: number; height: number };
  /** Soft mask of another image: stays a lossless 8-bit gray image. */
  isMask: boolean;
  bilevel: boolean;
}

export function filterNames(dict: PDFDict): string[] {
  const filter = dict.lookup(name("Filter"));
  if (filter instanceof PDFName) return [filter.decodeText()];
  if (filter instanceof PDFArray) return filter.asArray().map((f) => (f instanceof PDFName ? f.decodeText() : ""));
  return [];
}

const numberAt = (dict: PDFDict, key: string) => {
  const v = dict.lookup(name(key));
  return v instanceof PDFNumber ? v.asNumber() : 0;
};

function collectImages(doc: PDFDocument): Candidate[] {
  const placements = measureImagePlacements(doc);
  const candidates = new Map<string, Candidate>();
  const masks = new Map<string, { width: number; height: number } | undefined>();
  const skip = new Set<string>();

  for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream) || object.dict.lookup(name("Subtype")) !== name("Image")) continue;
    const { dict } = object;
    const width = numberAt(dict, "Width");
    const height = numberAt(dict, "Height");
    const shown = placements.get(ref.tag);
    const mask = dict.get(name("SMask"));
    if (mask instanceof PDFRef) {
      const maskStream = doc.context.lookup(mask);
      if (maskStream instanceof PDFStream && maskStream.dict.has(name("Matte"))) {
        // Pre-multiplied colours depend on the exact mask pixels.
        skip.add(ref.tag);
        skip.add(mask.tag);
      }
      if (!masks.get(mask.tag) || (shown && shown.width > (masks.get(mask.tag)?.width ?? 0))) masks.set(mask.tag, shown);
    }
    const isStencil = dict.lookup(name("ImageMask"))?.toString() === "true";
    const hasColorKey = dict.lookup(name("Mask")) instanceof PDFArray;
    if (isStencil || hasColorKey || numberAt(dict, "SMaskInData") > 0) skip.add(ref.tag);
    if (width < 16 || height < 16 || object.contents.length < 4096) continue;
    candidates.set(ref.tag, { ref, stream: object, width, height, shown, isMask: false, bilevel: numberAt(dict, "BitsPerComponent") === 1 });
  }

  for (const [tag, shown] of masks) {
    const mask = candidates.get(tag);
    if (mask) Object.assign(mask, { isMask: true, shown });
  }
  return [...candidates.values()].filter((c) => !skip.has(c.ref.tag));
}

function canvasOf(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: false });
  if (!ctx) throw new Error("This browser could not create a canvas.");
  ctx.imageSmoothingQuality = "high";
  return [canvas, ctx];
}

const release = (canvas: HTMLCanvasElement) => {
  canvas.width = 0;
  canvas.height = 0;
};

/** Halves step by step first: one big jump in drawImage skips source pixels and looks jagged. */
function drawScaled(source: CanvasImageSource, sw: number, sh: number, width: number, height: number): HTMLCanvasElement {
  let current: CanvasImageSource = source;
  let cw = sw;
  let ch = sh;
  let temp: HTMLCanvasElement | null = null;
  while (cw / 2 >= width && ch / 2 >= height) {
    const nw = Math.round(cw / 2);
    const nh = Math.round(ch / 2);
    const [half, ctx] = canvasOf(nw, nh);
    ctx.drawImage(current, 0, 0, cw, ch, 0, 0, nw, nh);
    if (temp) release(temp);
    temp = half;
    current = half;
    cw = nw;
    ch = nh;
  }
  const [out, ctx] = canvasOf(width, height);
  ctx.drawImage(current, 0, 0, cw, ch, 0, 0, width, height);
  if (temp) release(temp);
  return out;
}

/** Plain RGB/gray JPEGs go straight to the browser's decoder; everything else goes through PDF.js. */
export async function decodeSimpleJpeg(c: Pick<Candidate, "stream" | "width" | "height">, width: number, height: number): Promise<HTMLCanvasElement | null> {
  const { dict, contents } = c.stream;
  const filters = filterNames(dict);
  if (filters.length !== 1 || filters[0] !== "DCTDecode" || dict.has(name("Decode"))) return null;
  const cs = dict.lookup(name("ColorSpace"));
  let simple = cs === name("DeviceRGB") || cs === name("DeviceGray");
  if (cs instanceof PDFArray && cs.lookup(0) === name("ICCBased")) {
    const profile = cs.lookup(1);
    simple = profile instanceof PDFStream && [1, 3].includes(numberAt(profile.dict, "N"));
  }
  const buffer = contents.slice().buffer as ArrayBuffer;
  if (!simple || readJpegOrientation(buffer) !== 1) return null;
  try {
    const bitmap = await createImageBitmap(new Blob([buffer], { type: "image/jpeg" }), { colorSpaceConversion: "none" });
    try {
      if (bitmap.width !== c.width || bitmap.height !== c.height) return null;
      return drawScaled(bitmap, bitmap.width, bitmap.height, width, height);
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

/** Lets PDF.js decode any image type (CMYK, indexed, JPEG 2000, fax...) by putting it alone on a page. */
export async function decodeWithPdfJs(source: PDFDocument, c: Pick<Candidate, "stream">, width: number, height: number): Promise<HTMLCanvasElement> {
  const holder = await PDFDocument.create();
  const page = holder.addPage([width, height]);
  const bare = PDFRawStream.of(c.stream.dict.clone(), c.stream.contents);
  for (const key of ["SMask", "Mask", "Metadata", "OC", "Alternates", "StructParent"]) bare.dict.delete(name(key));
  const copy = PDFObjectCopier.for(source.context, holder.context).copy(bare);
  const key = page.node.newXObject("Im", holder.context.register(copy));
  page.node.set(name("Contents"), holder.context.register(holder.context.stream(`q ${width} 0 0 ${height} 0 0 cm ${key.toString()} Do Q`)));
  const pdfjs = await loadPdfJs();
  const pdf = await pdfjs.getDocument({ data: await holder.save(), ...PDFJS_DOC_OPTIONS }).promise;
  try {
    const view = await pdf.getPage(1);
    const [canvas, ctx] = canvasOf(width, height);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    await view.render({ canvasContext: ctx, viewport: view.getViewport({ scale: 1 }) }).promise;
    return canvas;
  } finally {
    void pdf.destroy();
  }
}

const toJpeg = async (canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array | null> => {
  const blob = await canvasBlob(canvas, "image/jpeg", quality);
  return blob && blob.type === "image/jpeg" ? new Uint8Array(await blob.arrayBuffer()) : null;
};

/** Screenshots and logos: few colours, where JPEG would smear the edges of text. */
function looksFlat(pixels: Uint8ClampedArray): boolean {
  const colours = new Set<number>();
  const step = Math.max(4, Math.floor(pixels.length / 4 / 20000) * 4);
  for (let i = 0; i < pixels.length; i += step) {
    colours.add((pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]);
    if (colours.size > 256) return false;
  }
  return true;
}

function targetPixels(c: Candidate, dpi: number): { width: number; height: number } {
  let scale = 1;
  if (c.shown && c.shown.width > 0 && c.shown.height > 0) {
    const current = Math.min(c.width / (c.shown.width / 72), c.height / (c.shown.height / 72));
    // A small difference isn't worth the loss of a resample.
    if (current > dpi * 1.15) scale = dpi / current;
  }
  scale = Math.min(scale, Math.sqrt(MAX_CANVAS_PIXELS / (c.width * c.height)), 1);
  return { width: Math.max(1, Math.round(c.width * scale)), height: Math.max(1, Math.round(c.height * scale)) };
}

/** Returns a smaller replacement stream, or null when the original is already the better choice. */
async function shrinkImage(doc: PDFDocument, c: Candidate, settings: ImageSettings, forced: boolean): Promise<PDFRawStream | null> {
  const { width, height } = targetPixels(c, settings.dpi);
  const resized = width < c.width;
  const original = c.stream.contents.length;
  // Fax-style black-and-white scans are already tiny and turn blurry as JPEG.
  if (c.bilevel && !forced) return null;
  if (c.isMask && !resized) return null;

  const canvas = (await decodeSimpleJpeg(c, width, height)) ?? (await decodeWithPdfJs(doc, c, width, height));
  try {
    const { context } = doc;
    const make = (contents: Uint8Array, extra: Record<string, string | number>, deflate: boolean) => {
      const entries = { Type: "XObject", Subtype: "Image", Width: width, Height: height, BitsPerComponent: 8, ...extra };
      const stream = deflate ? context.flateStream(contents, entries) : context.stream(contents, entries);
      for (const key of ["SMask", "Mask", "OC", "Intent", "Interpolate"]) {
        const value = c.stream.dict.get(name(key));
        if (value) stream.dict.set(name(key), value);
      }
      return stream;
    };
    const ctx = canvas.getContext("2d")!;
    const options: PDFRawStream[] = [];

    if (c.isMask) {
      const { data } = ctx.getImageData(0, 0, width, height);
      const gray = new Uint8Array(width * height);
      for (let i = 0; i < gray.length; i++) gray[i] = data[i * 4];
      options.push(make(gray, { ColorSpace: "DeviceGray" }, true));
    } else {
      const lossless = !filterNames(c.stream.dict).some((f) => f === "DCTDecode" || f === "JPXDecode");
      const flat = lossless && looksFlat(ctx.getImageData(0, 0, width, height).data);
      if (flat && resized) {
        const { data } = ctx.getImageData(0, 0, width, height);
        const rgb = new Uint8Array(width * height * 3);
        for (let i = 0, o = 0; i < data.length; i += 4) {
          rgb[o++] = data[i];
          rgb[o++] = data[i + 1];
          rgb[o++] = data[i + 2];
        }
        options.push(make(rgb, { ColorSpace: "DeviceRGB" }, true));
      }
      if (!flat || forced || resized) {
        const jpeg = await toJpeg(canvas, flat && !forced ? Math.max(0.85, settings.quality) : settings.quality);
        if (jpeg) options.push(make(jpeg, { ColorSpace: "DeviceRGB", Filter: "DCTDecode" }, false));
      }
    }
    options.sort((a, b) => a.contents.length - b.contents.length);
    // Re-encoding a JPEG for a couple of percent only adds artefacts.
    return options[0] && options[0].contents.length < original * 0.92 ? options[0] : null;
  } finally {
    release(canvas);
  }
}

/** Points every reference to a duplicated picture, font file or colour profile at one copy. */
function mergeDuplicateStreams(doc: PDFDocument) {
  for (let pass = 0; pass < 2; pass++) {
    const seen = new Map<string, { ref: PDFRef; stream: PDFRawStream }[]>();
    const replace = new Map<string, PDFRef>();
    for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
      if (!(object instanceof PDFRawStream) || object.contents.length < 512) continue;
      const { contents } = object;
      let hash = 2166136261;
      const step = Math.max(1, Math.floor(contents.length / 4096));
      for (let i = 0; i < contents.length; i += step) hash = Math.imul(hash ^ contents[i], 16777619);
      const key = `${contents.length}|${hash}|${object.dict.toString()}`;
      const same = seen.get(key) ?? [];
      const twin = same.find((s) => s.stream.contents.every((b, i) => b === contents[i]));
      if (twin) replace.set(ref.tag, twin.ref);
      else seen.set(key, [...same, { ref, stream: object }]);
    }
    if (replace.size === 0) return;
    const visit = (object: PDFObject | undefined) => {
      if (object instanceof PDFStream) visit(object.dict);
      else if (object instanceof PDFDict) {
        for (const [key, value] of object.entries()) {
          const target = value instanceof PDFRef ? replace.get(value.tag) : undefined;
          if (target) object.set(key, target);
          else if (!(value instanceof PDFRef)) visit(value);
        }
      } else if (object instanceof PDFArray) {
        for (let i = 0; i < object.size(); i++) {
          const value = object.get(i);
          const target = value instanceof PDFRef ? replace.get(value.tag) : undefined;
          if (target) object.set(i, target);
          else if (!(value instanceof PDFRef)) visit(value);
        }
      }
    };
    for (const [, object] of doc.context.enumerateIndirectObjects()) visit(object);
    for (const [ref] of doc.context.enumerateIndirectObjects()) if (replace.has(ref.tag)) doc.context.delete(ref);
  }
}

function dropLeftovers(doc: PDFDocument) {
  // Editor scratch data, thumbnails and metadata: nothing a reader shows.
  for (const dict of [doc.catalog as PDFDict, ...doc.getPages().map((p) => p.node as PDFDict)]) {
    for (const key of ["Metadata", "PieceInfo", "Thumb"]) dict.delete(name(key));
  }
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (object instanceof PDFStream) for (const key of ["Metadata", "PieceInfo"]) object.dict.delete(name(key));
  }
}

/** Saves, then lets qpdf drop unreachable objects and squeeze what is left. */
async function pack(doc: PDFDocument): Promise<Uint8Array> {
  const saved = await doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false });
  try {
    const { code, output } = await runQpdf(
      ["--object-streams=generate", "--compress-streams=y", "--recompress-flate", "--compression-level=9", "/in.pdf", "/out.pdf"],
      saved
    );
    if ((code === 0 || code === 3) && output && output.length > 0 && output.length < saved.length) return output;
  } catch {
    // The saved file is valid without this step.
  }
  return saved;
}

/** Last resort for a size limit: every page becomes one JPEG. Returns null when that can't fit either. */
async function flattenToTarget(bytes: Uint8Array, limit: number, onProgress?: (current: number, total: number) => void, signal?: AbortSignal): Promise<Uint8Array | null> {
  const pdfjs = await loadPdfJs();
  const pdf = await pdfjs.getDocument({ data: bytes.slice(), ...PDFJS_DOC_OPTIONS }).promise;
  try {
    const pages: number = pdf.numPages;
    // Below this a page is an unreadable smudge; better to say the limit can't be met.
    if (limit / pages < 9000) return null;
    for (const { dpi, quality } of FLATTEN_LADDER) {
      const out = await PDFDocument.create();
      let total = 600;
      for (let i = 1; i <= pages && total <= limit; i++) {
        signal?.throwIfAborted();
        onProgress?.(i, pages);
        const page = await pdf.getPage(i);
        const size = page.getViewport({ scale: 1 });
        const scale = Math.min(dpi / 72, Math.sqrt(MAX_CANVAS_PIXELS / (size.width * size.height)));
        const viewport = page.getViewport({ scale });
        const [canvas, ctx] = canvasOf(Math.max(1, Math.round(viewport.width)), Math.max(1, Math.round(viewport.height)));
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;
        page.cleanup();
        const jpeg = await toJpeg(canvas, quality);
        release(canvas);
        if (!jpeg) return null;
        total += jpeg.length + 400;
        const image = await out.embedJpg(jpeg);
        out.addPage([size.width, size.height]).drawImage(image, { x: 0, y: 0, width: size.width, height: size.height });
      }
      if (total > limit) continue;
      const result = await out.save({ useObjectStreams: true });
      if (result.length <= limit) return result;
    }
    return null;
  } finally {
    void pdf.destroy();
  }
}

export async function compressPDFDocument(file: File, { level, images: own, targetKb, gray, onProgress, signal }: CompressOptions): Promise<CompressResult> {
  let input = new Uint8Array(await (await ensureUnlockedPdf(file)).arrayBuffer());
  if (gray) {
    const { grayscalePdf } = await import("./grayscale-pdf");
    input = new Uint8Array((await grayscalePdf(input, file.name, () => {}, signal)).bytes);
  }
  const limit = targetKb ? targetKb * 1024 : 0;
  if (limit && input.length <= limit && level !== "extreme") return { bytes: input, flattened: false };

  const { doc } = await openPdfForEditing(input, file.name);
  dropLeftovers(doc);
  mergeDuplicateStreams(doc);
  let best = await pack(doc);
  if (best.length >= input.length) best = input;
  if (level === "low" || (limit && best.length <= limit)) return { bytes: best, flattened: false };

  const images = collectImages(doc);
  const cache = new Map<string, PDFRawStream | null>();
  const encode = async (index: number, settings: ImageSettings) => {
    const c = images[index];
    const key = `${c.ref.tag}|${settings.dpi}|${settings.quality}`;
    if (!cache.has(key)) {
      signal?.throwIfAborted();
      onProgress?.(index + 1, images.length);
      // One undecodable picture must not fail the whole file: it simply stays as it is.
      cache.set(key, await shrinkImage(doc, c, settings, Boolean(limit) && settings.dpi <= 100).catch(() => null));
    }
    return cache.get(key) ?? null;
  };
  const apply = async (settings: ImageSettings) => {
    for (let i = 0; i < images.length; i++) doc.context.assign(images[i].ref, (await encode(i, settings)) ?? images[i].stream);
    return pack(doc);
  };

  if (!limit) {
    if (images.length > 0) {
      const packed = await apply(own ?? PRESETS[level]);
      if (packed.length < best.length) best = packed;
    }
    return { bytes: best, flattened: false };
  }

  if (images.length > 0) {
    // Find the best-looking step that fits. Sizes shrink steadily down the ladder, so halve the range.
    const pictures = images.reduce((sum, c) => sum + c.stream.contents.length, 0);
    const rest = best.length - pictures;
    const estimate = async (settings: ImageSettings) => {
      let total = Math.max(0, rest);
      for (let i = 0; i < images.length; i++) total += (await encode(i, settings))?.contents.length ?? images[i].stream.contents.length;
      return total;
    };
    let low = 0;
    let high = TARGET_LADDER.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((await estimate(TARGET_LADDER[middle])) <= limit) high = middle;
      else low = middle + 1;
    }
    const steps = TARGET_LADDER.slice(low);
    if (low > 0) {
      // The steps are far apart: halfway to the one before often fits as well, and looks better.
      const [better, fitting] = [TARGET_LADDER[low - 1], TARGET_LADDER[low]];
      const between = { dpi: Math.round((better.dpi + fitting.dpi) / 2), quality: (better.quality + fitting.quality) / 2 };
      if ((await estimate(between)) <= limit) steps.unshift(between);
    }
    for (const step of steps) {
      const packed = await apply(step);
      if (packed.length < best.length) best = packed;
      if (best.length <= limit) return { bytes: best, flattened: false };
    }
  }

  const flat = await flattenToTarget(input, limit, onProgress, signal).catch(() => {
    signal?.throwIfAborted();
    return null;
  });
  return flat ? { bytes: flat, flattened: true } : { bytes: best, flattened: false };
}
