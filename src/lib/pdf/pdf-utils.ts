import { rememberResult } from "@/lib/handoff";
import { consumePendingDownload } from "@/lib/quota/usage-quota";
import type { PDFDocument } from "pdf-lib";

// pdf-lib (~170KB gz) is loaded on demand inside each operation so that light helpers
// (downloadBlob, loadPdfJs, parsePageRangeString, ...) never pull it into the initial bundle.
const loadPdfLib = () => import("pdf-lib");

declare global {
  interface Window {
    pdfjsLib?: any;
  }
}

/**
 * Options for every `pdfjs.getDocument` call. Without the character maps and the 14 standard fonts,
 * PDFs that don't embed their fonts (many Chinese, Japanese and Korean files) lose text everywhere.
 */
export const PDFJS_DOC_OPTIONS = {
  isEvalSupported: false,
  cMapUrl: "/pdfjs/cmaps/",
  cMapPacked: true,
  standardFontDataUrl: "/pdfjs/standard_fonts/",
};

let _pdfJsPromise: Promise<any> | null = null;

/**
 * Reliable singleton loader for PDF.js in browser memory (eliminates setTimeout race conditions).
 */
export async function loadPdfJs(): Promise<any> {
  if (typeof window === "undefined") {
    throw new Error("PDF rendering requires a browser environment.");
  }
  if (window.pdfjsLib) {
    return window.pdfjsLib;
  }
  if (_pdfJsPromise) {
    return _pdfJsPromise;
  }

  _pdfJsPromise = new Promise((resolve, reject) => {
    // Raise the number when a file in public/pdfjs changes, here and in public/sw.js: browsers keep both for a week.
    const CDN_SCRIPT = "/pdfjs/pdf.min.js?v=2";
    const CDN_WORKER = "/pdfjs/pdf.worker.min.js?v=2";

    const existing = document.querySelector(`script[src="${CDN_SCRIPT}"]`);
    if (existing) {
      if (window.pdfjsLib) {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = CDN_WORKER;
        resolve(window.pdfjsLib);
        return;
      }
      existing.remove();
    }

    const script = document.createElement("script");
    script.src = CDN_SCRIPT;
    script.async = true;
    script.onload = () => {
      if (window.pdfjsLib) {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = CDN_WORKER;
        resolve(window.pdfjsLib);
      } else {
        script.remove();
        _pdfJsPromise = null;
        reject(new Error("PDF.js failed to attach to window."));
      }
    };
    script.onerror = () => {
      script.remove();
      _pdfJsPromise = null;
      reject(new Error("Network error while loading PDF engine."));
    };
    document.body.appendChild(script);
  });

  return _pdfJsPromise;
}


/** Thrown when a PDF needs an open password before any tool can work on it. */
export class PdfPasswordRequiredError extends Error {
  constructor(fileName?: string) {
    super(`${fileName ? `"${fileName}"` : "This PDF"} is password-protected. Remove the password first with the Unlock PDF tool, then try again.`);
    this.name = "PdfPasswordRequiredError";
  }
}

/** Thrown when a file named .pdf isn't one, or is too damaged to open. */
export class PdfUnreadableError extends Error {
  constructor(fileName?: string) {
    super(`${fileName ? `"${fileName}"` : "This file"} is damaged or isn't a real PDF, so it can't be opened.`);
    this.name = "PdfUnreadableError";
  }
}

/**
 * Opens a PDF for editing. Files pdf-lib can't read are rebuilt with qpdf first, which fixes most
 * broken downloads. `bytes` is what was really opened, so pass it on instead of the original.
 */
export async function openPdfForEditing(input: ArrayBuffer | Uint8Array, fileName?: string): Promise<{ doc: PDFDocument; bytes: Uint8Array }> {
  const { PDFDocument } = await loadPdfLib();
  const tryLoad = async (bytes: Uint8Array) => {
    try {
      const doc = await PDFDocument.load(bytes, { updateMetadata: false });
      return doc.getPageCount() > 0 ? doc : null;
    } catch {
      return null;
    }
  };
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const doc = await tryLoad(bytes);
  if (doc) return { doc, bytes };
  if (bytesContainAscii(bytes.subarray(0, 2048), "%PDF-")) {
    const { runQpdf } = await import("@/lib/pdf/qpdf");
    const { output } = await runQpdf(["/in.pdf", "/out.pdf"], bytes);
    const repaired = output && output.length > 0 ? await tryLoad(output) : null;
    if (repaired && output) return { doc: repaired, bytes: output };
  }
  throw new PdfUnreadableError(fileName);
}

function bytesContainAscii(bytes: Uint8Array, needle: string): boolean {
  const n = needle.length;
  const first = needle.charCodeAt(0);
  outer: for (let i = 0, end = bytes.length - n; i <= end; i++) {
    if (bytes[i] !== first) continue;
    for (let j = 1; j < n; j++) {
      if (bytes[i + j] !== needle.charCodeAt(j)) continue outer;
    }
    return true;
  }
  return false;
}

/**
 * pdf-lib cannot decrypt. Editing an encrypted PDF with `ignoreEncryption` produces blank pages
 * or a file nobody can open, so every tool runs its input through this first:
 * - not encrypted: the same File is returned untouched;
 * - only owner restrictions (opens without a password): decrypted losslessly with qpdf;
 * - needs an open password: throws PdfPasswordRequiredError;
 * - not a PDF at all: throws PdfUnreadableError.
 */
export async function ensureUnlockedPdf(file: File): Promise<File> {
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (!isPdf) return file;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!bytesContainAscii(bytes.subarray(0, 2048), "%PDF-")) throw new PdfUnreadableError(file.name);
  if (!bytesContainAscii(bytes, "/Encrypt")) return file;

  const { unlockPdf, UnlockError } = await import("@/lib/pdf/unlock-pdf");
  try {
    const unlocked = await unlockPdf(bytes);
    return new File([unlocked as BlobPart], file.name, { type: "application/pdf", lastModified: file.lastModified });
  } catch (err: unknown) {
    if (err instanceof UnlockError && err.reason === "wrong-password") throw new PdfPasswordRequiredError();
    // "/Encrypt" can appear by chance in an unencrypted file; let the tool try the original.
    return file;
  }
}

/** Reads the EXIF orientation (1-8) of a JPEG; 1 when absent or unreadable. */
export function readJpegOrientation(buf: ArrayBuffer): number {
  try {
    const v = new DataView(buf);
    if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return 1;
    let off = 2;
    while (off + 4 <= v.byteLength) {
      const marker = v.getUint16(off);
      if ((marker & 0xff00) !== 0xff00) return 1;
      const size = v.getUint16(off + 2);
      if (marker === 0xffe1 && off + 10 <= v.byteLength && v.getUint32(off + 4) === 0x45786966) {
        const tiff = off + 10;
        const little = v.getUint16(tiff) === 0x4949;
        const ifd = tiff + v.getUint32(tiff + 4, little);
        const count = v.getUint16(ifd, little);
        for (let i = 0; i < count; i++) {
          const entry = ifd + 2 + i * 12;
          if (v.getUint16(entry, little) === 0x0112) {
            const o = v.getUint16(entry + 8, little);
            return o >= 1 && o <= 8 ? o : 1;
          }
        }
        return 1;
      }
      if (marker === 0xffda) return 1;
      off += 2 + size;
    }
  } catch {
    // fall through
  }
  return 1;
}

type PdfLibPage = ReturnType<PDFDocument["getPages"]>[number];

/** The part of the page a viewer shows: the crop box, limited to the media box. Neither has to start at 0,0. */
function getVisibleBox(page: PdfLibPage): { x: number; y: number; width: number; height: number } {
  const media = page.getMediaBox();
  const crop = page.getCropBox();
  const x = Math.max(media.x, crop.x);
  const y = Math.max(media.y, crop.y);
  const width = Math.min(media.x + media.width, crop.x + crop.width) - x;
  const height = Math.min(media.y + media.height, crop.y + crop.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : media;
}

/**
 * Pages can carry a /Rotate value, so what the viewer shows is rotated relative to the page's own
 * coordinates. These helpers let tools place things where the user sees them.
 */
export function getVisualPageSize(page: PdfLibPage): { width: number; height: number; rotation: number } {
  const { width, height } = getVisibleBox(page);
  const rotation = ((page.getRotation().angle % 360) + 360) % 360;
  return rotation === 90 || rotation === 270 ? { width: height, height: width, rotation } : { width, height, rotation };
}

/** Maps a point in on-screen page coordinates (origin bottom-left, y up) to page user space. */
export function visualToPagePoint(page: PdfLibPage, vx: number, vy: number): { x: number; y: number; rotation: number } {
  const { x, y, width, height } = getVisibleBox(page);
  const rotation = ((page.getRotation().angle % 360) + 360) % 360;
  if (rotation === 90) return { x: x + width - vy, y: y + vx, rotation };
  if (rotation === 180) return { x: x + width - vx, y: y + height - vy, rotation };
  if (rotation === 270) return { x: x + vy, y: y + height - vx, rotation };
  return { x: x + vx, y: y + vy, rotation: 0 };
}

export interface MergePart {
  /** A PDF or a picture. */
  file: File;
  /** Such as "1-3, 8". Empty for all pages. */
  pages?: string;
}

export interface MergeOptions {
  /** A bookmark with the name of each file. */
  bookmarks: boolean;
  /** Blank pages, so that every file starts on the front of a sheet when both sides are printed. */
  frontSides: boolean;
}

/**
 * Merges PDFs and pictures into a single PDF document client-side.
 */
export async function mergePDFs(parts: MergePart[], { bookmarks, frontSides }: MergeOptions): Promise<Uint8Array> {
  const sources: { bytes: Uint8Array; doc: PDFDocument; indices: number[]; title: string }[] = [];

  for (const part of parts) {
    const { name } = part.file;
    let data: ArrayBuffer | Uint8Array;
    if (part.file.type === "application/pdf" || /\.pdf$/i.test(name)) data = await (await ensureUnlockedPdf(part.file)).arrayBuffer();
    else {
      const { imagesToPDF } = await import("./images-to-pdf");
      data = await imagesToPDF([part.file], { orientation: "auto", margin: 0, pageSize: "A4" });
    }
    const { doc, bytes } = await openPdfForEditing(data, name);
    const indices = part.pages?.trim() ? parsePageRangeString(part.pages, doc.getPageCount()) : doc.getPageIndices();
    sources.push({ bytes, doc, indices, title: name.replace(/\.[^.]+$/, "") });
  }

  const { selectPdfPages } = await import("./pdf-page-selection");
  const merged = await selectPdfPages(sources, bookmarks);
  if (!frontSides) return merged;

  const { doc } = await openPdfForEditing(merged);
  let at = 0;
  for (const { indices } of sources.slice(0, -1)) {
    at += indices.length;
    if (at % 2 === 0) continue;
    const { width, height } = getVisualPageSize(doc.getPage(at - 1));
    doc.insertPage(at++, [width, height]);
  }
  return doc.save({ useObjectStreams: true, updateFieldAppearances: false });
}

/**
 * Triggers a native browser file download using an in-memory Blob URL.
 */
export function downloadBlob(
  data: Uint8Array | Blob,
  fileName: string,
  mimeType: string = "application/pdf"
): void {

  const blob =
    data instanceof Blob ? data : new Blob([data as BlobPart], { type: mimeType });
  rememberResult(blob, fileName, mimeType);
  const objectUrl = URL.createObjectURL(blob);

  const downloadLink = document.createElement("a");
  downloadLink.href = objectUrl;
  downloadLink.download = fileName;
  document.body.appendChild(downloadLink);
  downloadLink.click();

  document.body.removeChild(downloadLink);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
}

/**
 * Inspects a PDF file in-memory and returns its total page count.
 */
export async function getPDFPageCount(file: File): Promise<number> {
  const { doc } = await openPdfForEditing(await (await ensureUnlockedPdf(file)).arrayBuffer(), file.name);
  return doc.getPageCount();
}

/**
 * Parses a page range string (e.g. "1-3, 5, 8-10") into 0-based page indices, in the order written
 * (so "10-8, 1" gives 10, 9, 8, 1). Repeated pages are used once.
 */
export function parsePageRangeString(rangeStr: string, totalPages: number): number[] {
  const cleaned = rangeStr.replace(/\s+/g, "");
  if (!cleaned) throw new Error("Please specify at least one page number or range.");

  const tokens = cleaned.split(",");
  const selectedPages = new Set<number>();

  for (const token of tokens) {
    if (!token) continue;

    if (token.includes("-")) {
      const parts = token.split("-");
      if (parts.length !== 2 || !/^\d+$/.test(parts[0]) || !/^\d*$/.test(parts[1])) {
        throw new Error(`"${token}" isn't a page range. Write ranges like 2-5, or 8- for page 8 to the end.`);
      }
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : totalPages;

      if (Math.min(start, end) < 1 || Math.max(start, end) > totalPages) {
        throw new Error(`Range "${token}" goes past the end: this PDF has ${totalPages} page${totalPages === 1 ? "" : "s"}.`);
      }

      const step = start <= end ? 1 : -1;
      for (let i = start; i !== end + step; i += step) {
        selectedPages.add(i - 1);
      }
    } else {
      if (!/^\d+$/.test(token)) {
        throw new Error(`Invalid page number: "${token}"`);
      }
      const pageNum = parseInt(token, 10);
      if (pageNum < 1 || pageNum > totalPages) {
        throw new Error(`Page ${pageNum} is out of bounds (Document has ${totalPages} pages).`);
      }
      selectedPages.add(pageNum - 1);
    }
  }

  if (selectedPages.size === 0) {
    throw new Error("No valid pages were extracted from the specified range.");
  }

  return Array.from(selectedPages);
}

/**
 * Splits a PDF document by extracting only the requested 1-based page range.
 */
export async function splitPDF(file: File, pageRangeStr: string): Promise<Uint8Array> {
  const { doc: sourcePdf, bytes } = await openPdfForEditing(await (await ensureUnlockedPdf(file)).arrayBuffer(), file.name);
  const totalPages = sourcePdf.getPageCount();

  const pageIndices = parsePageRangeString(pageRangeStr, totalPages);

  const { selectPdfPages } = await import("./pdf-page-selection");
  return selectPdfPages([{ bytes, doc: sourcePdf, indices: pageIndices }]);
}

/** Splits a PDF into several files, one per group of 0-based page indices. */
export async function splitPDFIntoFiles(
  file: File,
  groups: number[][],
  onProgress?: (current: number, total: number) => void
): Promise<Uint8Array[]> {
  const { doc, bytes } = await openPdfForEditing(await (await ensureUnlockedPdf(file)).arrayBuffer(), file.name);
  const { selectPdfPages } = await import("./pdf-page-selection");
  const parts: Uint8Array[] = [];
  for (const indices of groups) {
    onProgress?.(parts.length + 1, groups.length);
    parts.push(await selectPdfPages([{ bytes, doc, indices }]));
  }
  return parts;
}

/**
 * Releases and triggers download for any queued file after unlocking bonus quota or upgrading to Pro.
 */
export function flushPendingDownloadAfterUnlock(): void {
  const pending = consumePendingDownload();
  if (!pending) return;
  downloadBlob(pending.data, pending.fileName, pending.mimeType);
}
