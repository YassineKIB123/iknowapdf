/** Both versions side by side in one PDF, with the changes marked. */
import { BlendMode, PDFDocument, rgb, StandardFonts } from "pdf-lib";
import type { PDFEmbeddedPage, PDFFont, PDFPage } from "pdf-lib";
import { invert } from "./content-stream";
import type { Change, PlacedBox } from "./compare-text";
import { ONLY_AFTER, ONLY_BEFORE } from "./compare-look";
import { flattenPdf } from "./flatten-pdf";
import { visualMatrix } from "./page-overlay";
import { getVisualPageSize, visualToPagePoint } from "./pdf-utils";

const GAP = 24;
const HEAD = 30;

const colorOf = (hex: string) => rgb(...([1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]));

/** Standard fonts only have Western letters. */
const writable = (font: PDFFont, text: string, room: number, size: number) => {
  const known = new Set(font.getCharacterSet());
  let out = [...text].map((c) => (known.has(c.codePointAt(0)!) ? c : "?")).join("");
  while (out.length > 4 && font.widthOfTextAtSize(out, size) > room) out = `${out.replace(/…$/, "").slice(0, -1)}…`;
  return out;
};

export async function writeReport(before: { bytes: Uint8Array; name: string }, after: { bytes: Uint8Array; name: string }, changes: Change[], pairs: [number | null, number | null][], onProgress: (done: number, total: number) => void): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const sides = await Promise.all(
    [before, after].map(async ({ bytes, name }) => {
      // What is filled in and stamped on belongs to the page.
      const flat = await flattenPdf(bytes, name, { fields: true, comments: true });
      return PDFDocument.load(flat.bytes, { updateMetadata: false });
    })
  );
  const marks = [changes.flatMap((c) => c.before.boxes), changes.flatMap((c) => c.after.boxes)];
  const places = [changes.filter((c) => !c.before.boxes.length).map((c) => c.before.at), changes.filter((c) => !c.after.boxes.length).map((c) => c.after.at)];
  const colors = [colorOf(ONLY_BEFORE), colorOf(ONLY_AFTER)];

  // Embedded in one go, so that pages go on sharing their fonts.
  const pictures = await Promise.all(
    sides.map(async (side) => {
      const drawn = side.getPages().filter((page) => page.node.Contents());
      const boxes = drawn.map((page) => {
        const { width, height } = getVisualPageSize(page);
        const [a, b] = [visualToPagePoint(page, 0, 0), visualToPagePoint(page, width, height)];
        return { left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), bottom: Math.min(a.y, b.y), top: Math.max(a.y, b.y) };
      });
      const embedded = await doc.embedPages(drawn, boxes, drawn.map((page) => invert(visualMatrix(page)) as [number, number, number, number, number, number]));
      return new Map<PDFPage, PDFEmbeddedPage>(drawn.map((page, i) => [page, embedded[i]]));
    })
  );

  for (const [index, pair] of pairs.entries()) {
    onProgress(index, pairs.length);
    const pages: (PDFPage | null)[] = pair.map((number, side) => (number ? sides[side].getPage(number - 1) : null));
    const sizes = pages.map((page) => page && getVisualPageSize(page));
    const usual = sizes.find(Boolean)!;
    const widths = sizes.map((s) => s?.width ?? usual.width);
    const height = Math.max(...sizes.map((s) => s?.height ?? 0));
    const sheet = doc.addPage([widths[0] + widths[1] + GAP * 3, height + HEAD + GAP]);
    sheet.drawRectangle({ x: 0, y: 0, width: sheet.getWidth(), height: sheet.getHeight(), color: rgb(0.93, 0.94, 0.95) });
    for (const side of [0, 1]) {
      const [page, size, number] = [pages[side], sizes[side], pair[side]];
      const left = side ? widths[0] + GAP * 2 : GAP;
      const label = number ? `${side ? "New" : "Old"}: ${[before, after][side].name}, page ${number}` : `${side ? "New" : "Old"}: no matching page`;
      sheet.drawText(writable(font, label, widths[side], 10), { x: left, y: height + GAP + 9, size: 10, font, color: colors[side] });
      if (!page || !size) continue;
      const bottom = GAP + height - size.height;
      sheet.drawRectangle({ x: left, y: bottom, width: size.width, height: size.height, color: rgb(1, 1, 1) });
      const picture = pictures[side].get(page);
      if (picture) sheet.drawPage(picture, { x: left, y: bottom, xScale: 1, yScale: 1 });
      const place = (b: PlacedBox) => ({ x: left + b.x, y: bottom + size.height - b.y - b.height, width: b.width, height: b.height });
      for (const b of marks[side]) if (b.page === number) sheet.drawRectangle({ ...place(b), color: colors[side], opacity: 0.28, blendMode: BlendMode.Multiply });
      for (const b of places[side]) if (b?.page === number) sheet.drawRectangle({ ...place(b), width: 1.5, color: colors[1 - side] });
    }
  }
  return doc.save({ useObjectStreams: true });
}
