/** Converts Office and text files to PDF in the browser. */
export interface OfficePdf {
  bytes: Uint8Array;
  /** Pictures left out because browsers can't read their format (WMF, EMF, TIFF). */
  skippedImages: number;
  /** Slides marked as hidden, left out like PowerPoint does when presenting. */
  hiddenSlides?: number;
}

export async function officeToPdf(file: File): Promise<OfficePdf> {
  if (/\.(pptx|ppsx|potx|pptm)$/i.test(file.name)) return (await import("./pptx-html")).slidesToPdf(file);
  if (/\.(xlsx|xlsm|xltx|xltm)$/i.test(file.name)) {
    const book = await (await import("./xlsx-read")).readXlsx(file);
    const bytes = await (await import("./sheet-html")).workbookToPdf(book, file.name);
    return { bytes, skippedImages: book.pkg?.skippedImages.size ?? 0 };
  }
  if (/\.(doc|dot|ppt|pps|pot|xls)$/i.test(file.name)) {
    // Some programs save new files under the old name.
    const start = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    if (start[0] === 0x50 && start[1] === 0x4b) return officeToPdf(new File([file], `${file.name}x`));
    if (/\.p\w\w$/i.test(file.name)) return (await import("./pptx-html")).slidesToPdf(file);
  }
  if (/\.xls$/i.test(file.name)) {
    const { book, skipped } = await (await import("./xls-read")).readXls(file);
    return { bytes: await (await import("./sheet-html")).workbookToPdf(book, file.name), skippedImages: skipped };
  }
  if (/\.(csv|tsv)$/i.test(file.name)) return { bytes: await (await import("./sheet-html")).workbookToPdf(await (await import("./csv-read")).readCsv(file), file.name), skippedImages: 0 };
  if (/\.(md|markdown)$/i.test(file.name)) return { bytes: await (await import("./text-html")).markdownToPdf(file), skippedImages: 0 };
  if (/\.(txt|text|log|json|xml)$/i.test(file.name)) return { bytes: await (await import("./text-html")).textFileToPdf(file), skippedImages: 0 };
  return (await import("./docx-html")).wordFileToPdf(file);
}
