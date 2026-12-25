/**
 * Reads a whole PDF for the converters: the layout of every page, its pictures, and text from scans.
 * Pages whose text layer is gibberish (fonts without a Unicode map) or that are only a picture are
 * read with OCR in the browser.
 */
import { inLanes } from "@/lib/background";
import type { OcrLanguage, OcrLine, OcrSession } from "@/lib/ocr/ocr";
import { loadPdfJs, PDFJS_DOC_OPTIONS, PdfPasswordRequiredError, PdfUnreadableError } from "../pdf-utils";
import { isGarbledTextLayer } from "../text-quality";
import { drawPart, encodeCanvas, type EncodedImage } from "./draw-part";
import { applyAnnotations, readPageContent, type Box, type PageContent, type Picture } from "./page-content";
import { layoutPage, type Block, type Figure, type PageLayout, type Paragraph } from "./page-layout";
import { dropHidden, guessOcrLanguages, looksLikeText, ocrPieces, readScanArt } from "./read-scan";
import { strokeBox } from "./ruled-tables";
import { findPieces, type Piece } from "./text-pieces";

/* eslint-disable @typescript-eslint/no-explicit-any -- pdf.js is loaded as an untyped global script. */

export interface ReadPdfProgress {
  page: number;
  pageCount: number;
  ocr: boolean;
  /** 0-1 while the OCR engine and language data download. */
  ocrLoading?: number;
}

export interface ReadPdfOptions {
  /** Languages for pages that need OCR. Empty or missing = guess from the document. */
  ocrLanguages?: OcrLanguage[];
  /** Read the picture of every page, even when the page has text. */
  forceOcr?: boolean;
  /** An OCR engine that is already there, for `ocrLanguages`. It is left running. */
  session?: OcrSession;
  signal?: AbortSignal;
  onProgress?: (p: ReadPdfProgress) => void;
}

export interface PdfPage {
  number: number;
  width: number;
  height: number;
  layout: PageLayout;
  /** A slide, form or poster: its text only makes sense where it stands. */
  fixed: boolean;
  /** Read with OCR: all of it, or the pictures between its text. */
  ocr: boolean;
  /** How sure the OCR engine was, 0-100. */
  confidence?: number;
  images: Map<Figure, EncodedImage>;
  /** The page without its text, for fixed pages. */
  background?: EncodedImage;
  /** Photos that can be moved on their own; not part of `background`. */
  photos?: { box: Box; image: EncodedImage }[];
  /** Nothing could read this page reliably: `background` is all of it, and the text is only a guess. */
  illegible?: boolean;
}

export interface ReadPdfResult {
  pages: PdfPage[];
  /** 1-based numbers of the pages that were read with OCR. */
  ocrPages: number[];
  ocrLanguages: OcrLanguage[];
}

const OCR_SCALE = 3;
/** Pictures are saved at up to 300 dpi. */
const MAX_IMAGE_SCALE = 300 / 72;
const letters = (text: string) => (text.match(/[\p{L}\p{N}]/gu) || []).length;

export function eachBlock(blocks: Block[], visit: (block: Block) => void) {
  for (const block of blocks) {
    visit(block);
    if (block.kind === "table") for (const cell of block.cells) eachBlock(cell.blocks, visit);
    else if (block.kind === "columns") for (const column of block.columns) eachBlock(column.blocks, visit);
  }
}

export function figuresOf(layout: PageLayout): Figure[] {
  const found = [...layout.floats];
  eachBlock(layout.blocks, (b) => {
    if (b.kind === "figure") found.push(b);
  });
  return found;
}

export function paragraphsOf(layout: PageLayout): Paragraph[] {
  const found: Paragraph[] = [];
  eachBlock(layout.blocks, (b) => {
    if (b.kind === "text") found.push(b);
  });
  return found;
}

const isPale = (color: string) => [1, 3, 5].every((i) => parseInt(color.slice(i, i + 2), 16) > 238);

/** Slides, forms and posters: the background, or the places of the text, carry the meaning. */
function isFixedPage(content: { width: number; height: number; backdrop: boolean; widgets: number }, layout: PageLayout): boolean {
  if (content.backdrop) return true;
  let nested = 0;
  let characters = 0;
  let large = 0;
  let cells = 0;
  const inspect = (blocks: Block[], inCell: boolean) => {
    for (const block of blocks) {
      if (block.kind === "text") {
        const length = block.lines.reduce((n, l) => n + l.pieces.reduce((m, p) => m + p.text.length, 0), 0);
        characters += length;
        if (block.size >= 13) large += length;
        if (inCell) cells += length;
      } else if (block.kind === "table") {
        if (inCell) nested++;
        for (const cell of block.cells) inspect(cell.blocks, true);
      } else if (block.kind === "columns") {
        if (inCell) nested++;
        for (const column of block.columns) inspect(column.blocks, inCell);
      }
    }
  };
  inspect(layout.blocks, false);
  const ratio = content.width / content.height;
  const slide = Math.abs(ratio - 4 / 3) < 0.012 || Math.abs(ratio - 16 / 9) < 0.02;
  if (ratio > 1.15 && (slide || (characters && large / characters > 0.5 && cells / characters < 0.6))) return true;
  if (content.widgets >= 10) return true;
  return nested >= 3 || layout.floats.filter((f) => f.beside).length > 12;
}

/** Whether the page is lit by something other than white paper. */
function hasBackdrop(content: PageContent): boolean {
  const area = content.width * content.height;
  const large = (b: Box) => b.width * b.height > area * 0.6;
  return content.fills.some((f) => large(f) && !isPale(f.color)) || content.pictures.some(large) || content.drawings.some(large);
}

/** Photos that nothing is drawn on, apart from text. */
function freePhotos(content: PageContent, figures: Figure[]): Figure[] {
  const drawn = [...content.fills, ...content.drawings, ...content.pictures, ...content.strokes.map((s) => ({ ...strokeBox(s), op: s.op }))];
  return figures.filter((f) => {
    if (!f.picture || f.box.width < 20 || f.box.height < 20 || f.box.width * f.box.height > content.width * content.height * 0.85) return false;
    const last = Math.max(...f.ops);
    const { x, y, width, height } = f.box;
    return !drawn.some((d) => d.op > last && d.x < x + width - 1 && d.x + d.width > x + 1 && d.y < y + height - 1 && d.y + d.height > y + 1);
  });
}

/** Pictures of a page, drawn in one go and cut out one by one. */
async function drawFigures(page: any, content: PageContent, figures: Figure[], OPS: any, rotation: number, scans: Map<number, HTMLCanvasElement>, maxScale: number): Promise<Map<Figure, EncodedImage>> {
  const images = new Map<Figure, EncodedImage>();
  const drawn: Figure[] = [];
  for (const figure of figures) {
    const scan = [...figure.ops].map((op) => scans.get(op)).find(Boolean);
    if (scan) images.set(figure, await encodeCanvas(scan));
    else drawn.push(figure);
  }
  if (!drawn.length) return images;
  const x = Math.max(0, Math.min(...drawn.map((f) => f.box.x)) - 1);
  const y = Math.max(0, Math.min(...drawn.map((f) => f.box.y)) - 1);
  const box: Box = {
    x, y,
    width: Math.min(content.width, Math.max(...drawn.map((f) => f.box.x + f.box.width)) + 1) - x,
    height: Math.min(content.height, Math.max(...drawn.map((f) => f.box.y + f.box.height)) + 1) - y,
  };
  if (box.width <= 0 || box.height <= 0) return images;
  // Photos keep their own sharpness; drawings get 216 dpi.
  const wanted = Math.max(...drawn.map((f) => (f.picture && f.pixels ? Math.max(1.5, f.pixels[0] / f.box.width) : 3)));
  const scale = Math.min(wanted, maxScale, Math.sqrt(24_000_000 / (box.width * box.height)));
  const ops = new Set(drawn.flatMap((f) => [...f.ops]));
  const sheet = await drawPart(page, content.list, OPS, { box, scale, rotation, keep: (op) => ops.has(op) });
  try {
    for (const figure of drawn) {
      const left = Math.max(0, Math.round((figure.box.x - box.x) * scale));
      const top = Math.max(0, Math.round((figure.box.y - box.y) * scale));
      const width = Math.min(sheet.width - left, Math.max(1, Math.round(figure.box.width * scale)));
      const height = Math.min(sheet.height - top, Math.max(1, Math.round(figure.box.height * scale)));
      if (width < 1 || height < 1) continue;
      const own = figure.picture && figure.pixels ? Math.min(1, (figure.pixels[0] / figure.box.width / scale) * 1.02) : 1;
      const cut = document.createElement("canvas");
      cut.width = Math.max(1, Math.round(width * own));
      cut.height = Math.max(1, Math.round(height * own));
      const context = cut.getContext("2d");
      if (!context) continue;
      context.imageSmoothingQuality = "high";
      context.drawImage(sheet, left, top, width, height, 0, 0, cut.width, cut.height);
      images.set(figure, await encodeCanvas(cut));
      cut.width = cut.height = 0;
    }
  } finally {
    sheet.width = sheet.height = 0;
  }
  return images;
}

export interface ReadPagesMode {
  /** Draw the figures, and backgrounds for fixed pages. "slides" treats every page as fixed. */
  images: "document" | "slides" | "none";
}

export async function readPdfPages(file: File, opts: ReadPdfOptions, mode: ReadPagesMode): Promise<ReadPdfResult> {
  const pdfjs = await loadPdfJs();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), ...PDFJS_DOC_OPTIONS }).promise.catch((error: unknown) => {
    throw (error as { name?: string })?.name === "PasswordException" ? new PdfPasswordRequiredError(file.name) : new PdfUnreadableError(file.name);
  });
  const OPS = pdfjs.OPS;
  const pages: PdfPage[] = [];
  const ocrPages: number[] = [];
  let languages: OcrLanguage[] = opts.ocrLanguages?.length ? [...opts.ocrLanguages] : [];
  let session: OcrSession | null = opts.session ?? null;
  let done = 0;
  let over = false;
  const report = (extra?: Partial<ReadPdfProgress>) => !over && opts.onProgress?.({ page: Math.min(done + 1, pdf.numPages), pageCount: pdf.numPages, ocr: false, ...extra });

  async function recognize(canvas: HTMLCanvasElement, region: Box, hints: string, fontNames: string[], offset: number): Promise<{ pieces: Piece[]; confidence: number }> {
    if (!languages.length) languages = guessOcrLanguages(hints, fontNames);
    const { createOcrSession, toOcrCanvas } = await import("@/lib/ocr/ocr");
    session ??= createOcrSession(languages, (progress) => report({ ocr: true, ocrLoading: progress }));
    report({ ocr: true });
    const input = toOcrCanvas(canvas, canvas.width, canvas.height);
    try {
      const { lines, confidence }: { lines: OcrLine[]; confidence: number } = await session.readLines(input);
      return { pieces: await ocrPieces(lines, input, input.width / region.width, region, offset), confidence };
    } finally {
      input.width = input.height = 0;
    }
  }

  async function drawRegion(page: any, region: Box, rotation: number) {
    const scale = Math.min(OCR_SCALE, 4200 / Math.max(region.width, region.height), Math.sqrt(9_000_000 / (region.width * region.height)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(region.width * scale));
    canvas.height = Math.max(1, Math.round(region.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Your browser couldn't create an image canvas.");
    await page.render({ canvasContext: context, viewport: page.getViewport({ scale, rotation }), transform: [1, 0, 0, 1, -region.x * scale, -region.y * scale] }).promise;
    return { canvas, scale };
  }

  async function readPage(number: number): Promise<PdfPage> {
    const page = await pdf.getPage(number);
    try {
      const list = await page.getOperatorList();
      const annotations: any[] = await page.getAnnotations().catch(() => []);
      const optional = await pdf.getOptionalContentConfig().catch(() => null);
      const fontOf = (id: string) => (page.commonObjs.has(id) ? page.commonObjs.get(id) : null);
      const read = (rotation: number) => {
        const viewport = page.getViewport({ scale: 1, rotation });
        const content = readPageContent(list, viewport, OPS, fontOf, optional ? (group: any) => optional.isVisible(group) : undefined);
        applyAnnotations(content, annotations, viewport);
        return content;
      };
      let rotation: number = page.rotate;
      let content = read(rotation);

      // A page printed sideways reads better upright.
      const angles = new Map<number, number>();
      // Large text counts for more: a title above rows of upright labels is level.
      let total = 0;
      for (const g of content.glyphs) {
        total += g.size ** 2;
        angles.set(Math.round(g.angle), (angles.get(Math.round(g.angle)) ?? 0) + g.size ** 2);
      }
      const [angle, share] = [...angles].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
      if (angle && angle % 90 === 0 && share > total * 0.7 && content.glyphs.length > 40) {
        rotation = (rotation - angle + 720) % 360;
        content = read(rotation);
      }

      const whole: Box = { x: 0, y: 0, width: content.width, height: content.height };
      const visible = content.glyphs.filter((g) => g.text.trim());
      const items = visible.map((g) => ({ str: g.text, fontName: g.font.name, width: g.x1 - g.x0 }));
      const names = [...new Set(visible.map((g) => g.font.name))];
      const count = letters(visible.map((g) => g.text).join(""));
      const sheets = content.pictures.filter((p) => p.width >= content.width * 0.5 && p.height >= content.height * 0.12 && p.width * p.height >= content.width * content.height * 0.1);
      const garbled = count > 0 && isGarbledTextLayer(items, new Map(names.map((n) => [n, n])));
      const covered = sheets.some((p) => p.width * p.height > content.width * content.height * 0.5);
      const scanned = count < 15 && covered;
      const layered = !garbled && !scanned && covered && visible.filter((g) => g.hidden).length > visible.length * 0.6;
      const scans = new Map<number, HTMLCanvasElement>();
      let extra: Piece[] = [];
      let ocr = false;
      let confidence = 100;
      let illegible = false;
      const pictured = garbled || scanned || Boolean(opts.forceOcr);
      let upright = !pictured;

      const keepArt = (canvas: HTMLCanvasElement, region: Box, scale: number, text: Piece[], replaced: Picture[]) => {
        const art = readScanArt(canvas, region, scale, text, -1 - scans.size);
        for (const { canvas: own, ...picture } of art.pictures) {
          scans.set(picture.op, own);
          content.pictures.push(picture);
        }
        content.pictures = content.pictures.filter((p) => !replaced.includes(p));
        content.strokes.push(...art.strokes);
      };

      if (pictured) {
        const { canvas, scale } = await drawRegion(page, whole, rotation);
        try {
          const result = await recognize(canvas, whole, garbled ? "" : visible.map((g) => g.text).join(""), names, 0);
          const found = letters(result.pieces.map((p) => p.text).join(""));
          if (opts.forceOcr ? !found : scanned && found < 12) upright = true; // a photo, not a scan
          else {
            ocr = true;
            extra = result.pieces;
            content.glyphs = [];
            confidence = result.confidence;
            illegible = confidence < 55;
            if (scanned && !illegible) {
              // A slide that is one picture, with drawings all over it, is better left as it is.
              const drawn = mode.images !== "none" && content.width > content.height * 1.15 ? readScanArt(canvas, whole, scale, extra, 0).pictures : [];
              illegible = drawn.reduce((n, p) => n + p.width * p.height, 0) > content.width * content.height * 0.1;
              if (!illegible) keepArt(canvas, whole, scale, extra, sheets);
            }
          }
        } finally {
          canvas.width = canvas.height = 0;
        }
      } else if (layered) {
        const { canvas, scale } = await drawRegion(page, whole, rotation);
        const spans = visible.map((g) => ({ x0: g.x0, x1: g.x1, y: g.y, size: g.size, text: g.text }));
        keepArt(canvas, whole, scale, spans as unknown as Piece[], sheets);
        canvas.width = canvas.height = 0;
      }
      // Slides keep their pictures; for text alone every word counts.
      const readsPictures = mode.images === "none" || (mode.images === "document" && content.width < content.height * 1.15 && !hasBackdrop({ ...content, pictures: [] }));
      if (upright && !layered && readsPictures) {
        // Text inside a large picture, such as a pasted screenshot of a document.
        let offset = 0;
        for (const sheet of sheets) {
          const region: Box = { x: Math.max(0, sheet.x), y: Math.max(0, sheet.y), width: 0, height: 0 };
          region.width = Math.min(content.width, sheet.x + sheet.width) - region.x;
          region.height = Math.min(content.height, sheet.y + sheet.height) - region.y;
          if (region.width < 100 || region.height < 40 || visible.filter((g) => g.x0 > region.x && g.x1 < region.x + region.width && g.y > region.y && g.y < region.y + region.height).length > 60) continue;
          const { canvas, scale } = await drawRegion(page, region, rotation);
          try {
            if (!looksLikeText(canvas)) continue;
            const result = await recognize(canvas, region, visible.map((g) => g.text).join(""), names, offset);
            const own = result.pieces.filter((p) => letters(p.text) >= 2);
            const full = own.filter((p) => letters(p.text) >= 6);
            const art = readScanArt(canvas, region, scale, own, 0).pictures.reduce((n, p) => n + p.width * p.height, 0);
            if (result.confidence < 55 || full.length < 4 || art > region.width * region.height * 0.12) continue;
            keepArt(canvas, region, scale, own, [sheet]);
            content.glyphs = content.glyphs.filter((g) => !g.hidden || g.x0 < region.x || g.x1 > region.x + region.width || g.y < region.y || g.y > region.y + region.height);
            extra.push(...own);
            offset = Math.max(offset, ...own.map((p) => (p.ocr ?? 0) + 1));
            confidence = Math.min(confidence, result.confidence);
            ocr = true;
          } finally {
            canvas.width = canvas.height = 0;
          }
        }
      }
      if (ocr && !extra.length) dropHidden(content);

      const widgets = annotations.filter((a) => a.subtype === "Widget").length;
      const backdrop = hasBackdrop(content);
      const text = findPieces(content, mode.images !== "slides" && widgets < 10 && !backdrop);
      if (extra.length) text.pieces = [...text.pieces, ...extra].sort((a, b) => a.y - b.y || a.x0 - b.x0);
      const copy = (): PageContent => ({ ...content, strokes: [...content.strokes], fills: [...content.fills], drawings: [...content.drawings], pictures: [...content.pictures] });
      let layout = layoutPage(copy(), text, mode.images === "slides");
      const fixed = illegible || mode.images === "slides" || isFixedPage({ width: content.width, height: content.height, backdrop, widgets }, layout);
      // On top of a picture of the page every word can be text.
      if (fixed && mode.images === "document") layout = layoutPage(copy(), text, true);
      const result: PdfPage = { number, width: content.width, height: content.height, layout, fixed, ocr, confidence: ocr ? confidence : undefined, images: new Map(), illegible: illegible || undefined };
      if (mode.images !== "none") {
        const live = new Set<number>(text.marks);
        for (const p of paragraphsOf(layout)) for (const l of p.lines) for (const piece of l.pieces) for (const u of piece.units) if (u.op !== undefined) live.add(u.op);
        for (const turned of layout.turned) for (const piece of turned.pieces) for (const u of piece.units) if (u.op !== undefined) live.add(u.op);
        for (const [op, others] of content.also) {
          if (live.has(op)) others.forEach((o) => live.add(o));
          for (const f of figuresOf(layout)) if (f.ops.has(op)) others.forEach((o) => f.ops.add(o));
        }
        const figures = figuresOf(layout);
        if (fixed && (!ocr || illegible)) {
          const scale = Math.min(200 / 72, Math.sqrt(16_000_000 / (content.width * content.height)));
          const photos = mode.images === "slides" && !illegible ? freePhotos(content, figures) : [];
          const apart = new Set(photos.flatMap((f) => [...f.ops]));
          if (photos.length) {
            const images = await drawFigures(page, content, photos, OPS, rotation, scans, MAX_IMAGE_SCALE);
            result.photos = photos.flatMap((f) => (images.has(f) ? [{ box: f.box, image: images.get(f)! }] : []));
          }
          const canvas = await drawPart(page, content.list, OPS, { box: whole, scale, rotation, background: "#ffffff", keep: (op) => illegible || (!live.has(op) && !apart.has(op)) });
          result.background = await encodeCanvas(canvas);
          canvas.width = canvas.height = 0;
        } else result.images = await drawFigures(page, content, figures, OPS, rotation, scans, MAX_IMAGE_SCALE);
      }
      for (const canvas of scans.values()) canvas.width = canvas.height = 0;
      layout.content = { ...content, glyphs: mode.images === "none" ? content.glyphs : [], list: { fnArray: [], argsArray: [] } };
      return result;
    } finally {
      page.cleanup();
    }
  }

  try {
    // One by one until a scan turns up: it decides the languages. From then on several at the same time.
    await inLanes(pdf.numPages, () => session?.lanes ?? 1, async (number) => {
      opts.signal?.throwIfAborted();
      if (!session) report();
      const page = await readPage(number);
      pages[number - 1] = page;
      done++;
      report({ ocr: page.ocr });
    });
    for (const page of pages) if (page.ocr) ocrPages.push(page.number);
  } finally {
    over = true;
    if (!opts.session) (session as OcrSession | null)?.terminate();
    void pdf.destroy();
  }
  return { pages, ocrPages, ocrLanguages: ocrPages.length ? languages : [] };
}

/** "1-3, 5" from [1, 2, 3, 5]. */
export function formatPageList(pages: number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
    parts.push(j > i ? `${pages[i]}-${pages[j]}` : `${pages[i]}`);
    i = j;
  }
  return parts.join(", ");
}
