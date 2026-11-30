/**
 * Reads a PDF's text as positioned lines and rebuilds paragraphs, for PDF to Word, Text and Excel.
 *
 * - Glyphs drawn one by one are joined into words by their spacing, not with a space each.
 * - Right-to-left lines (Arabic, Hebrew) are put back into reading order and flagged RTL.
 * - Pages whose text layer is gibberish (fonts without a Unicode map) or that are only an image
 *   (scans) are read with OCR in the browser instead.
 */
import { loadPdfJs } from "./pdf-utils";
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
  /** Tesseract paragraph index (OCR pages only). */
  ocrParagraph?: number;
}

export interface PdfPageText {
  pageNumber: number;
  width: number;
  height: number;
  source: "text" | "ocr";
  lines: PdfLine[];
}

export interface PdfParagraph {
  text: string;
  size: number;
  rtl: boolean;
  bold: boolean;
  heading: boolean;
  align: "start" | "center";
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
function visualToLogical(pieces: string[], rtlLine: boolean): string {
  const dirs = pieces.map(classify);
  // Neutral pieces (spaces, punctuation) take the direction of their neighbours when both agree.
  for (let i = 0; i < dirs.length; i++) {
    if (dirs[i] !== "n") continue;
    let before: Dir = "n";
    for (let j = i - 1; j >= 0 && before === "n"; j--) before = dirs[j];
    let after: Dir = "n";
    for (let j = i + 1; j < dirs.length && after === "n"; j++) after = classify(pieces[j]);
    dirs[i] = before === after && before !== "n" ? before : rtlLine ? "r" : "l";
  }
  const runs: { dir: Dir; pieces: string[] }[] = [];
  pieces.forEach((p, i) => {
    const last = runs[runs.length - 1];
    if (last && last.dir === dirs[i]) last.pieces.push(p);
    else runs.push({ dir: dirs[i], pieces: [p] });
  });
  if (rtlLine) runs.reverse();
  return runs.map((r) => (r.dir === "r" ? [...r.pieces].reverse() : r.pieces).join("")).join("");
}

/**
 * Collapses whitespace and turns Arabic presentation forms (the shaped glyph codes many PDFs
 * store, such as U+FEDF) back into normal letters, so the text can be searched and edited.
 */
function tidySpaces(text: string): string {
  return text
    .replace(/[\uFB50-\uFDFF\uFE70-\uFEFC]+/g, (s) => s.normalize("NFKC"))
    .replace(/\s+/g, " ")
    .trim();
}

/** Builds one line from glyphs that share a baseline. */
function glyphsToLine(glyphs: Glyph[]): PdfLine | null {
  glyphs.sort((a, b) => a.x - b.x);
  const size = glyphs.reduce((m, g) => Math.max(m, g.size), 0) || 10;
  // Visual pieces with explicit spaces, split into cells at gaps wider than a normal space.
  const cells: string[][] = [[]];
  const wideAfter: boolean[] = []; // per cell boundary: gap wide enough to keep visible in text
  let prev: Glyph | null = null;
  for (const g of glyphs) {
    if (prev) {
      const gap = g.x - (prev.x + prev.width);
      const s = Math.max(prev.size, g.size);
      if (gap > s * 0.6) {
        cells.push([]);
        wideAfter.push(gap > s * 1.5);
      } else if (gap > s * 0.15 && !/\s$/.test(prev.str) && !/^\s/.test(g.str)) cells[cells.length - 1].push(" ");
    }
    cells[cells.length - 1].push(g.str);
    prev = g;
  }
  const visual = glyphs.map((g) => g.str).join("");
  const rtl = isRtlText(visual);
  const cellTexts = cells.map((c) => tidySpaces(visualToLogical(c, rtl)));
  if (cellTexts.every((c) => !c)) return null;
  // Reading order: right to left for RTL lines. Wide gaps stay visible as four spaces.
  const order = cellTexts.map((_, i) => i);
  if (rtl) order.reverse();
  let text = "";
  order.forEach((ci, k) => {
    if (!cellTexts[ci]) return;
    if (text) {
      const boundary = rtl ? ci : ci - 1; // boundary index between this cell and the previous one read
      text += wideAfter[boundary] ? "    " : " ";
    }
    text += cellTexts[ci];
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
  fontNames: Map<string, string> = new Map()
): PdfLine[] {
  const glyphs: Glyph[] = [];
  for (const item of items) {
    if (typeof item.str !== "string" || !item.transform) continue;
    if (item.str === "") continue; // EOL markers and glyphs without a character
    const m = Util.transform(vpTransform, item.transform);
    const size = Math.hypot(m[2], m[3]) || Math.hypot(m[0], m[1]) || 10;
    glyphs.push({
      str: item.str,
      x: m[4],
      baseline: m[5],
      width: Math.abs(item.width || 0),
      size,
      bold: /bold|black|heavy|semibold|demi/i.test(fontNames.get(item.fontName) || ""),
    });
  }
  glyphs.sort((a, b) => a.baseline - b.baseline || a.x - b.x);

  const lines: PdfLine[] = [];
  let group: Glyph[] = [];
  let groupBaseline = 0;
  let groupSize = 0;
  const flush = () => {
    if (group.length === 0) return;
    const line = glyphsToLine(group);
    if (line) lines.push(line);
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

function ocrLinesToLines(ocrLines: OcrLine[], pxPerPt: number): PdfLine[] {
  return ocrLines.map((l) => {
    const size = l.rowHeight ? l.rowHeight / 0.93 / pxPerPt : (l.y1 - l.y0) / 1.2 / pxPerPt;
    return {
      text: l.text,
      x: l.x0 / pxPerPt,
      baseline: l.y1 / pxPerPt,
      width: (l.x1 - l.x0) / pxPerPt,
      size: Math.min(72, Math.max(6, size)),
      rtl: isRtlText(l.text),
      bold: false,
      cells: [l.text],
      hasWideGap: false,
      ocrParagraph: l.paragraph,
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

function joinLines(a: string, b: string, rtl: boolean): string {
  // "docu-" + "ment" -> "document" (left-to-right scripts only).
  if (!rtl && /\p{L}-$/u.test(a) && /^\p{Ll}/u.test(b)) return a.slice(0, -1) + b;
  return `${a} ${b}`;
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
    if (page.source === "ocr") return line.ocrParagraph !== prev.ocrParagraph || line.rtl !== prev.rtl;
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
    const text = g.slice(1).reduce((acc, l) => joinLines(acc, l.text, rtl), g[0].text);
    const size = g.reduce((m, l) => m + l.size, 0) / g.length;
    return {
      text,
      size,
      rtl,
      bold: g.every((l) => l.bold),
      // OCR line heights are too noisy to tell headings from body text.
      heading: page.source === "text" && size >= bodySize * 1.18 && text.length < 200,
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
  return bodyFontSize(pages.filter((p) => p.source === "text").flatMap((p) => p.lines));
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

export async function readPdfText(file: File, opts: ReadPdfOptions = {}): Promise<ReadPdfResult> {
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
  const OPS = pdfjs.OPS || {};
  const imageOps = new Set(
    [OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintJpegXObject]
      .filter((n) => typeof n === "number")
  );

  const pages: PdfPageText[] = [];
  const ocrPages: number[] = [];
  let languages: OcrLanguage[] = opts.ocrLanguages?.length ? [...opts.ocrLanguages] : [];
  let session: OcrSession | null = null;
  let currentPage = 0;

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
        try {
          const ops = await page.getOperatorList();
          hasImages = ops.fnArray.some((fn: number) => imageOps.has(fn));
          for (const id of new Set(items.map((i) => i.fontName))) {
            if (id && page.commonObjs.has(id)) {
              const font = page.commonObjs.get(id);
              if (font?.name) fontNames.set(id, String(font.name));
            }
          }
        } catch {
          // Fonts or images unavailable: decide from the text alone.
        }

        const letters = items.reduce((n, i) => n + countMatches(i.str, /[\p{L}\p{N}]/gu), 0);
        const garbled = isGarbledTextLayer(items, fontNames);
        const scanned = letters < SCANNED_PAGE_MAX_CHARS && hasImages;

        if (!garbled && !scanned) {
          pages.push({
            pageNumber: p,
            width: vp.width,
            height: vp.height,
            source: "text",
            lines: textItemsToLines(items, vp.transform, pdfjs.Util, fontNames),
          });
          continue;
        }

        if (languages.length === 0) {
          languages = guessOcrLanguages(items.map((i) => i.str).join(" "), [...fontNames.values()]);
        }
        if (!session) {
          const { createOcrSession } = await import("@/lib/ocr/ocr");
          const langs = languages;
          session = createOcrSession(langs, (progress) =>
            opts.onProgress?.({ page: currentPage, pageCount: pdf.numPages, ocr: true, ocrLoading: progress })
          );
        }
        opts.onProgress?.({ page: p, pageCount: pdf.numPages, ocr: true });

        const { toOcrCanvas } = await import("@/lib/ocr/ocr");
        const renderVp = page.getViewport({ scale: OCR_RENDER_SCALE });
        const rendered = document.createElement("canvas");
        rendered.width = Math.round(renderVp.width);
        rendered.height = Math.round(renderVp.height);
        const ctx = rendered.getContext("2d");
        if (!ctx) throw new Error("Your browser couldn't create an image canvas.");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, rendered.width, rendered.height);
        await page.render({ canvasContext: ctx, viewport: renderVp }).promise;
        const canvas = toOcrCanvas(rendered, rendered.width, rendered.height);
        rendered.width = rendered.height = 0;
        const { lines } = await session.readLines(canvas);
        const pxPerPt = canvas.width / vp.width;
        canvas.width = canvas.height = 0;

        ocrPages.push(p);
        pages.push({
          pageNumber: p,
          width: vp.width,
          height: vp.height,
          source: "ocr",
          lines: ocrLinesToLines(lines, pxPerPt),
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
