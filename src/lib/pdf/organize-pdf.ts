/** Builds a PDF from pages of one or more files, in any order, with turned, repeated and blank pages. */
import type { PDFDocument } from "pdf-lib";
import { degrees } from "pdf-lib";
import { selectPdfPages } from "./pdf-page-selection";
import { getVisualPageSize, openPdfForEditing } from "./pdf-utils";

export interface Sheet {
  id: number;
  /** Where the page comes from. A blank page has none. */
  from?: { source: number; index: number };
  /** Clockwise, on top of the page's own rotation. */
  turn: 0 | 90 | 180 | 270;
}

const A4: [number, number] = [595.28, 841.89];

/** `sources` are the bytes of the PDFs that the sheets refer to. */
export async function buildFromSheets(sheets: Sheet[], sources: Uint8Array[]): Promise<Uint8Array> {
  const opened = new Map<string, { doc: PDFDocument; bytes: Uint8Array }>();
  const uses = new Map<string, number>();
  const parts: { doc: PDFDocument; bytes: Uint8Array; indices: number[] }[] = [];
  for (const { from } of sheets) {
    if (!from) continue;
    // The second copy of a page comes from a second copy of the file, so that both keep their own form fields.
    const page = `${from.source}-${from.index}`;
    const copy = uses.get(page) ?? 0;
    uses.set(page, copy + 1);
    const key = `${from.source}-${copy}`;
    let file = opened.get(key);
    if (!file) opened.set(key, (file = await openPdfForEditing(sources[from.source])));
    const last = parts[parts.length - 1];
    if (last?.doc === file.doc) last.indices.push(from.index);
    else parts.push({ ...file, indices: [from.index] });
  }

  let bytes: Uint8Array | null = parts.length ? await selectPdfPages(parts, false) : null;
  if (bytes && sheets.every(({ from, turn }) => from && !turn)) return bytes;

  const { PDFDocument } = await import("pdf-lib");
  const doc = bytes ? (await openPdfForEditing(bytes)).doc : await PDFDocument.create();
  sheets.forEach(({ from, turn }, at) => {
    if (!from) {
      // As large as its neighbor.
      const neighbor = at > 0 ? doc.getPage(at - 1) : doc.getPageCount() ? doc.getPage(0) : null;
      const size = neighbor ? getVisualPageSize(neighbor) : null;
      doc.insertPage(at, size ? [size.width, size.height] : A4);
    }
    if (turn) {
      const page = doc.getPage(at);
      page.setRotation(degrees((page.getRotation().angle + turn) % 360));
    }
  });
  bytes = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  return bytes;
}
