/**
 * In-browser OCR with Tesseract (tesseract.js 7, LSTM-only WebAssembly builds).
 * Every file is served from /public like pdf.js and qpdf: the engine from /tesseract/<version>/,
 * language data from /tesseract/lang/4.0.0_best_int/. Nothing is sent to a server; the browser
 * caches the language data in IndexedDB after the first download.
 */
import { decodeHeic, isHeicFile } from "@/lib/image/heic";
import { correctArabicNumbers } from "./arabic-numbers";
import { cleanPage } from "./clean-page";
import { addLargePrint } from "./large-print";
import { withPlainTables } from "./tables";
import { canvasBlob, inLanes } from "@/lib/background";

const TESS_BASE = "/tesseract/7.0.0";
const LANG_BASE = "/tesseract/lang/4.0.0_best_int";

export const OCR_LANGUAGES = [
  { code: "eng", label: "English" },
  { code: "spa", label: "Spanish" },
  { code: "fra", label: "French" },
  { code: "deu", label: "German" },
  { code: "por", label: "Portuguese" },
  { code: "ita", label: "Italian" },
  { code: "rus", label: "Russian" },
  { code: "ara", label: "Arabic" },
  { code: "hin", label: "Hindi" },
  { code: "chi_sim", label: "Chinese (Simplified)" },
] as const;

export type OcrLanguage = (typeof OCR_LANGUAGES)[number]["code"];

export const MAX_OCR_LANGUAGES = 3;

/** Images smaller than this on their longest side are upscaled: Tesseract misses small text. */
const MIN_LONG_SIDE = 1600;
/** Larger images are scaled down to keep memory and time reasonable on phones. */
const MAX_LONG_SIDE = 4200;

interface TesseractBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface TesseractLine {
  text?: string;
  bbox?: TesseractBox;
  baseline?: TesseractBox;
  words?: Array<{ text?: string; bbox?: TesseractBox; confidence?: number }>;
  rowAttributes?: { rowHeight?: number };
}

interface TesseractBlock {
  paragraphs?: Array<{ lines?: TesseractLine[] }>;
}

interface Reading {
  text: string;
  confidence: number;
  blocks?: TesseractBlock[] | null;
}

interface TesseractWorker {
  recognize: (
    image: unknown,
    options?: Record<string, unknown>,
    output?: Record<string, boolean>
  ) => Promise<{ data: Reading }>;
  setParameters: (parameters: Record<string, string>) => Promise<unknown>;
  terminate: () => Promise<void>;
}

interface TesseractLib {
  createWorker: (
    langs: string | string[],
    oem: number,
    options: Record<string, unknown>
  ) => Promise<TesseractWorker>;
}

declare global {
  interface Window {
    Tesseract?: TesseractLib;
  }
}

let libPromise: Promise<TesseractLib> | null = null;

function loadTesseract(): Promise<TesseractLib> {
  if (typeof window === "undefined") return Promise.reject(new Error("OCR requires a browser."));
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (libPromise) return libPromise;
  libPromise = new Promise<TesseractLib>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `${TESS_BASE}/tesseract.min.js`;
    script.async = true;
    script.onload = () => {
      if (window.Tesseract) resolve(window.Tesseract);
      else {
        libPromise = null;
        reject(new Error("The OCR engine failed to start."));
      }
    };
    script.onerror = () => {
      script.remove();
      libPromise = null;
      reject(new Error("Network error while loading the OCR engine. Check your connection and try again."));
    };
    document.head.appendChild(script);
  });
  return libPromise;
}

export class OcrCancelled extends Error {
  constructor() {
    super("Cancelled.");
    this.name = "OcrCancelled";
  }
}

export type OcrProgress =
  | { stage: "loading"; progress: number }
  | { stage: "reading"; fileIndex: number; fileCount: number; page: number; pageCount: number; progress: number };

export interface OcrPageResult {
  page: number;
  text: string;
  /** "ocr" = recognized from pixels, "text-layer" = copied from the PDF's own text. */
  source: "ocr" | "text-layer" | "mixed";
  /** Tesseract's mean word confidence (0-100); not for source "text-layer". */
  confidence?: number;
}

export interface OcrFileResult {
  name: string;
  pages: OcrPageResult[];
}

export interface OcrOptions {
  languages: OcrLanguage[];
  /** Run OCR on PDF pages even when they already contain text. */
  forceOcr?: boolean;
  onProgress?: (p: OcrProgress) => void;
  signal?: AbortSignal;
}

export function isPdfFile(file: File): boolean {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

/** Settles with `work`, or right away when the user cancels: a stopped worker never answers. */
export function untilAborted<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new OcrCancelled());
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/** Starts a Tesseract worker for `languages`; `onLoad` gets 0-1 while the engine and language data load. */
async function startWorker(languages: OcrLanguage[], onLoad?: (progress: number) => void): Promise<TesseractWorker> {
  onLoad?.(0);
  const lib = await loadTesseract();
  return lib.createWorker(languages, 1, {
    workerPath: `${TESS_BASE}/worker.min.js`,
    corePath: TESS_BASE,
    langPath: LANG_BASE,
    workerBlobURL: false,
    logger: (m: { status?: string; progress?: number }) => {
      if (m.status && m.status !== "recognizing text" && typeof m.progress === "number") {
        onLoad?.(m.progress);
      }
    },
  });
}

/** One recognized line, in the pixel coordinates of the canvas it was read from. */
export interface OcrLine {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Index of the Tesseract paragraph this line belongs to. */
  paragraph: number;
  /** Tesseract's row height (about 0.93 x the font size); steadier than the box height. */
  rowHeight?: number;
  /** Where the letters stand, in the middle of the line. */
  baseline?: number;
  /** How much the baseline falls per pixel to the right: a scan is rarely quite straight. */
  tilt?: number;
  /** In reading order. */
  words?: { text: string; x0: number; x1: number; confidence?: number }[];
}

export interface OcrSession {
  /** How many pages can be read at the same time. */
  lanes: number;
  /** Lines with their positions, for tools that rebuild the layout of a page. `quick` never reads twice: enough to tell which way is up. */
  readLines: (canvas: HTMLCanvasElement, quick?: boolean) => Promise<{ lines: OcrLine[]; confidence: number }>;
  readText: (canvas: HTMLCanvasElement) => Promise<{ text: string; confidence: number }>;
  terminate: () => void;
}

/** The lines of a page as Tesseract found them. */
function linesOf(blocks: TesseractBlock[] | null | undefined): OcrLine[] {
  const lines: OcrLine[] = [];
  let paragraph = 0;
  for (const block of blocks || []) {
    for (const para of block.paragraphs || []) {
      for (const line of para.lines || []) {
        // Tesseract wraps runs in invisible direction marks (LRM/RLM); Word doesn't need them.
        const text = (line.text || "").replace(/[\u200E\u200F\u202A-\u202E]/g, "").replace(/\s+/g, " ").trim();
        if (!text || !line.bbox) continue;
        const words = (line.words || []).flatMap((word) => {
          const own = (word.text || "").replace(/[\u200E\u200F\u202A-\u202E\s]/g, "");
          return own && word.bbox ? [{ text: own, x0: word.bbox.x0, x1: word.bbox.x1, confidence: word.confidence }] : [];
        });
        const baseline = line.baseline && (line.baseline.y0 + line.baseline.y1) / 2;
        const usable = baseline !== undefined && baseline > line.bbox.y0 && baseline < line.bbox.y1 + 4;
        const tilt = usable && line.baseline!.x1 > line.baseline!.x0 ? (line.baseline!.y1 - line.baseline!.y0) / (line.baseline!.x1 - line.baseline!.x0) : undefined;
        lines.push({ text, ...line.bbox, paragraph, rowHeight: line.rowAttributes?.rowHeight, words, baseline: usable ? baseline : undefined, tilt });
      }
      paragraph++;
    }
  }
  return lines;
}

/** Lines that are no text: the engine sees letters in photos and drawings too, but isn't sure about any of them. */
function isJunk({ words = [] }: OcrLine): boolean {
  if (!words.length || words.some(({ confidence }) => confidence === undefined)) return false;
  const sum = words.reduce((all, { confidence }) => all + confidence!, 0);
  return sum / words.length < 35 && words.every(({ text, confidence }) => confidence! < 70 || !/[\p{L}\p{N}]{2}/u.test(text));
}

/** How much was read, counting only words the engine is sure enough about. */
const readable = (lines: OcrLine[]) => lines.reduce((sum, { words }) => sum + (words ?? []).reduce((all, { text, confidence = 0 }) => all + (confidence > 60 ? (text.length * confidence) / 100 : 0), 0), 0);

/** Ways to tell ink from paper: one limit for the whole page, or one for every spot. */
const ONE_LIMIT = "0";
const LOCAL_LIMITS = "2";

/** Engines to run side by side. Each one needs a core and 100 MB or more, so phones and small computers get fewer. */
function enginesFor(): number {
  const { hardwareConcurrency: cores = 2, deviceMemory: memory, userAgent, maxTouchPoints } = navigator as Navigator & { deviceMemory?: number };
  const phone = /Android|iPhone|iPad|Mobile/i.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
  if (phone) return memory && memory >= 8 && cores >= 8 ? 2 : 1;
  return Math.max(1, Math.min(memory && memory <= 4 ? 2 : 4, cores - 1));
}

interface Engine {
  worker: TesseractWorker;
  limits: string;
}

/** The first engine starts when something is read, the others when there is more to do at the same time. */
function enginePool(languages: OcrLanguage[], size: number, onLoad?: (progress: number) => void, signal?: AbortSignal) {
  const free: Engine[] = [];
  const waiting: { take: (engine: Engine) => void; fail: (error: unknown) => void }[] = [];
  const started = new Set<Promise<Engine>>();
  let first: Promise<Engine> | null = null;
  let most = size;
  let closed = false;

  const start = (loading?: (progress: number) => void) => {
    if (closed) throw new OcrCancelled();
    const engine = startWorker(languages, (progress) => !closed && loading?.(progress)).then((worker) => ({ worker, limits: ONE_LIMIT }));
    started.add(engine);
    engine.catch(() => started.delete(engine));
    return engine;
  };
  const give = (engine: Engine) => {
    const next = waiting.shift();
    if (next) next.take(engine);
    else free.push(engine);
  };
  const queue = () => new Promise<Engine>((take, fail) => waiting.push({ take, fail }));

  async function take(): Promise<Engine> {
    if (closed || signal?.aborted) throw new OcrCancelled();
    if (!first) {
      const engine = (first = start(onLoad));
      engine.catch((error) => {
        first = null;
        waiting.splice(0).forEach(({ fail }) => fail(error));
      });
      return engine;
    }
    const engine = free.pop();
    if (engine) return engine;
    if (started.size >= most) return queue();
    // The language data is on the device once the first engine runs.
    const another = first.then(() => start());
    started.add(another);
    try {
      return await another;
    } catch (error) {
      if (!first || closed) throw error;
      most = Math.max(1, started.size - 1); // No room for one more: use the others.
      return free.pop() ?? queue();
    } finally {
      started.delete(another);
    }
  }

  return {
    async run<T>(work: (engine: Engine) => Promise<T>): Promise<T> {
      const engine = await untilAborted(take(), signal);
      try {
        return await untilAborted(work(engine), signal);
      } finally {
        if (!closed) give(engine);
      }
    },
    close() {
      closed = true;
      waiting.splice(0).forEach(({ fail }) => fail(new OcrCancelled()));
      for (const engine of started) engine.then(({ worker }) => worker.terminate()).catch(() => {}); // Rejected: it never started.
    },
  };
}

/** From here on a cleaned page is read well enough; reading the page as it is as well only takes time. */
const SURE = 80;

/** Reusable OCR engines. They load the first time something is read. */
export function createOcrSession(languages: OcrLanguage[], onLoad?: (progress: number) => void, signal?: AbortSignal): OcrSession {
  const lanes = enginesFor();
  const pool = enginePool(languages, lanes, onLoad, signal);
  const recognize = async (canvas: HTMLCanvasElement, wanted: string, output?: Record<string, boolean>) => {
    const picture = (await canvasBlob(canvas, "image/png")) ?? canvas;
    return pool.run(async (engine) => {
      if (wanted !== engine.limits) {
        await engine.worker.setParameters({ thresholding_method: wanted });
        engine.limits = wanted;
      }
      return (await engine.worker.recognize(picture, {}, output)).data;
    });
  };
  const arabic = languages.includes("ara");
  /** Bad scans are cleaned first. When that didn't clearly help, the page is read as it is too and the better reading counts. */
  const read = async (source: HTMLCanvasElement, quick = false): Promise<{ lines: OcrLine[]; confidence: number }> => {
    const canvas = withPlainTables(source, arabic || languages.includes("hin")) ?? source;
    const cleaned = cleanPage(canvas);
    const output = { text: true, blocks: true };
    let page = cleaned?.clean ?? canvas;
    let method = cleaned ? LOCAL_LIMITS : ONE_LIMIT;
    let data = await recognize(page, method, output);
    let lines = linesOf(data.blocks);
    if (cleaned && !cleaned.grainy && !quick && data.confidence < SURE) {
      const plain = await recognize(canvas, ONE_LIMIT, output);
      const plainLines = linesOf(plain.blocks);
      if (readable(plainLines) > readable(lines)) [page, method, data, lines] = [canvas, ONE_LIMIT, plain, plainLines];
    }
    const readPart = async (part: HTMLCanvasElement) => linesOf((await recognize(part, method, output)).blocks);
    if (arabic && lines.length && !quick) await correctArabicNumbers(page, lines, readPart);
    // Fallback when the engine gives no layout: plain lines, no positions.
    if (!lines.length) {
      tidyText(data.text || "").split(/\n\s*\n/).forEach((part, paragraph) => {
        for (const text of part.split("\n").map((l) => l.trim()).filter(Boolean)) lines.push({ text, x0: 0, y0: lines.length * 20, x1: 0, y1: lines.length * 20 + 16, paragraph });
      });
    }
    lines = lines.filter((line) => !isJunk(line));
    if (!quick) await addLargePrint(page, lines, readPart);
    if (cleaned) cleaned.clean.width = cleaned.clean.height = 0;
    if (canvas !== source) canvas.width = canvas.height = 0;
    return { lines, confidence: Math.round(data.confidence || 0) };
  };
  return {
    lanes,
    readLines: read,
    async readText(canvas) {
      const { lines, confidence } = await read(canvas);
      return { text: tidyText(lines.map((line, i) => (i && line.paragraph !== lines[i - 1].paragraph ? "\n" : "") + line.text).join("\n")), confidence };
    },
    terminate: () => pool.close(),
  };
}

/** Draws any image source onto a canvas, scaled so text is large enough for Tesseract. */
export function toOcrCanvas(source: CanvasImageSource, width: number, height: number): HTMLCanvasElement {
  const longSide = Math.max(width, height);
  let scale = 1;
  if (longSide < MIN_LONG_SIDE) scale = Math.min(3, MIN_LONG_SIDE / longSide);
  else if (longSide > MAX_LONG_SIDE) scale = MAX_LONG_SIDE / longSide;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Your browser couldn't create an image canvas.");
  // White background so transparent PNG screenshots don't turn black.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function imageFileToCanvas(file: File): Promise<HTMLCanvasElement> {
  let bitmap: ImageBitmap;
  if (isHeicFile(file)) {
    bitmap = await decodeHeic(file);
  } else {
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      throw new Error(`"${file.name}" couldn't be opened as an image. Use JPG, PNG, WebP, BMP, GIF or HEIC.`);
    }
  }
  try {
    return toOcrCanvas(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

/** Trims trailing spaces, collapses 3+ blank lines and removes form feeds. */
export function tidyText(text: string): string {
  return text
    .replace(/\f/g, "")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Extracts text from images and PDFs. Selectable text in a PDF is read directly (exact and
 * instant); scans, and with `forceOcr` every page, are read with OCR.
 */
export async function extractText(files: File[], opts: OcrOptions): Promise<OcrFileResult[]> {
  const { languages, forceOcr, onProgress, signal } = opts;
  if (languages.length === 0) throw new Error("Choose at least one language.");
  // A PDF that only has selectable text never downloads the engine.
  const session = createOcrSession(languages, (progress) => onProgress?.({ stage: "loading", progress }), signal);
  const results: OcrFileResult[] = [];
  const pictures = !files.some(isPdfFile);
  let done = 0;
  let over = false;
  try {
    // The pages of a PDF are read side by side already.
    await inLanes(files.length, () => (pictures ? session.lanes : 1), async (number) => {
      if (signal?.aborted) throw new OcrCancelled();
      const file = files[number - 1];
      const report = (page: number, pageCount: number, progress: number) =>
        !over && onProgress?.({ stage: "reading", fileIndex: Math.min(done, files.length - 1), fileCount: files.length, page, pageCount, progress });

      if (isPdfFile(file)) {
        const [{ readPdfPages }, { writePageTexts }] = await Promise.all([import("@/lib/pdf/layout/read-pages"), import("@/lib/pdf/layout/text-writer")]);
        const { pages } = await readPdfPages(
          file,
          { ocrLanguages: languages, forceOcr, session, signal, onProgress: ({ page, pageCount }) => report(page, pageCount, (page - 1) / pageCount) },
          { images: "none" }
        );
        const texts = writePageTexts(pages);
        results[number - 1] = {
          name: file.name,
          pages: pages.map((page, i) => ({
            page: page.number,
            text: tidyText(texts[i]),
            source: !page.ocr ? "text-layer" : page.layout.content.glyphs.length ? "mixed" : "ocr",
            confidence: page.confidence,
          })),
        };
      } else {
        report(1, 1, 0);
        const canvas = await imageFileToCanvas(file);
        const { text, confidence } = await session.readText(canvas);
        canvas.width = canvas.height = 0;
        report(1, 1, 1);
        results[number - 1] = { name: file.name, pages: [{ page: 1, text, source: "ocr", confidence }] };
      }
      done++;
    });
    if (signal?.aborted) throw new OcrCancelled();
    return results;
  } catch (error: unknown) {
    throw signal?.aborted ? new OcrCancelled() : error;
  } finally {
    over = true;
    session.terminate();
  }
}

/** Joins results into one plain-text document. Headings only when there is more than one page. */
export function resultsToText(results: OcrFileResult[]): string {
  const multiFile = results.length > 1;
  const parts: string[] = [];
  for (const r of results) {
    const multiPage = r.pages.length > 1;
    if (multiFile) parts.push(`===== ${r.name} =====`);
    for (const p of r.pages) {
      if (multiPage) parts.push(`--- Page ${p.page} ---`);
      parts.push(p.text || "[no text found]");
    }
  }
  return parts.join("\n\n");
}
