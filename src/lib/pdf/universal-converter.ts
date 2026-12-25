/** Converts PDFs to Word, Excel, PowerPoint and text in the browser. The other way round: see ./office. */
import type { OcrLanguage } from "@/lib/ocr/ocr";
import type { ReadPdfOptions } from "./layout/read-pages";

export type PdfTarget = "docx" | "xlsx" | "csv" | "pptx" | "txt";

export interface PdfConversion {
  blob: Blob;
  /** 1-based numbers of the pages that were read with OCR. */
  ocrPages: number[];
  ocrLanguages: OcrLanguage[];
  /** Pages whose text can't be trusted. Word and PowerPoint files keep them as a picture. */
  unreadPages: number[];
}

export interface ConvertPdfOptions extends ReadPdfOptions {
  /** Every page is read; the file is being written. */
  onWriting?: () => void;
}

export async function convertPdf(file: File, target: PdfTarget, options: ConvertPdfOptions = {}): Promise<PdfConversion> {
  const { readPdfPages } = await import("./layout/read-pages");
  const { pages, ocrPages, ocrLanguages } = await readPdfPages(file, options, { images: target === "docx" ? "document" : target === "pptx" ? "slides" : "none" });
  options.onWriting?.();
  let blob: Blob;
  if (target === "docx") blob = await (await import("./layout/word-writer")).writeWord(pages);
  else if (target === "xlsx") blob = await (await import("./layout/excel-writer")).writeExcel(pages);
  else if (target === "pptx") blob = await (await import("./layout/pptx-writer")).writePowerPoint(pages);
  // The mark at the start tells Excel and older Windows programs that the text is UTF-8.
  else if (target === "csv") blob = new Blob(["\ufeff", (await import("./layout/excel-writer")).writeCsv(pages)], { type: "text/csv;charset=utf-8" });
  else blob = new Blob(["\ufeff", (await import("./layout/text-writer")).writeText(pages)], { type: "text/plain;charset=utf-8" });
  return { blob, ocrPages, ocrLanguages, unreadPages: pages.filter((p) => p.illegible).map((p) => p.number) };
}
