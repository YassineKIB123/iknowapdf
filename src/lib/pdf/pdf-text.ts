/**
 * Reads a PDF's text as positioned lines and rebuilds paragraphs, for PDF to Word, Text and Excel.
 *
 * - Glyphs drawn one by one are joined into words by their spacing, not with a space each.
 * - Right-to-left lines (Arabic, Hebrew) are put back into reading order and flagged RTL.
 * - Pages whose text layer is gibberish (fonts without a Unicode map) or that are only an image
 *   (scans) are read with OCR in the browser instead.
 */
import { loadPdfJs } from "./pdf-utils";
import { getPageGraphics, type PdfBox, type PdfRule } from "./pdf-page-graphics";
import { isGarbledTextLayer } from "./text-quality";
import type { OcrLanguage, OcrLine, OcrSession } from "@/lib/ocr/ocr";

/* eslint-disable @typescript-eslint/no-explicit-any -- pdf.js is loaded as an untyped global script. */

export interface PdfLine {
  /** Text in reading (logical) order. */
  text: string;
  /** Left edge, baseline and width in PDF points, top-left origin. */
  x: number;
  baseline: number;
  width: number;
  /** Font size in points. */
  size: number;
  rtl: boolean;
  bold: boolean;
  /** Pieces separated by gaps wider than a space (table cells), left to right. */
  cells: string[];
  /** The line has a very wide gap (table row or side-by-side columns): never merge it. */
  hasWideGap: boolean;
  /** Tesseract paragraph index when this line came from OCR. */
  ocrParagraph?: number;
  runs?: PdfTextRun[];
}

interface PdfTextRun {
  text: string;
  size: number;
  bold: boolean;
  italic: boolean;
}

export interface PdfImageRegion extends PdfBox {
  data: Uint8Array;
}

export interface PdfPageText {
  pageNumber: number;
  width: number;
  height: number;
  lines: PdfLine[];
  images?: PdfImageRegion[];
  rules?: PdfRule[];
}

export interface PdfParagraph {
  text: string;
  size: number;
  rtl: boolean;
  bold: boolean;
  heading: boolean;
  align: "start" | "center";
  ocr: boolean;
  runs?: PdfTextRun[];
}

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
  onProgress?: (p: ReadPdfProgress) => void;
  wordLayout?: boolean;
  tableLayout?: boolean;
}

export interface ReadPdfResult {
  pages: PdfPageText[];
  /** 1-based numbers of the pages that were read with OCR. */
  ocrPages: number[];
  ocrLanguages: OcrLanguage[];
}

const RTL_CHARS = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const RTL_CHARS_G = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/g;
const LTR_CHARS_G = /[A-Za-z\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF\u0900-\u097F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/g;
/** pdf.js renders at 72 dpi; 3x gives ~216 dpi, enough for Tesseract. */
const OCR_RENDER_SCALE = 3;
/** A page with fewer letters than this and an image on it is treated as a scan. */
const SCANNED_PAGE_MAX_CHARS = 15;

function countMatches(text: string, re: RegExp): number {
  return (text.match(re) || []).length;
}

function isRtlText(text: string): boolean {
  return countMatches(text, RTL_CHARS_G) > countMatches(text, LTR_CHARS_G);
}

// ------------------------------------------------------------------
// Text layer -> lines
// ------------------------------------------------------------------

interface Glyph {
  str: string;
  x: number;
  baseline: number;
  width: number;
  size: number;
  bold: boolean;
  italic: boolean;
}

type Dir = "r" | "l" | "n";

function classify(str: string): Dir {
  if (RTL_CHARS.test(str)) return "r";
  if (/[\p{L}\p{N}]/u.test(str)) return "l";
  return "n";
}

/**
 * Puts visually ordered pieces (left to right on the page) into reading order.
 * Each piece's own text is already in reading order (pdf.js handles that); what is wrong is the
 * order of the pieces inside right-to-left runs.
 */
function visualToLogical<T extends { text: string }>(pieces: T[], rtlLine: boolean): T[] {
  const dirs = pieces.map((piece) => classify(piece.text));
  // Neutral pieces (spaces, punctuation) take the direction of their neighbours when both agree.
  for (let i = 0; i < dirs.length; i++) {
    if (dirs[i] !== "n") continue;
    let before: Dir = "n";
    for (let j = i - 1; j >= 0 && before === "n"; j--) before = dirs[j];
    let after: Dir = "n";
    for (let j = i + 1; j < dirs.length && after === "n"; j++) after = dirs[j];
    dirs[i] = before === after && before !== "n" ? before : rtlLine ? "r" : "l";
  }
  const runs: { dir: Dir; pieces: T[] }[] = [];
  pieces.forEach((p, i) => {
    const last = runs[runs.length - 1];
    if (last && last.dir === dirs[i]) last.pieces.push(p);
    else runs.push({ dir: dirs[i], pieces: [p] });
  });
  if (rtlLine) runs.reverse();
  return runs.flatMap((r) => r.dir === "r" ? r.pieces.reverse() : r.pieces);
}

/**
 * Collapses whitespace and turns Arabic presentation forms (the shaped glyph codes many PDFs
 * store, such as U+FEDF) back into normal letters, so the text can be searched and edited.
 */
function collapseSpaces(text: string): string {
  return text
    .replace(/[\uFB50-\uFDFF\uFE70-\uFEFC]+/g, (s) => s.normalize("NFKC"))
    .replace(/\s+/g, " ");
}

function styleRuns(pieces: PdfTextRun[]): PdfTextRun[] {
  const runs: PdfTextRun[] = [];
  for (const piece of pieces) {
    const prev = runs[runs.length - 1];
    let text = collapseSpaces(piece.text);
    if (!prev || prev.text.endsWith(" ")) text = text.trimStart();
    if (!text) continue;
    if (prev && prev.bold === piece.bold && prev.italic === piece.italic && prev.size === piece.size) {
      prev.text += text;
    } else {
      runs.push({ ...piece, text });
    }
  }
  const last = runs[runs.length - 1];
  if (last) {
    last.text = last.text.trimEnd();
    if (!last.text) runs.pop();
  }
  return runs;
}

/** Builds one line from glyphs that share a baseline. */
function glyphsToLine(glyphs: Glyph[], wordLayout: boolean): PdfLine | null {
  glyphs.sort((a, b) => a.x - b.x);
  const size = glyphs.reduce((m, g) => Math.max(m, g.size), 0) || 10;
  // Visual pieces with explicit spaces, split into cells at gaps wider than a normal space.
  const cells: PdfTextRun[][] = [[]];
  const wideAfter: boolean[] = []; // per cell boundary: gap wide enough to keep visible in text
  let prev: Glyph | null = null;
  for (const g of glyphs) {
    if (prev) {
      const gap = g.x - (prev.x + prev.width);
      const s = Math.max(prev.size, g.size);
      if (gap > s * 0.6) {
        cells.push([]);
        wideAfter.push(gap > s * 1.5);
      } else if (gap > s * 0.15 && !/\s$/.test(prev.str) && !/^\s/.test(g.str)) {
        cells[cells.length - 1].push({ text: " ", size: prev.size, bold: prev.bold, italic: prev.italic });
      }
    }
    cells[cells.length - 1].push({ text: g.str, size: g.size, bold: g.bold, italic: g.italic });
    prev = g;
  }
  const visual = glyphs.map((g) => g.str).join("");
  const rtl = isRtlText(visual);
  const logicalCells = cells.map((cell) => visualToLogical(cell, rtl));
  const cellTexts = logicalCells.map((cell) => collapseSpaces(cell.map((piece) => piece.text).join("")).trim());
  if (cellTexts.every((c) => !c)) return null;
  // Reading order: right to left for RTL lines. Wide gaps stay visible as four spaces.
  const order = cellTexts.map((_, i) => i);
  if (rtl) order.reverse();
  let text = "";
  const runs: PdfTextRun[] = [];
  order.forEach((ci) => {
    if (!cellTexts[ci]) return;
    if (text) {
      const boundary = rtl ? ci : ci - 1; // boundary index between this cell and the previous one read
      text += wideAfter[boundary] ? "    " : " ";
      if (wordLayout) runs.push({ text: " ", size, bold: false, italic: false });
    }
    text += cellTexts[ci];
    if (wordLayout) runs.push(...styleRuns(logicalCells[ci]));
  });
  const boldChars = glyphs.reduce((n, g) => n + (g.bold ? g.str.length : 0), 0);
  const first = glyphs[0];
  const last = glyphs[glyphs.length - 1];
  return {
    text,
    x: first.x,
    baseline: glyphs.reduce((m, g) => m + g.baseline, 0) / glyphs.length,
    width: last.x + last.width - first.x,
    size,
    rtl,
    bold: boldChars > visual.length / 2,
    cells: cellTexts.filter(Boolean),
    hasWideGap: wideAfter.some(Boolean),
    runs: wordLayout ? runs : undefined,
  };
}

/**
 * Groups pdf.js text items into lines, top to bottom.
 * `vpTransform` is the scale-1 viewport transform; `Util` is pdfjsLib.Util.
 */
export function textItemsToLines(
  items: any[],
  vpTransform: number[],
  Util: { transform: (a: number[], b: number[]) => number[] },
  fontNames: Map<string, string> = new Map(),
  wordLayout = false
): PdfLine[] {
  const glyphs: Glyph[] = [];
  for (const item of items) {
    if (typeof item.str !== "string" || !item.transform) continue;
    if (item.str === "") continue; // EOL markers and glyphs without a character
    const m = Util.transform(vpTransform, item.transform);
    const size = Math.hypot(m[2], m[3]) || Math.hypot(m[0], m[1]) || 10;
    const width = Math.abs(item.width || 0);
    // PDF.js adds a synthetic space as wide as the gutter between text blocks.
    if (wordLayout && width > size * 0.85 && /^\s+$/.test(item.str)) continue;
    const fontName = fontNames.get(item.fontName) || "";
    glyphs.push({
      str: item.str,
      x: m[4],
      baseline: m[5],
      width,
      size,
      bold: /bold|black|heavy|semibold|demi/i.test(fontName),
      italic: /italic|oblique|slanted/i.test(fontName),
    });
  }
  glyphs.sort((a, b) => a.baseline - b.baseline || a.x - b.x);

  const lines: PdfLine[] = [];
  let group: Glyph[] = [];
  let groupBaseline = 0;
  let groupSize = 0;
  const flush = () => {
    if (group.length === 0) return;
    const addLine = (segment: Glyph[]) => {
      const line = glyphsToLine(segment, wordLayout);
      if (line) lines.push(line);
    };
    if (wordLayout) {
      group.sort((a, b) => a.x - b.x);
      let start = 0;
      let right = group[0].x + group[0].width;
      for (let i = 1; i < group.length; i++) {
        const glyph = group[i];
        if (glyph.x - right > Math.max(glyph.size, group[i - 1].size) * 1.5) {
          addLine(group.slice(start, i));
          start = i;
        }
        right = Math.max(right, glyph.x + glyph.width);
      }
      addLine(group.slice(start));
    } else {
      addLine(group);
    }
    group = [];
  };
  for (const g of glyphs) {
    if (group.length > 0 && Math.abs(g.baseline - groupBaseline) > Math.min(g.size, groupSize) * 0.45) flush();
    if (group.length === 0) {
      groupBaseline = g.baseline;
      groupSize = g.size;
    }
    if (!/^\s+$/.test(g.str) || group.length > 0) group.push(g);
  }
  flush();
  return lines;
}

// ------------------------------------------------------------------
// OCR lines -> lines
// ------------------------------------------------------------------

function ocrLinesToLines(ocrLines: OcrLine[], pxPerPt: number, x = 0, y = 0, paragraphOffset = 0): PdfLine[] {
  return ocrLines.map((l) => {
    const size = l.rowHeight ? l.rowHeight / 0.93 / pxPerPt : (l.y1 - l.y0) / 1.2 / pxPerPt;
    return {
      text: l.text,
      x: x + l.x0 / pxPerPt,
      baseline: y + l.y1 / pxPerPt,
      width: (l.x1 - l.x0) / pxPerPt,
      size: Math.min(72, Math.max(6, size)),
      rtl: isRtlText(l.text),
      bold: false,
      cells: [l.text],
      hasWideGap: false,
      ocrParagraph: paragraphOffset + l.paragraph,
    };
  });
}

// ------------------------------------------------------------------
// Lines -> paragraphs
// ------------------------------------------------------------------

function bodyFontSize(lines: PdfLine[]): number {
  const weight = new Map<number, number>();
  for (const l of lines) {
    const key = Math.round(l.size * 2) / 2;
    weight.set(key, (weight.get(key) || 0) + l.text.length);
  }
  let best = 11;
  let bestWeight = -1;
  for (const [size, w] of weight) {
    if (w > bestWeight) {
      best = size;
      bestWeight = w;
    }
  }
  return best;
}

function joinsHyphen(a: string, b: string, rtl: boolean): boolean {
  // "docu-" + "ment" -> "document" (left-to-right scripts only).
  return !rtl && /\p{L}-$/u.test(a) && /^\p{Ll}/u.test(b);
}

/** Rebuilds paragraphs from one page's lines. */
export function buildParagraphs(page: PdfPageText, bodySize = bodyFontSize(page.lines)): PdfParagraph[] {
  const lines = page.lines;
  if (lines.length === 0) return [];
  const wide = lines.filter((l) => l.text.length > 1);
  const left = Math.min(...(wide.length ? wide : lines).map((l) => l.x));
  const right = Math.max(...(wide.length ? wide : lines).map((l) => l.x + l.width));
  const span = Math.max(1, right - left);
  const mid = (left + right) / 2;

  const isCentered = (l: PdfLine) =>
    l.width < span * 0.85 && Math.abs(l.x + l.width / 2 - mid) < span * 0.03 && l.x - left > span * 0.08;

  const startsNewParagraph = (prev: PdfLine, line: PdfLine): boolean => {
    if (line.ocrParagraph !== undefined || prev.ocrParagraph !== undefined) {
      return line.ocrParagraph !== prev.ocrParagraph || line.rtl !== prev.rtl;
    }
    if (line.rtl !== prev.rtl) return true;
    if (line.hasWideGap || prev.hasWideGap) return true; // table rows and columns stay apart
    if (Math.abs(line.size - prev.size) > Math.max(line.size, prev.size) * 0.15) return true;
    if (line.bold !== prev.bold) return true;
    const gap = line.baseline - prev.baseline;
    if (gap <= 0 || gap > Math.max(line.size, prev.size) * 1.75) return true;
    // A previous line that stops well short of the next one ends its paragraph.
    const slack = Math.max(prev.width, line.width) * 0.12;
    if (prev.rtl ? prev.x > line.x + slack : prev.x + prev.width < line.x + line.width - slack) return true;
    // An indented first line starts a new one.
    if (prev.rtl ? line.x + line.width < prev.x + prev.width - line.size : line.x > prev.x + line.size) return true;
    return false;
  };

  const groups: PdfLine[][] = [];
  lines.forEach((line, i) => {
    if (i === 0 || startsNewParagraph(lines[i - 1], line)) groups.push([line]);
    else groups[groups.length - 1].push(line);
  });

  return groups.map((g) => {
    const rtl = g.filter((l) => l.rtl).length > g.length / 2;
    const runs = g[0].runs?.map((run) => ({ ...run }));
    let text = g[0].text;
    for (const line of g.slice(1)) {
      const dehyphenate = joinsHyphen(text, line.text, rtl);
      text = (dehyphenate ? text.slice(0, -1) : text + " ") + line.text;
      const last = runs?.[runs.length - 1];
      if (last && line.runs) {
        last.text = dehyphenate ? last.text.slice(0, -1) : last.text + " ";
        runs.push(...line.runs.map((run) => ({ ...run })));
      }
    }
    const size = g.reduce((m, l) => m + l.size, 0) / g.length;
    const ocr = g[0].ocrParagraph !== undefined;
    return {
      text,
      size,
      rtl,
      bold: g.every((l) => l.bold),
      // OCR line heights are too noisy to tell headings from body text.
      heading: !ocr && size >= bodySize * 1.18 && text.length < 200,
      ocr,
      runs,
      // Justified blocks share a left edge; centered lines don't (unless there is only one).
      align:
        g.every(isCentered) && (g.length === 1 || Math.max(...g.map((l) => l.x)) - Math.min(...g.map((l) => l.x)) > size * 0.5)
          ? "center"
          : "start",
    };
  });
}

/** Most common font size across every page, for heading detection. */
export function documentBodySize(pages: PdfPageText[]): number {
  return bodyFontSize(pages.flatMap((page) => page.lines.filter((line) => line.ocrParagraph === undefined)));
}

// ------------------------------------------------------------------
// OCR language guess
// ------------------------------------------------------------------

const NAV_LANGS: Record<string, OcrLanguage> = {
  ar: "ara", ru: "rus", hi: "hin", zh: "chi_sim", fr: "fra", es: "spa", de: "deu", pt: "por", it: "ita",
};

/** Picks up to three OCR languages from the page's leaked characters, font names and the browser. */
export function guessOcrLanguages(hintText: string, fontNames: string[]): OcrLanguage[] {
  const out: OcrLanguage[] = [];
  const add = (l: OcrLanguage) => {
    if (!out.includes(l) && out.length < 3) out.push(l);
  };
  const names = fontNames.join(" ");
  if (/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(hintText) ||
      /arab|naskh|nastaliq|kufi|farsi|persian|urdu|amiri|scheherazade|lotus|mitra|nazanin|yagut|sakkal/i.test(names)) {
    add("ara");
  }
  if (/[\u0900-\u097F]/.test(hintText) || /deva|hindi|kruti|mangal|chanakya|devlys|kokila|aparajita|utsaah/i.test(names)) {
    add("hin");
  }
  if (/[\u0400-\u04FF]/.test(hintText) || /cyr|russian/i.test(names)) add("rus");
  if (/[\u4E00-\u9FFF]/.test(hintText) || /simsun|simhei|adobesong|stsong|kaiti|fangsong|yahei|dengxian|stheiti|gb2312|gbk/i.test(names)) {
    add("chi_sim");
  }
  add("eng");
  if (typeof navigator !== "undefined") {
    for (const tag of navigator.languages || [navigator.language]) {
      const l = NAV_LANGS[(tag || "").slice(0, 2).toLowerCase()];
      if (l) add(l);
    }
  }
  return out;
}

// ------------------------------------------------------------------
// Reader
// ------------------------------------------------------------------

export async function renderPdfRegion(page: any, region: PdfBox, maxScale = OCR_RENDER_SCALE) {
  const { x, y, width, height } = region;
  const scale = Math.min(maxScale, 4200 / Math.max(width, height), Math.sqrt(8_000_000 / (width * height)));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Your browser couldn't create an image canvas.");
  try {
    await page.render({ canvasContext: ctx, viewport, transform: [1, 0, 0, 1, -x * scale, -y * scale] }).promise;
    return canvas;
  } catch (error) {
    canvas.width = canvas.height = 0;
    throw error;
  }
}

function overlapsText(region: PdfBox, line: PdfLine) {
  const overlapX = Math.min(region.x + region.width, line.x + line.width) - Math.max(region.x, line.x);
  const overlapY = Math.min(region.y + region.height, line.baseline) - Math.max(region.y, line.baseline - line.size);
  return overlapX > 0.65 * line.width && overlapY > 0.4 * line.size;
}

function hasScanText(lines: PdfLine[], confidence: number) {
  // A single label or caption is weak evidence that an illustration is a scan.
  return confidence >= 55 && lines.filter((line) => countMatches(line.text, /[\p{L}\p{N}]/gu) >= 6).length >= 2;
}

function hasArtworkOutsideText(canvas: HTMLCanvasElement, region: PdfBox, lines: PdfLine[]) {
  const sample = document.createElement("canvas");
  const size = 48;
  sample.width = sample.height = size;
  const context = sample.getContext("2d");
  if (!context) return true;
  context.drawImage(canvas, 0, 0, size, size);
  const { data } = context.getImageData(0, 0, size, size);
  let foreground = 0;
  let artwork = 0;
  for (let i = 0; i < size * size; i++) {
    const offset = i * 4;
    const low = Math.min(data[offset], data[offset + 1], data[offset + 2]);
    const high = Math.max(data[offset], data[offset + 1], data[offset + 2]);
    if (data[offset + 3] < 128 || (low >= 200 && high - low < 40)) continue;
    foreground++;
    const x = region.x + (i % size + 0.5) * region.width / size;
    const y = region.y + (Math.floor(i / size) + 0.5) * region.height / size;
    const insideText = lines.some((line) => x >= line.x - 3 && x <= line.x + line.width + 3 &&
      y >= line.baseline - line.size * 1.3 && y <= line.baseline + line.size * 0.3);
    if (!insideText) artwork++;
  }
  return artwork > Math.max(size * size * 0.035, foreground * 0.4);
}

async function saveImageRegion(canvas: HTMLCanvasElement, region: PdfBox): Promise<PdfImageRegion | undefined> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  return blob ? { ...region, data: new Uint8Array(await blob.arrayBuffer()) } : undefined;
}

export async function readPdfText(file: File, opts: ReadPdfOptions = {}): Promise<ReadPdfResult> {
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
  const OPS = pdfjs.OPS || {};
  const imageOps = new Set(
    [OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintJpegXObject,
      OPS.paintImageXObjectRepeat, OPS.paintInlineImageXObjectGroup, OPS.paintImageMaskXObjectGroup]
      .filter((n) => typeof n === "number")
  );

  const pages: PdfPageText[] = [];
  const ocrPages: number[] = [];
  let languages: OcrLanguage[] = opts.ocrLanguages?.length ? [...opts.ocrLanguages] : [];
  let session: OcrSession | null = null;
  let currentPage = 0;

  async function readRegion(canvas: HTMLCanvasElement, region: PdfBox, languageHints: string, fontNames: string[], paragraphOffset = 0) {
    if (languages.length === 0) languages = guessOcrLanguages(languageHints, fontNames);
    const { createOcrSession, toOcrCanvas } = await import("@/lib/ocr/ocr");
    session ??= createOcrSession(languages, (progress) =>
      opts.onProgress?.({ page: currentPage, pageCount: pdf.numPages, ocr: true, ocrLoading: progress })
    );
    opts.onProgress?.({ page: currentPage, pageCount: pdf.numPages, ocr: true });
    const ocrCanvas = toOcrCanvas(canvas, canvas.width, canvas.height);
    try {
      const { lines, confidence } = await session.readLines(ocrCanvas);
      return {
        lines: ocrLinesToLines(lines, ocrCanvas.width / region.width, region.x, region.y, paragraphOffset),
        confidence,
      };
    } finally {
      ocrCanvas.width = ocrCanvas.height = 0;
    }
  }

  try {
    for (let p = 1; p <= pdf.numPages; p++) {
      currentPage = p;
      opts.onProgress?.({ page: p, pageCount: pdf.numPages, ocr: false });
      const page = await pdf.getPage(p);
      try {
        const vp = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        const items: any[] = (content.items || []).filter((i: any) => typeof i.str === "string");

        // The operator list loads the fonts (names give bold and legacy-font hints) and shows images.
        const fontNames = new Map<string, string>();
        let hasImages = false;
        let graphics: ReturnType<typeof getPageGraphics> | undefined;
        try {
          const ops = await page.getOperatorList();
          hasImages = ops.fnArray.some((fn: number) => imageOps.has(fn));
          for (const id of new Set(items.map((i) => i.fontName))) {
            if (id && page.commonObjs.has(id)) {
              const font = page.commonObjs.get(id);
              if (font?.name) fontNames.set(id, String(font.name));
            }
          }
          if (opts.wordLayout || opts.tableLayout) graphics = getPageGraphics(ops, vp, pdfjs);
        } catch {
          // Fonts or images unavailable: decide from the text alone.
        }

        const letters = items.reduce((n, i) => n + countMatches(i.str, /[\p{L}\p{N}]/gu), 0);
        const garbled = isGarbledTextLayer(items, fontNames);
        const scanned = letters < (opts.wordLayout ? 1 : SCANNED_PAGE_MAX_CHARS) && hasImages;
        const needsFullOcr = garbled || scanned;
        const hints = () => items.map((i) => i.str).join(" ");
        const names = [...fontNames.values()];
        const bounds: PdfBox = { x: 0, y: 0, width: vp.width, height: vp.height };
        let lines: PdfLine[];
        let fullOcrConfidence = 0;
        let didOcr = needsFullOcr;
        const images: PdfImageRegion[] = [];

        if (needsFullOcr) {
          const rendered = await renderPdfRegion(page, bounds);
          try {
            const result = await readRegion(rendered, bounds, hints(), names);
            lines = result.lines;
            fullOcrConfidence = result.confidence;
          } finally {
            rendered.width = rendered.height = 0;
          }
        } else {
          lines = textItemsToLines(items, vp.transform, pdfjs.Util, fontNames, opts.wordLayout || opts.tableLayout);
        }

        if (opts.wordLayout && graphics?.images.length) {
          let paragraphOffset = 0;
          const seen = new Set<string>();
          for (const image of graphics.images) {
            const key = [image.x, image.y, image.width, image.height].map(Math.round).join(",");
            if (seen.has(key)) continue;
            seen.add(key);
            const largeImage = image.width >= vp.width * 0.5 && image.height >= vp.height * 0.12 &&
              image.width * image.height >= vp.width * vp.height * 0.1;
            const readImageText = !needsFullOcr && largeImage;
            const canvas = await renderPdfRegion(page, image, readImageText ? OCR_RENDER_SCALE : 2);
            try {
              if (needsFullOcr && largeImage) {
                const scannedLines = lines.filter((line) => overlapsText(image, line));
                if (hasScanText(scannedLines, fullOcrConfidence) && !hasArtworkOutsideText(canvas, image, scannedLines)) continue;
              }
              if (readImageText) {
                const result = await readRegion(canvas, image, hints(), names, paragraphOffset);
                const recognized = result.lines.filter((line) => countMatches(line.text, /[\p{L}\p{N}]/gu) >= 3);
                if (hasScanText(recognized, result.confidence) && !hasArtworkOutsideText(canvas, image, recognized)) {
                  const added = recognized.filter((line) => !lines.some((existing) =>
                    overlapsText({ x: existing.x - 2, y: existing.baseline - existing.size - 2,
                      width: existing.width + 4, height: existing.size + 5 }, line)
                  ));
                  for (const line of recognized) paragraphOffset = Math.max(paragraphOffset, (line.ocrParagraph ?? 0) + 1);
                  lines.push(...added);
                  didOcr ||= added.length > 0;
                  continue;
                }
              }
              const saved = await saveImageRegion(canvas, image);
              if (saved) images.push(saved);
            } finally {
              canvas.width = canvas.height = 0;
            }
          }
        }

        if (didOcr) ocrPages.push(p);
        pages.push({
          pageNumber: p,
          width: vp.width,
          height: vp.height,
          lines,
          images,
          rules: graphics?.rules,
        });
      } finally {
        page.cleanup();
      }
    }
  } finally {
    const s = session as OcrSession | null;
    if (s) await s.terminate();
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
