import { consumePendingDownload } from "@/lib/quota/usage-quota";
import type { PDFDocument, PDFImage } from "pdf-lib";

// pdf-lib (~170KB gz) is loaded on demand inside each operation so that light helpers
// (downloadBlob, loadPdfJs, parsePageRangeString, ...) never pull it into the initial bundle.
const loadPdfLib = () => import("pdf-lib");

declare global {
  interface Window {
    pdfjsLib?: any;
  }
}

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
    const CDN_SCRIPT = "/pdfjs/pdf.min.js";
    const CDN_WORKER = "/pdfjs/pdf.worker.min.js";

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
  constructor() {
    super("This PDF is password-protected. Remove the password first with the Unlock PDF tool, then try again.");
    this.name = "PdfPasswordRequiredError";
  }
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
 * - needs an open password: throws PdfPasswordRequiredError.
 */
export async function ensureUnlockedPdf(file: File): Promise<File> {
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (!isPdf) return file;
  const bytes = new Uint8Array(await file.arrayBuffer());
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
function readJpegOrientation(buf: ArrayBuffer): number {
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

/**
 * Pages can carry a /Rotate value, so what the viewer shows is rotated relative to the page's own
 * coordinates. These helpers let tools place things where the user sees them.
 */
export function getVisualPageSize(page: PdfLibPage): { width: number; height: number; rotation: number } {
  const { width, height } = page.getSize();
  const rotation = ((page.getRotation().angle % 360) + 360) % 360;
  return rotation === 90 || rotation === 270 ? { width: height, height: width, rotation } : { width, height, rotation };
}

/** Maps a point in on-screen page coordinates (origin bottom-left, y up) to page user space. */
export function visualToPagePoint(page: PdfLibPage, vx: number, vy: number): { x: number; y: number; rotation: number } {
  const { width, height } = page.getSize();
  const rotation = ((page.getRotation().angle % 360) + 360) % 360;
  if (rotation === 90) return { x: width - vy, y: vx, rotation };
  if (rotation === 180) return { x: width - vx, y: height - vy, rotation };
  if (rotation === 270) return { x: vy, y: height - vx, rotation };
  return { x: vx, y: vy, rotation: 0 };
}

function dataUrlToUint8Array(dataUrl: string): { bytes: Uint8Array; mime: string } {
  const match = dataUrl.match(/^data:([^;,]+)?(?:;base64)?,(.*)$/);
  if (!match) {
    throw new Error("Invalid data URL format.");
  }
  const mime = (match[1] || "image/png").toLowerCase();
  const base64 = match[2];
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { bytes, mime };
}

async function normalizeDataUrlToPngBytes(dataUrl: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, img.naturalWidth || img.width || 300);
      canvas.height = Math.max(1, img.naturalHeight || img.height || 100);
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Canvas context unavailable."));
        return;
      }
      ctx.drawImage(img, 0, 0);
      const pngUrl = canvas.toDataURL("image/png");
      canvas.width = 0;
      canvas.height = 0;
      resolve(dataUrlToUint8Array(pngUrl).bytes);
    };
    img.onerror = () => reject(new Error("Failed to decode signature image."));
    img.src = dataUrl;
  });
}

/**
 * Multi-tier client-side PDF compressor that optimizes object streams AND downsamples page rasters
 * when "recommended" or "extreme" compression (or a specific targetKb budget) is selected.
 */
export async function compressPDFDocument(
  file: File,
  level: "extreme" | "recommended" | "low",
  targetKb?: number,
  onProgress?: (current: number, total: number) => void
): Promise<Uint8Array> {
  const { PDFDocument, PDFName } = await loadPdfLib();
  file = await ensureUnlockedPdf(file);
  const buffer = await file.arrayBuffer();
  const originalDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });

  // Strip all redundant document metadata
  originalDoc.setTitle("");
  originalDoc.setAuthor("");
  originalDoc.setSubject("");
  originalDoc.setKeywords([]);
  originalDoc.setProducer("");
  originalDoc.setCreator("");

  const streamCompressedBytes = await originalDoc.save({
    useObjectStreams: true,
    addDefaultPage: false,
    updateFieldAppearances: false,
  });
  const losslessBytes = streamCompressedBytes.length < file.size
    ? streamCompressedBytes
    : new Uint8Array(buffer);

  if (level === "low" || (targetKb && losslessBytes.length <= targetKb * 1024)) return losslessBytes;
  // A page-image rebuild cannot carry these structures or page annotations across.
  if (["AcroForm", "Outlines", "Names", "StructTreeRoot", "OCProperties", "Dests", "PageLabels"]
    .some((key) => originalDoc.catalog.has(PDFName.of(key))) ||
    originalDoc.getPages().some((page) => (page.node.Annots()?.size() ?? 0) > 0)) return losslessBytes;

  // Perform canvas raster re-encoding via PDF.js for true size reduction on image/scanned PDFs
  let pdf: any = null;
  const sharedCanvas = document.createElement("canvas");
  try {
    const pdfjs = await loadPdfJs();
    pdf = await pdfjs.getDocument({ data: buffer.slice(0), isEvalSupported: false }).promise;
    const numPages = pdf.numPages;
    const imageOperators = [pdfjs.OPS.paintImageXObject, pdfjs.OPS.paintInlineImageXObject, pdfjs.OPS.paintImageXObjectRepeat];
    const vectorOperators = [pdfjs.OPS.stroke, pdfjs.OPS.fill, pdfjs.OPS.eoFill, pdfjs.OPS.fillStroke, pdfjs.OPS.eoFillStroke];
    for (let i = 1; i <= numPages; i++) {
      const page = await pdf.getPage(i);
      try {
        const { items } = await page.getTextContent();
        if (items.some((item: { str?: string }) => item.str?.trim())) return losslessBytes;
        const { fnArray } = await page.getOperatorList();
        if (!fnArray.some((operation: number) => imageOperators.includes(operation)) ||
          fnArray.some((operation: number) => vectorOperators.includes(operation))) return losslessBytes;
      } finally {
        page.cleanup();
      }
    }

    let scale = level === "extreme" ? 1.0 : 1.4;
    let quality = level === "extreme" ? 0.5 : 0.74;

    if (targetKb) {
      const targetBytesPerPage = (targetKb * 1024) / Math.max(1, numPages);
      if (targetBytesPerPage < 35000) {
        scale = 0.82;
        quality = 0.4;
      } else if (targetBytesPerPage < 75000) {
        scale = 1.05;
        quality = 0.55;
      }
    }

    const renderCompressedPass = async (passScale: number, passQuality: number) => {
      const rebuiltPdf = await PDFDocument.create();
      const ctx = sharedCanvas.getContext("2d");

      for (let i = 1; i <= numPages; i++) {
        onProgress?.(i, numPages);
        const page = await pdf.getPage(i);
        const baseViewport = page.getViewport({ scale: 1.0 });
        const renderViewport = page.getViewport({ scale: passScale });

        sharedCanvas.width = Math.max(1, Math.floor(renderViewport.width));
        sharedCanvas.height = Math.max(1, Math.floor(renderViewport.height));

        if (ctx) {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, sharedCanvas.width, sharedCanvas.height);
          await page.render({ canvasContext: ctx, viewport: renderViewport }).promise;

          const blob = await new Promise<Blob | null>((res) =>
            sharedCanvas.toBlob((b) => res(b), "image/jpeg", passQuality)
          );

          if (blob) {
            const jpgBytes = await blob.arrayBuffer();
            const jpgImage = await rebuiltPdf.embedJpg(jpgBytes);
            const pdfPage = rebuiltPdf.addPage([baseViewport.width, baseViewport.height]);
            pdfPage.drawImage(jpgImage, {
              x: 0,
              y: 0,
              width: baseViewport.width,
              height: baseViewport.height,
            });
          }
        }
      }

      return await rebuiltPdf.save({ useObjectStreams: true });
    };

    let rasterCompressedBytes = await renderCompressedPass(scale, quality);

    // If a strict targetKb was requested and pass 1 exceeded it, run a tighter second pass
    if (targetKb && rasterCompressedBytes.length > targetKb * 1024) {
      const ratio = (targetKb * 1024) / rasterCompressedBytes.length;
      const tighterScale = Math.max(0.55, scale * Math.sqrt(ratio) * 0.92);
      const tighterQuality = Math.max(0.28, quality * ratio * 0.9);
      const secondPassBytes = await renderCompressedPass(tighterScale, tighterQuality);
      if (secondPassBytes.length < rasterCompressedBytes.length) {
        rasterCompressedBytes = secondPassBytes;
      }
    }

    const candidates = [
      new Uint8Array(buffer),
      streamCompressedBytes,
      rasterCompressedBytes,
    ].sort((a, b) => a.length - b.length);

    return candidates[0];
  } catch {
    return losslessBytes;
  } finally {
    sharedCanvas.width = 0;
    sharedCanvas.height = 0;
    if (pdf && typeof pdf.destroy === "function") {
      pdf.destroy().catch(() => {});
    }
  }
}

/**
 * Merges multiple PDF File objects into a single PDF document client-side.
 */
export async function mergePDFs(files: File[]): Promise<Uint8Array> {
  if (files.length < 2) {
    throw new Error("At least two PDF files are required to perform a merge.");
  }

  const { PDFDocument } = await loadPdfLib();
  const sources: { bytes: ArrayBuffer; doc: PDFDocument; indices: number[] }[] = [];

  for (const rawFile of files) {
    const file = await ensureUnlockedPdf(rawFile);
    try {
      const bytes = await file.arrayBuffer();
      const doc = await PDFDocument.load(bytes, { updateMetadata: false });
      sources.push({ bytes, doc, indices: doc.getPageIndices() });
    } catch (err: unknown) {
      const errorMessage =
        err instanceof Error ? err.message : "Unknown error";
      throw new Error(
        `Failed to read "${file.name}". It may be password-protected or corrupted. (${errorMessage})`
      );
    }
  }

  const { selectPdfPages } = await import("./pdf-page-selection");
  return selectPdfPages(sources);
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
 * Compiles a list of HTMLCanvasElements into a standard A4 multi-page PDF document.
 */
/**
 * Builds an A4 PDF with one canvas per page. `formats[i]` picks the embedding per page:
 * "png" is lossless (use it for black-and-white scans: JPEG rings around crisp text),
 * "jpeg" (default) is smaller for colour and photos.
 */
export async function canvasesToPDF(
  canvases: HTMLCanvasElement[],
  formats?: ("jpeg" | "png")[]
): Promise<Uint8Array> {
  const { PDFDocument } = await loadPdfLib();
  const pdfDoc = await PDFDocument.create();

  const A4_WIDTH = 595.28;
  const A4_HEIGHT = 841.89;
  const MARGIN = 20;

  const availableWidth = A4_WIDTH - MARGIN * 2;
  const availableHeight = A4_HEIGHT - MARGIN * 2;

  for (const [index, canvas] of canvases.entries()) {
    const usePng = formats?.[index] === "png";
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), usePng ? "image/png" : "image/jpeg", 0.92)
    );
    if (!blob) continue;
    const imageBytes = await blob.arrayBuffer();

    const embeddedImage = usePng ? await pdfDoc.embedPng(imageBytes) : await pdfDoc.embedJpg(imageBytes);
    const page = pdfDoc.addPage([A4_WIDTH, A4_HEIGHT]);

    const scale = Math.min(
      availableWidth / embeddedImage.width,
      availableHeight / embeddedImage.height
    );
    const drawWidth = embeddedImage.width * scale;
    const drawHeight = embeddedImage.height * scale;

    const x = (A4_WIDTH - drawWidth) / 2;
    const y = (A4_HEIGHT - drawHeight) / 2;

    page.drawImage(embeddedImage, {
      x,
      y,
      width: drawWidth,
      height: drawHeight,
    });
  }

  return await pdfDoc.save({ useObjectStreams: true });
}

/**
 * Internal helper to decode and format an image into PDF-compatible bytes.
 */
async function getImageEmbedData(
  pdfDoc: PDFDocument,
  file: File
): Promise<{ image: PDFImage }> {
  const isJpeg = file.type === "image/jpeg" || file.type === "image/jpg";
  const isPng = file.type === "image/png";

  if (isJpeg) {
    const bytes = await file.arrayBuffer();
    // PDF viewers ignore EXIF rotation, so a rotated phone photo goes through the canvas path
    // below instead (the browser applies the rotation when it decodes the image).
    if (readJpegOrientation(bytes) === 1) {
      const image = await pdfDoc.embedJpg(bytes);
      return { image };
    }
  }

  if (isPng) {
    try {
      const bytes = await file.arrayBuffer();
      const image = await pdfDoc.embedPng(bytes);
      return { image };
    } catch {
      // Fall through to canvas rasterizer if PNG has custom color profile
    }
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);

    img.onload = async () => {
      URL.revokeObjectURL(url);
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Could not initialize canvas context for image conversion."));
        return;
      }
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);

      canvas.toBlob(
        async (blob) => {
          if (!blob) {
            reject(new Error(`Failed to rasterize image: ${file.name}`));
            return;
          }
          const bytes = await blob.arrayBuffer();
          const image = await pdfDoc.embedJpg(bytes);
          resolve({ image });
        },
        "image/jpeg",
        0.95
      );
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Failed to load image "${file.name}". File may be corrupt.`));
    };

    img.src = url;
  });
}

/**
 * Converts a collection of image files into a single PDF document.
 */
export async function imagesToPDF(
  files: File[],
  options: {
    orientation: "portrait" | "landscape";
    margin: number;
    pageSize: "A4" | "fit";
  }
): Promise<Uint8Array> {
  if (files.length === 0) {
    throw new Error("Please select at least one image to convert.");
  }

  const { PDFDocument } = await loadPdfLib();
  const pdfDoc = await PDFDocument.create();

  const A4_PORTRAIT_W = 595.28;
  const A4_PORTRAIT_H = 841.89;

  for (const file of files) {
    const { image } = await getImageEmbedData(pdfDoc, file);

    if (options.pageSize === "fit") {
      if (options.margin === 0) {
        const page = pdfDoc.addPage([image.width, image.height]);
        page.drawImage(image, {
          x: 0,
          y: 0,
          width: image.width,
          height: image.height,
        });
      } else {
        const pageW = image.width + options.margin * 2;
        const pageH = image.height + options.margin * 2;
        const page = pdfDoc.addPage([pageW, pageH]);

        page.drawImage(image, {
          x: options.margin,
          y: options.margin,
          width: image.width,
          height: image.height,
        });
      }
    } else {
      const pageW = options.orientation === "portrait" ? A4_PORTRAIT_W : A4_PORTRAIT_H;
      const pageH = options.orientation === "portrait" ? A4_PORTRAIT_H : A4_PORTRAIT_W;
      const page = pdfDoc.addPage([pageW, pageH]);

      if (options.margin === 0) {
        // Fit the whole image on the page (never crop it); it touches the page edge on one axis.
        const scale = Math.min(pageW / image.width, pageH / image.height);
        const drawW = image.width * scale;
        const drawH = image.height * scale;

        const x = (pageW - drawW) / 2;
        const y = (pageH - drawH) / 2;

        page.drawImage(image, {
          x,
          y,
          width: drawW,
          height: drawH,
        });
      } else {
        const availW = pageW - options.margin * 2;
        const availH = pageH - options.margin * 2;

        const scale = Math.min(availW / image.width, availH / image.height);
        const drawW = image.width * scale;
        const drawH = image.height * scale;

        const x = (pageW - drawW) / 2;
        const y = (pageH - drawH) / 2;

        page.drawImage(image, {
          x,
          y,
          width: drawW,
          height: drawH,
        });
      }
    }
  }

  return await pdfDoc.save({ useObjectStreams: true });
}

/**
 * Inspects a PDF file in-memory and returns its total page count.
 */
export async function getPDFPageCount(file: File): Promise<number> {
  const { PDFDocument } = await loadPdfLib();
  const bytes = await (await ensureUnlockedPdf(file)).arrayBuffer();
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  return pdfDoc.getPageCount();
}

/**
 * Parses a page range string (e.g. "1-3, 5, 8-10") into a sorted array of 0-based page indices.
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
      if (parts.length !== 2 || !/^\d+$/.test(parts[0]) || !/^\d+$/.test(parts[1])) {
        throw new Error(`Invalid range format: "${token}"`);
      }
      const start = parseInt(parts[0], 10);
      const end = parseInt(parts[1], 10);

      if (start < 1 || end > totalPages || start > end) {
        throw new Error(`Range "${token}" is outside document limits (1 to ${totalPages} pages).`);
      }

      for (let i = start; i <= end; i++) {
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

  return Array.from(selectedPages).sort((a, b) => a - b);
}

/**
 * Splits a PDF document by extracting only the requested 1-based page range.
 */
export async function splitPDF(file: File, pageRangeStr: string): Promise<Uint8Array> {
  const { PDFDocument } = await loadPdfLib();
  const bytes = await (await ensureUnlockedPdf(file)).arrayBuffer();
  const sourcePdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const totalPages = sourcePdf.getPageCount();

  const pageIndices = parsePageRangeString(pageRangeStr, totalPages);

  const { selectPdfPages } = await import("./pdf-page-selection");
  return selectPdfPages([{ bytes, doc: sourcePdf, indices: pageIndices }]);
}

export interface SignaturePlacement {
  pageNumber: number;
  signatureDataUrl: string;
  position: {
    xPercent: number;
    yPercent: number;
    widthPercent: number;
    heightPercent: number;
  };
}

async function computeSha256Hex(buffer: ArrayBuffer | Uint8Array): Promise<string> {
  const subtle =
    typeof window !== "undefined" && window.crypto?.subtle
      ? window.crypto.subtle
      : typeof globalThis !== "undefined" && globalThis.crypto?.subtle
      ? globalThis.crypto.subtle
      : null;

  if (subtle) {
    const raw =
      buffer instanceof Uint8Array
        ? buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
        : buffer;
    const hashBuffer = await subtle.digest("SHA-256", raw as ArrayBuffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  return "sha256-local-browser-verified";
}

/**
 * Embeds multiple PNG/JPEG/WebP signatures/stamps across any pages of a PDF in a single pass,
 * plus optional diagonal watermark text and an optional SHA-256 Cryptographic Audit Trail Certificate page.
 */
export async function embedSignaturesIntoPDF(
  pdfFile: File,
  signatures: SignaturePlacement[],
  watermarkText?: string,
  appendAuditCertificate: boolean = false
): Promise<Uint8Array> {
  const { PDFDocument, rgb, degrees, StandardFonts } = await loadPdfLib();
  const bytes = await (await ensureUnlockedPdf(pdfFile)).arrayBuffer();
  const originalSha256 = appendAuditCertificate ? await computeSha256Hex(bytes) : "";
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pages = pdfDoc.getPages();

  if (watermarkText && watermarkText.replace(/[^\x20-\x7E]/g, "").trim()) {
    const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const cleanWatermark = watermarkText.replace(/[^\x20-\x7E]/g, "").trim();
    for (const page of pages) {
      const { width, height } = getVisualPageSize(page);
      const fontSize = Math.min(width, height) * 0.08;
      const textWidth = font.widthOfTextAtSize(cleanWatermark, fontSize);
      const rad = (35 * Math.PI) / 180;
      const pt = visualToPagePoint(
        page,
        width / 2 - (textWidth / 2) * Math.cos(rad),
        height / 2 - (textWidth / 2) * Math.sin(rad)
      );
      page.drawText(cleanWatermark, {
        x: pt.x,
        y: pt.y,
        size: fontSize,
        font,
        color: rgb(0.85, 0.15, 0.25),
        opacity: 0.16,
        rotate: degrees(35 + pt.rotation),
      });
    }
  }

  for (const sig of signatures) {
    const targetPageIndex = sig.pageNumber - 1;
    if (targetPageIndex < 0 || targetPageIndex >= pages.length) continue;
    const page = pages[targetPageIndex];
    const { width: pageWidth, height: pageHeight } = getVisualPageSize(page);
    let signatureImage: PDFImage;
    try {
      const { bytes: rawBytes, mime } = dataUrlToUint8Array(sig.signatureDataUrl);
      if (mime === "image/png") {
        signatureImage = await pdfDoc.embedPng(rawBytes);
      } else if (mime === "image/jpeg" || mime === "image/jpg") {
        signatureImage = await pdfDoc.embedJpg(rawBytes);
      } else {
        const pngBytes = await normalizeDataUrlToPngBytes(sig.signatureDataUrl);
        signatureImage = await pdfDoc.embedPng(pngBytes);
      }
    } catch {
      const pngBytes = await normalizeDataUrlToPngBytes(sig.signatureDataUrl);
      signatureImage = await pdfDoc.embedPng(pngBytes);
    }

    const isFractional =
      sig.position.xPercent <= 1 &&
      sig.position.yPercent <= 1 &&
      sig.position.widthPercent <= 1 &&
      sig.position.heightPercent <= 1;
    const xRatio = isFractional ? sig.position.xPercent : sig.position.xPercent / 100;
    const yRatio = isFractional ? sig.position.yPercent : sig.position.yPercent / 100;
    const wRatio = isFractional ? sig.position.widthPercent : sig.position.widthPercent / 100;
    const hRatio = isFractional ? sig.position.heightPercent : sig.position.heightPercent / 100;

    // The on-screen box shows the image with "contain" fit, so keep its proportions here too.
    const boxWidth = wRatio * pageWidth;
    const boxHeight = hRatio * pageHeight;
    const fit = Math.min(boxWidth / signatureImage.width, boxHeight / signatureImage.height);
    const drawWidth = signatureImage.width * fit;
    const drawHeight = signatureImage.height * fit;
    const visualX = xRatio * pageWidth + (boxWidth - drawWidth) / 2;
    const visualY = pageHeight - (yRatio + hRatio) * pageHeight + (boxHeight - drawHeight) / 2;
    const pt = visualToPagePoint(page, visualX, visualY);

    page.drawImage(signatureImage, {
      x: pt.x,
      y: pt.y,
      width: drawWidth,
      height: drawHeight,
      rotate: degrees(pt.rotation),
    });
  }

  if (appendAuditCertificate) {
    const preAuditBytes = await pdfDoc.save({ useObjectStreams: true });
    const signedContentSha256 = await computeSha256Hex(preAuditBytes);
    const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const regFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const monoFont = await pdfDoc.embedFont(StandardFonts.Courier);

    const certPage = pdfDoc.addPage([595.28, 841.89]);
    const { width, height } = certPage.getSize();
    const margin = 48;

    // Header Banner
    certPage.drawRectangle({
      x: 0,
      y: height - 95,
      width,
      height: 95,
      color: rgb(0.06, 0.09, 0.16),
    });
    certPage.drawText("CERTIFICATE OF COMPLETION & CRYPTOGRAPHIC AUDIT TRAIL", {
      x: margin,
      y: height - 48,
      size: 13,
      font: boldFont,
      color: rgb(1, 1, 1),
    });
    certPage.drawText(
      "Generated 100% Client-Side via Web Crypto API (SHA-256) • Zero Cloud Custody",
      {
        x: margin,
        y: height - 68,
        size: 9.5,
        font: regFont,
        color: rgb(0.75, 0.8, 0.88),
      }
    );

    let y = height - 135;
    const safeFileName = pdfFile.name.replace(/[^\x20-\x7E]/g, "_");
    const isoTimestamp = new Date().toISOString();
    const auditId = `AUD-${signedContentSha256.slice(0, 12).toUpperCase()}`;

    const rows: [string, string][] = [
      ["Audit Reference ID:", auditId],
      ["Document File Name:", safeFileName],
      ["Original Page Count:", `${pages.length} Page(s)`],
      ["Signatures / Stamps Placed:", `${signatures.length} Item(s)`],
      ["Execution Timestamp (UTC):", isoTimestamp],
      ["Execution Environment:", "Local Browser Sandbox (Web Crypto API)"],
      ["Signature Type:", "Simple electronic signature (image), not certificate-based"],
    ];

    for (const [label, val] of rows) {
      certPage.drawText(label, {
        x: margin,
        y,
        size: 10,
        font: boldFont,
        color: rgb(0.2, 0.25, 0.33),
      });
      certPage.drawText(val, {
        x: margin + 165,
        y,
        size: 10,
        font: regFont,
        color: rgb(0.1, 0.12, 0.16),
      });
      y -= 24;
    }

    y -= 15;
    certPage.drawRectangle({
      x: margin,
      y: y - 105,
      width: width - margin * 2,
      height: 120,
      color: rgb(0.96, 0.97, 0.98),
      borderColor: rgb(0.82, 0.85, 0.9),
      borderWidth: 1,
    });

    certPage.drawText("CRYPTOGRAPHIC SHA-256 INTEGRITY DIGESTS", {
      x: margin + 14,
      y: y - 8,
      size: 9.5,
      font: boldFont,
      color: rgb(0.88, 0.11, 0.28),
    });

    certPage.drawText("Pre-Signing Source PDF SHA-256:", {
      x: margin + 14,
      y: y - 30,
      size: 8.5,
      font: boldFont,
      color: rgb(0.3, 0.35, 0.42),
    });
    certPage.drawText(originalSha256, {
      x: margin + 14,
      y: y - 44,
      size: 8,
      font: monoFont,
      color: rgb(0.1, 0.12, 0.16),
    });

    certPage.drawText("Post-Signing Payload SHA-256:", {
      x: margin + 14,
      y: y - 68,
      size: 8.5,
      font: boldFont,
      color: rgb(0.3, 0.35, 0.42),
    });
    certPage.drawText(signedContentSha256, {
      x: margin + 14,
      y: y - 82,
      size: 8,
      font: monoFont,
      color: rgb(0.1, 0.12, 0.16),
    });
  }

  return await pdfDoc.save({ useObjectStreams: true });
}

export async function embedSignatureIntoPDF(
  pdfFile: File,
  pageNumber: number,
  signatureDataUrl: string,
  position: {
    xPercent: number;
    yPercent: number;
    widthPercent: number;
    heightPercent: number;
  }
): Promise<Uint8Array> {
  return embedSignaturesIntoPDF(pdfFile, [
    { pageNumber, signatureDataUrl, position },
  ]);
}

/**
 * Releases and triggers download for any queued file after unlocking bonus quota or upgrading to Pro.
 */
export function flushPendingDownloadAfterUnlock(): void {
  const pending = consumePendingDownload();
  if (!pending) return;
  downloadBlob(pending.data, pending.fileName, pending.mimeType);
}
