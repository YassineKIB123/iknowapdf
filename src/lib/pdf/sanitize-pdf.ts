import { PDFDict, PDFDocument, PDFName, PDFStream } from "pdf-lib";
import { openPdfForEditing } from "./pdf-utils";
import { runQpdf } from "./qpdf";

interface SanitizeOptions {
  stripInfoDict: boolean;
  stripXmpAndRebuildXref: boolean;
  flattenForms: boolean;
}

function flattenFields(pdf: PDFDocument) {
  pdf.getForm().flatten();
  // pdf-lib can delete widget objects without removing their references from the page.
  for (const page of pdf.getPages()) {
    const annotations = page.node.Annots();
    if (!annotations) continue;
    for (let i = annotations.size() - 1; i >= 0; i--) {
      if (!(annotations.lookup(i) instanceof PDFDict)) annotations.remove(i);
    }
  }
}

export async function sanitizePdf(bytes: ArrayBuffer, options: SanitizeOptions): Promise<Uint8Array> {
  const opened = await openPdfForEditing(bytes);
  let pdf = opened.doc;

  if (options.flattenForms) {
    try {
      flattenFields(pdf);
    } catch {
      // pdf-lib gives up on forms with fields that have no look of their own. qpdf draws those itself.
      const { output } = await runQpdf(["--generate-appearances", "--flatten-annotations=all", "/in.pdf", "/out.pdf"], opened.bytes);
      if (!output?.length) throw new Error("The form fields in this PDF are damaged, so they can't be flattened.");
      pdf = await PDFDocument.load(output, { updateMetadata: false });
    }
  }
  if (options.stripInfoDict) delete pdf.context.trailerInfo.Info;

  if (options.stripXmpAndRebuildXref) {
    const metadata = PDFName.of("Metadata");
    const pieceInfo = PDFName.of("PieceInfo");
    const containers: PDFDict[] = [pdf.catalog, ...pdf.getPages().map((page) => page.node)];
    for (const [, object] of pdf.context.enumerateIndirectObjects()) {
      if (object instanceof PDFStream) containers.push(object.dict);
    }
    for (const dict of containers) {
      dict.delete(metadata);
      dict.delete(pieceInfo);
    }
  }

  const saved = await pdf.save({ useObjectStreams: true, updateFieldAppearances: false });
  if (!options.stripInfoDict && !options.stripXmpAndRebuildXref) return saved;

  // The PDF library still writes detached objects. The existing qpdf engine rewrites only
  // reachable objects, preserving the original page tree, annotations and AcroForm.
  const clean = await runQpdf(["/in.pdf", "/out.pdf"], saved);
  if ((clean.code !== 0 && clean.code !== 3) || !clean.output?.length) {
    throw new Error("The PDF could not be rewritten after removing metadata.");
  }
  return clean.output;
}

/** Makes the filled values of a form part of its pages. */
export async function flattenForm(file: File): Promise<{ bytes: Uint8Array; fields: number }> {
  const bytes = await file.arrayBuffer();
  let fields = 0;
  try {
    fields = (await openPdfForEditing(bytes, file.name)).doc.getForm().getFields().length;
  } catch (error: unknown) {
    if (error instanceof Error && error.name === "PdfUnreadableError") throw error;
  }
  return { bytes: await sanitizePdf(bytes, { stripInfoDict: false, stripXmpAndRebuildXref: false, flattenForms: true }), fields };
}
