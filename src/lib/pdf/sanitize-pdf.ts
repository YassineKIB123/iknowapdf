import { PDFDict, PDFDocument, PDFName, PDFStream } from "pdf-lib";
import { runQpdf } from "./qpdf";

interface SanitizeOptions {
  stripInfoDict: boolean;
  stripXmpAndRebuildXref: boolean;
  flattenForms: boolean;
}

export async function sanitizePdf(bytes: ArrayBuffer, options: SanitizeOptions): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });

  if (options.flattenForms) {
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
