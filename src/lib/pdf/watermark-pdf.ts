import { degrees, PDFArray, rgb, StandardFonts } from "pdf-lib";
import type { PDFDocument, PDFFont, PDFImage, PDFPage } from "pdf-lib";
import { getVisualPageSize, visualToPagePoint } from "./pdf-utils";
import { canvasBlob } from "@/lib/background";

export type PageNumberPosition = "none" | "bottom-center" | "bottom-right" | "top-right";
export type WatermarkFont = "sans" | "serif" | "mono";
/** Row (top, middle, bottom) and column (left, center, right), or all over the page. */
export type WatermarkPlace = "tl" | "tc" | "tr" | "ml" | "mc" | "mr" | "bl" | "bc" | "br" | "tile";

export interface WatermarkPicture {
  bytes: Uint8Array;
  kind: "png" | "jpg";
}

export interface WatermarkOptions {
  text: string;
  /** Drawn instead of the text. */
  picture?: WatermarkPicture;
  /** "#d91f3d" */
  color: string;
  font?: WatermarkFont;
  opacity: number;
  /** In degrees, counterclockwise. */
  angle?: number;
  /** 1 is as large as the page allows. */
  size?: number;
  place?: WatermarkPlace;
  /** Behind the text and pictures of the page. */
  under?: boolean;
  /** 0-based; all pages without it. Page numbers go on the same pages. */
  pages?: number[];
  pageNumbers: PageNumberPosition;
  /** Shown in "Page 1 of N"; defaults to the number of pages in `doc`. */
  totalPages?: number;
  /** Pages before the first one of `doc`, when it is only a part of the document. */
  pagesBefore?: number;
}

const FONTS = {
  sans: { standard: StandardFonts.HelveticaBold, stack: 'system-ui, -apple-system, "Segoe UI", "Noto Sans", Arial, sans-serif' },
  serif: { standard: StandardFonts.TimesRomanBold, stack: '"Times New Roman", "Noto Serif", "Noto Naskh Arabic", serif' },
  mono: { standard: StandardFonts.CourierBold, stack: '"Courier New", "Noto Sans Mono", monospace' },
};

const channels = (color: string) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) || 0);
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
function layoutText(text: string, pageWidth: number, pageHeight: number, { cos, sin }: { cos: number; sin: number }, widthAtOne: (s: string) => number) {
  const roomX = pageWidth * 0.92;
  const roomY = pageHeight * 0.92;
  const cap = Math.min(pageWidth, pageHeight) * 0.11;
  let best = { size: 0, lines: [text] };
  for (let count = 1; count <= 3; count++) {
    const lines = balancedLines(text, count, widthAtOne);
    if (!lines) break;
    const w = Math.max(...lines.map(widthAtOne));
    const h = lines.length * LINE_HEIGHT;
    const size = Math.min(cap, roomX / (w * cos + h * sin), roomY / (w * sin + h * cos));
    if (size > best.size * 1.15) best = { size, lines };
  }
  return best;
}

/** The built-in PDF fonts only cover Western letters; other scripts are drawn by the browser instead. */
async function renderLine(text: string, color: string, stack: string): Promise<{ png: ArrayBuffer; widthInEm: number }> {
  const px = 220;
  const canvas = document.createElement("canvas");
  let ctx = canvas.getContext("2d")!;
  ctx.font = `bold ${px}px ${stack}`;
  const width = Math.ceil(ctx.measureText(text).width + px * 0.2);
  const scale = Math.min(1, 6000 / width);
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(px * 1.6 * scale);
  ctx = canvas.getContext("2d")!;
  ctx.scale(scale, scale);
  ctx.font = `bold ${px}px ${stack}`;
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, width / 2, px * 0.8);
  const blob = await canvasBlob(canvas, "image/png");
  canvas.width = 0;
  canvas.height = 0;
  if (!blob) throw new Error("The watermark text could not be drawn.");
  return { png: await blob.arrayBuffer(), widthInEm: width / px };
}

type Point = { x: number; y: number };

/** Centers of the marks on a page of this size, for a mark that takes up `box`. */
function centersOf(place: WatermarkPlace, page: { width: number; height: number }, box: { width: number; height: number }): Point[] {
  const { width, height } = page;
  if (place === "tile") {
    const stepX = box.width + Math.max(24, width * 0.06);
    const stepY = box.height + Math.max(24, height * 0.05);
    const columns = Math.min(40, Math.ceil(width / stepX) + 1);
    const rows = Math.min(40, Math.ceil(height / stepY) + 1);
    // Every second row is moved by half a step. Marks at the edges are cut off by the page.
    return Array.from({ length: rows * columns }, (_, i) => {
      const row = Math.floor(i / columns);
      return { x: width / 2 + ((i % columns) - (columns - 1) / 2 + (row % 2 ? 0.25 : -0.25)) * stepX, y: height / 2 + ((rows - 1) / 2 - row) * stepY };
    });
  }
  const margin = Math.min(width, height) * 0.05;
  const [row, column] = place;
  return [
    {
      x: column === "l" ? margin + box.width / 2 : column === "r" ? width - margin - box.width / 2 : width / 2,
      y: row === "b" ? margin + box.height / 2 : row === "t" ? height - margin - box.height / 2 : height / 2,
    },
  ];
}

/** Draws the watermark and page numbers on the pages of `doc`, where the reader sees them. */
export async function stampWatermark(doc: PDFDocument, options: WatermarkOptions): Promise<void> {
  const { angle = 35, size: share = 1, place = "mc", font = "sans", picture, opacity } = options;
  const text = picture ? "" : options.text.trim().replace(/\s+/g, " ");
  const all = doc.getPages();
  const before = options.pagesBefore ?? 0;
  const total = options.totalPages ?? all.length;
  const [r, g, b] = channels(options.color).map((v) => v / 255);
  const { standard, stack } = FONTS[font];
  const bold = text ? await doc.embedFont(standard) : null;
  const mark = picture ? await (picture.kind === "png" ? doc.embedPng(picture.bytes) : doc.embedJpg(picture.bytes)) : null;
  const regular = options.pageNumbers !== "none" ? await doc.embedFont(StandardFonts.Helvetica) : null;
  const radians = (angle * Math.PI) / 180;
  const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
  /** What a slanted block takes up on the page. */
  const spread = { cos: Math.abs(cos), sin: Math.abs(sin) };
  const boxOf = (w: number, h: number) => ({ width: w * spread.cos + h * spread.sin, height: w * spread.sin + h * spread.cos });

  let encodable = true;
  try {
    bold?.widthOfTextAtSize(text, 10);
  } catch {
    encodable = false;
  }
  const measure = document.createElement("canvas").getContext("2d")!;
  measure.font = `bold 100px ${stack}`;
  const widthAtOne = (s: string) => (encodable && bold ? bold.widthOfTextAtSize(s, 1) : measure.measureText(s).width / 100);
  const images = new Map<string, { image: PDFImage; widthInEm: number }>();

  for (const index of options.pages ?? all.keys()) {
    const page = all[index];
    const { width, height } = getVisualPageSize(page);

    if (mark) {
      const full = boxOf(1, mark.height / mark.width);
      const w = Math.min((width * 0.9) / full.width, (height * 0.9) / full.height) * share;
      const h = (w * mark.height) / mark.width;
      for (const center of centersOf(place, { width, height }, boxOf(w, h))) {
        const at = visualToPagePoint(page, center.x - (w / 2) * cos + (h / 2) * sin, center.y - (w / 2) * sin - (h / 2) * cos);
        page.drawImage(mark, { x: at.x, y: at.y, width: w, height: h, opacity, rotate: degrees(angle + at.rotation) });
      }
    } else if (text) {
      const layout = layoutText(text, width, height, spread, widthAtOne);
      const { lines } = layout;
      const size = layout.size * share;
      const block = boxOf(Math.max(...lines.map(widthAtOne)) * size, lines.length * LINE_HEIGHT * size);
      for (const center of centersOf(place, { width, height }, block)) {
        for (const [row, line] of lines.entries()) {
          // Offset of this line's center from the block's center, along the slanted "up" direction.
          const up = ((lines.length - 1) / 2 - row) * size * LINE_HEIGHT;
          const start = (lineWidth: number, below: number) =>
            visualToPagePoint(page, center.x - (lineWidth / 2) * cos - (up - below) * sin, center.y - (lineWidth / 2) * sin + (up - below) * cos);
          if (encodable) {
            const at = start(widthAtOne(line) * size, size * 0.36); // half the cap height
            page.drawText(line, { x: at.x, y: at.y, size, font: bold as PDFFont, color: rgb(r, g, b), opacity, rotate: degrees(angle + at.rotation) });
          } else {
            if (!images.has(line)) {
              const { png, widthInEm } = await renderLine(line, options.color, stack);
              images.set(line, { image: await doc.embedPng(png), widthInEm });
            }
            const { image, widthInEm } = images.get(line)!;
            const w = widthInEm * size;
            const h = (w * image.height) / image.width;
            const at = start(w, h / 2);
            page.drawImage(image, { x: at.x, y: at.y, width: w, height: h, opacity, rotate: degrees(angle + at.rotation) });
          }
        }
      }
    }
    if (options.under && (mark || text)) sendBehind(page);

    if (regular) {
      const size = Math.max(8, Math.min(14, Math.min(width, height) * 0.016));
      const label = `Page ${index + 1 + before} of ${total}`;
      const labelWidth = regular.widthOfTextAtSize(label, size);
      const x = options.pageNumbers === "bottom-center" ? (width - labelWidth) / 2 : width - labelWidth - 32;
      const y = options.pageNumbers === "top-right" ? height - 20 - size : 22;
      const at = visualToPagePoint(page, x, y);
      page.drawText(label, { x: at.x, y: at.y, size, font: regular, color: rgb(0.35, 0.38, 0.44), rotate: degrees(at.rotation) });
    }
  }
}

/** pdf-lib adds what it draws after the page's own content, in one stream. That stream goes first instead. */
function sendBehind(page: PDFPage) {
  const contents = page.node.Contents();
  if (!(contents instanceof PDFArray) || contents.size() < 2) return;
  const drawn = contents.get(contents.size() - 1);
  contents.remove(contents.size() - 1);
  contents.insert(0, drawn);
  // Anything drawn from here on gets a stream of its own.
  (page as unknown as { contentStream?: unknown }).contentStream = undefined;
}
