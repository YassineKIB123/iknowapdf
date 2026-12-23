import { degrees, rgb, StandardFonts } from "pdf-lib";
import type { PDFDocument, PDFFont, PDFImage } from "pdf-lib";
import { getVisualPageSize, visualToPagePoint } from "./pdf-utils";

export type PageNumberPosition = "none" | "bottom-center" | "bottom-right" | "top-right";
export type WatermarkColor = "red" | "slate" | "blue";

export interface WatermarkOptions {
  text: string;
  color: WatermarkColor;
  opacity: number;
  pageNumbers: PageNumberPosition;
  /** Shown in "Page 1 of N"; defaults to the number of pages in `doc`. */
  totalPages?: number;
}

const COLORS: Record<WatermarkColor, [number, number, number]> = {
  red: [217, 31, 61],
  slate: [64, 71, 86],
  blue: [31, 89, 209],
};

const ANGLE = 35;
const COS = Math.cos((ANGLE * Math.PI) / 180);
const SIN = Math.sin((ANGLE * Math.PI) / 180);
const LINE_HEIGHT = 1.15;

/** Splits words into `count` lines of similar length. */
function balancedLines(text: string, count: number, widthOf: (s: string) => number): string[] | null {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < count) return null;
  let best: string[] | null = null;
  let bestWidth = Infinity;
  const pick = (from: number, left: number, lines: string[]) => {
    if (left === 1) {
      const all = [...lines, words.slice(from).join(" ")];
      const widest = Math.max(...all.map(widthOf));
      if (widest < bestWidth) {
        bestWidth = widest;
        best = all;
      }
      return;
    }
    for (let to = from + 1; to <= words.length - left + 1; to++) pick(to, left - 1, [...lines, words.slice(from, to).join(" ")]);
  };
  pick(0, count, []);
  return best;
}

/** Largest font size at which the slanted text stays inside the page, using up to three lines. */
function layoutText(text: string, pageWidth: number, pageHeight: number, widthAtOne: (s: string) => number) {
  const roomX = pageWidth * 0.92;
  const roomY = pageHeight * 0.92;
  const cap = Math.min(pageWidth, pageHeight) * 0.11;
  let best = { size: 0, lines: [text] };
  for (let count = 1; count <= 3; count++) {
    const lines = balancedLines(text, count, widthAtOne);
    if (!lines) break;
    const w = Math.max(...lines.map(widthAtOne));
    const h = lines.length * LINE_HEIGHT;
    const size = Math.min(cap, roomX / (w * COS + h * SIN), roomY / (w * SIN + h * COS));
    if (size > best.size * 1.15) best = { size, lines };
  }
  return best;
}

const FONT_STACK = 'system-ui, -apple-system, "Segoe UI", "Noto Sans", Arial, sans-serif';

/** The built-in PDF fonts only cover Western letters; other scripts are drawn by the browser instead. */
async function renderLine(text: string, color: WatermarkColor): Promise<{ png: ArrayBuffer; widthInEm: number }> {
  const px = 220;
  const canvas = document.createElement("canvas");
  let ctx = canvas.getContext("2d")!;
  ctx.font = `bold ${px}px ${FONT_STACK}`;
  const width = Math.ceil(ctx.measureText(text).width + px * 0.2);
  const scale = Math.min(1, 6000 / width);
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(px * 1.6 * scale);
  ctx = canvas.getContext("2d")!;
  ctx.scale(scale, scale);
  ctx.font = `bold ${px}px ${FONT_STACK}`;
  ctx.fillStyle = `rgb(${COLORS[color].join(",")})`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, width / 2, px * 0.8);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  canvas.width = 0;
  canvas.height = 0;
  if (!blob) throw new Error("The watermark text could not be drawn.");
  return { png: await blob.arrayBuffer(), widthInEm: width / px };
}

/** Draws the watermark and page numbers on every page of `doc`, where the reader sees them. */
export async function stampWatermark(doc: PDFDocument, options: WatermarkOptions): Promise<void> {
  const text = options.text.trim().replace(/\s+/g, " ");
  const pages = doc.getPages();
  const total = options.totalPages ?? pages.length;
  const [r, g, b] = COLORS[options.color].map((v) => v / 255);
  const bold = text ? await doc.embedFont(StandardFonts.HelveticaBold) : null;
  const regular = options.pageNumbers !== "none" ? await doc.embedFont(StandardFonts.Helvetica) : null;

  let encodable = true;
  try {
    bold?.widthOfTextAtSize(text, 10);
  } catch {
    encodable = false;
  }
  const measure = document.createElement("canvas").getContext("2d")!;
  measure.font = `bold 100px ${FONT_STACK}`;
  const widthAtOne = (s: string) => (encodable && bold ? bold.widthOfTextAtSize(s, 1) : measure.measureText(s).width / 100);
  const images = new Map<string, { image: PDFImage; widthInEm: number }>();

  for (const [index, page] of pages.entries()) {
    const { width, height } = getVisualPageSize(page);

    if (text) {
      const { size, lines } = layoutText(text, width, height, widthAtOne);
      for (const [row, line] of lines.entries()) {
        // Offset of this line's centre from the page centre, along the slanted "up" direction.
        const up = ((lines.length - 1) / 2 - row) * size * LINE_HEIGHT;
        const place = (lineWidth: number, below: number) =>
          visualToPagePoint(
            page,
            width / 2 - (lineWidth / 2) * COS - (up - below) * SIN,
            height / 2 - (lineWidth / 2) * SIN + (up - below) * COS
          );
        if (encodable) {
          const at = place(widthAtOne(line) * size, size * 0.36); // half the cap height
          page.drawText(line, { x: at.x, y: at.y, size, font: bold as PDFFont, color: rgb(r, g, b), opacity: options.opacity, rotate: degrees(ANGLE + at.rotation) });
        } else {
          if (!images.has(line)) {
            const { png, widthInEm } = await renderLine(line, options.color);
            images.set(line, { image: await doc.embedPng(png), widthInEm });
          }
          const { image, widthInEm } = images.get(line)!;
          const w = widthInEm * size;
          const h = (w * image.height) / image.width;
          const at = place(w, h / 2);
          page.drawImage(image, { x: at.x, y: at.y, width: w, height: h, opacity: options.opacity, rotate: degrees(ANGLE + at.rotation) });
        }
      }
    }

    if (regular) {
      const size = Math.max(8, Math.min(14, Math.min(width, height) * 0.016));
      const label = `Page ${index + 1} of ${total}`;
      const labelWidth = regular.widthOfTextAtSize(label, size);
      const x = options.pageNumbers === "bottom-center" ? (width - labelWidth) / 2 : width - labelWidth - 32;
      const y = options.pageNumbers === "top-right" ? height - 20 - size : 22;
      const at = visualToPagePoint(page, x, y);
      page.drawText(label, { x: at.x, y: at.y, size, font: regular, color: rgb(0.35, 0.38, 0.44), rotate: degrees(at.rotation) });
    }
  }
}
