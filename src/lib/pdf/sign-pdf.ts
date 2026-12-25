import { rgb, degrees, StandardFonts } from "pdf-lib";
import type { PDFDocument, PDFFont, PDFImage } from "pdf-lib";
import { textToPicture, type PlacedPicture } from "@/lib/image/signature";
import { hasSignature } from "./editor/fields";
import { ensureUnlockedPdf, getVisualPageSize, openPdfForEditing, visualToPagePoint } from "./pdf-utils";
import { stampWatermark } from "./watermark-pdf";

/** A signature or stamp on a page. Position and width are shares of the page as the reader sees it. */
export interface PlacedMark {
  id: string;
  page: number;
  picture: PlacedPicture;
  /** What the picture says, for text that can still be changed. */
  text?: string;
  x: number;
  y: number;
  width: number;
}

export interface SignedPdf {
  bytes: Uint8Array;
  /** SHA-256 of `bytes`, when a record page was asked for. */
  fingerprint: string | null;
  /** The PDF already had a certificate-based signature, which any change makes invalid. */
  wasSigned: boolean;
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

const pictureBytes = (src: string) => Uint8Array.from(atob(src.slice(src.indexOf(",") + 1)), (c) => c.charCodeAt(0));

/** Writes one line; text the built-in fonts can't show is drawn by the browser. Too long text is cut in the middle. */
async function drawValue(doc: PDFDocument, text: string, x: number, y: number, size: number, font: PDFFont, room: number) {
  const page = doc.getPages()[doc.getPageCount() - 1];
  const color = rgb(0.1, 0.12, 0.16);
  try {
    let shown = text;
    for (let keep = text.length - 1; keep > 4 && font.widthOfTextAtSize(shown, size) > room; keep--) shown = `${text.slice(0, Math.ceil(keep / 2))}...${text.slice(-Math.floor(keep / 2))}`;
    page.drawText(shown, { x, y, size, font, color });
  } catch {
    const picture = textToPicture(text, "#1a1f29", "SIZE system-ui, sans-serif", 60);
    if (!picture) return;
    const image = await doc.embedPng(pictureBytes(picture.src));
    const scale = Math.min(size / 60, room / picture.width);
    page.drawImage(image, { x, y: y - size * 0.2, width: picture.width * scale, height: picture.height * scale });
  }
}

/** A last page that says what was signed and when. It only lists things the reader can check. */
async function addRecordPage(doc: PDFDocument, file: File, original: Uint8Array, marks: PlacedMark[]) {
  const pageCount = doc.getPageCount();
  const fingerprint = await sha256(original);
  const [regular, bold, mono] = await Promise.all([StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.Courier].map((f) => doc.embedFont(f)));
  const page = doc.addPage([595.28, 841.89]);
  const left = 56;
  const room = 595.28 - left * 2;
  const grey = rgb(0.35, 0.39, 0.46);
  const line = (y: number) => page.drawLine({ start: { x: left, y }, end: { x: left + room, y }, thickness: 0.75, color: rgb(0.8, 0.83, 0.87) });

  page.drawText("Signing record", { x: left, y: 762, size: 20, font: bold, color: rgb(0.06, 0.09, 0.16) });
  line(744);
  const signedPages = [...new Set(marks.map((m) => m.page))].sort((a, b) => a - b);
  const rows: [string, string][] = [
    ["File", file.name],
    ["Pages", String(pageCount)],
    ["Signed on", `${new Date().toISOString().slice(0, 19).replace("T", " ")} UTC`],
    ["Signatures and stamps", marks.length ? `${marks.length} (page ${signedPages.join(", ")})` : "None"],
    ["Type of signature", "Electronic signature placed as a picture, without a certificate"],
  ];
  let y = 718;
  for (const [label, value] of rows) {
    page.drawText(label, { x: left, y, size: 10, font: regular, color: grey });
    await drawValue(doc, value, left + 140, y, 10, regular, room - 140);
    y -= 24;
  }
  line(y + 8);
  y -= 16;
  page.drawText("SHA-256 fingerprint of the original file", { x: left, y, size: 10, font: bold, color: rgb(0.1, 0.12, 0.16) });
  page.drawText(fingerprint, { x: left, y: y - 18, size: 9, font: mono, color: rgb(0.1, 0.12, 0.16) });
  for (const [i, text] of ["This value belongs to the file as it was before signing. Anyone who has that file can", "calculate its SHA-256 and compare: if a single byte is different, the values don't match."].entries())
    page.drawText(text, { x: left, y: y - 40 - i * 13, size: 9, font: regular, color: grey });
}

/** Puts the marks where they were placed on screen, plus an optional watermark and record page. */
export async function signPdf(file: File, marks: PlacedMark[], watermark: string, record: boolean): Promise<SignedPdf> {
  const unlocked = await ensureUnlockedPdf(file);
  const { doc } = await openPdfForEditing(await unlocked.arrayBuffer(), file.name);
  const wasSigned = hasSignature(doc);
  const pages = doc.getPages();

  if (watermark.trim()) await stampWatermark(doc, { text: watermark, color: "#d91f3d", opacity: 0.16, pageNumbers: "none" });

  const images = new Map<string, PDFImage>();
  for (const { page: number, picture, ...at } of marks) {
    const page = pages[number - 1];
    if (!page) continue;
    let image = images.get(picture.src);
    if (!image) {
      const bytes = pictureBytes(picture.src);
      image = await (picture.src.startsWith("data:image/jpeg") ? doc.embedJpg(bytes) : doc.embedPng(bytes));
      images.set(picture.src, image);
    }
    const sheet = getVisualPageSize(page);
    const width = at.width * sheet.width;
    const height = (width * picture.height) / picture.width;
    const { x, y, rotation } = visualToPagePoint(page, at.x * sheet.width, (1 - at.y) * sheet.height - height);
    page.drawImage(image, { x, y, width, height, rotate: degrees(rotation) });
  }

  if (record) await addRecordPage(doc, file, new Uint8Array(await file.arrayBuffer()), marks);
  const bytes = await doc.save({ useObjectStreams: true });
  return { bytes, fingerprint: record ? await sha256(bytes) : null, wasSigned };
}
