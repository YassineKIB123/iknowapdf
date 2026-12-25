/** Crop PDF: makes the visible part of pages smaller. The content itself isn't scaled or redrawn. */
import { PDFName } from "pdf-lib";
import type { PDFDocument } from "pdf-lib";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { getVisualPageSize, visualToPagePoint } from "./pdf-utils";
import type { Blackout } from "./redact-pdf";

/** The part that stays, as shares (0 to 1) of the page as it is shown, from the top left. */
export interface CropArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** `areas` by 0-based page index. */
export function cropPages(doc: PDFDocument, areas: ReadonlyMap<number, CropArea>) {
  for (const [index, area] of areas) {
    const page = doc.getPage(index);
    const { width, height } = getVisualPageSize(page);
    const a = visualToPagePoint(page, area.x * width, (1 - area.y - area.height) * height);
    const b = visualToPagePoint(page, (area.x + area.width) * width, (1 - area.y) * height);
    const box = [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y)] as const;
    // Some programs only look at the media box.
    page.setMediaBox(...box);
    page.setCropBox(...box);
    for (const other of ["BleedBox", "TrimBox", "ArtBox", "Thumb"]) page.node.delete(PDFName.of(other));
  }
}

/** What is cut off, as four strips around the area. They start a little further out, to keep letters the edge runs through. */
export function cutStrips(page: number, area: CropArea, size: { width: number; height: number }): Blackout[] {
  const gap = 1;
  const left = area.x * size.width - gap;
  const top = area.y * size.height - gap;
  const right = (area.x + area.width) * size.width + gap;
  const bottom = (area.y + area.height) * size.height + gap;
  // Things can stick out of the page.
  const far = Math.max(size.width, size.height);
  return [
    ...(left > 0 ? [{ page, x: -far, y: -far, width: left + far, height: size.height + 2 * far }] : []),
    ...(right < size.width ? [{ page, x: right, y: -far, width: size.width - right + far, height: size.height + 2 * far }] : []),
    ...(top > 0 ? [{ page, x: left, y: -far, width: right - left, height: top + far }] : []),
    ...(bottom < size.height ? [{ page, x: left, y: bottom, width: right - left, height: size.height - bottom + far }] : []),
  ];
}

const LONG_SIDE = 800;

/** The part of the page that isn't empty, with a small rim, or null for an empty page. */
export async function findContent(pdf: PDFDocumentProxy, number: number, rim = 0.012): Promise<CropArea | null> {
  const page = await pdf.getPage(number);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: LONG_SIDE / Math.max(base.width, base.height) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  const { width, height } = canvas;
  const { data } = ctx.getImageData(0, 0, width, height);
  canvas.width = canvas.height = 0;

  // The paper is the most common color along the edges.
  const counts = new Map<number, number>();
  const vote = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  };
  for (let x = 0; x < width; x++) for (const y of [1, height - 2]) vote(x, Math.max(0, y));
  for (let y = 0; y < height; y++) for (const x of [1, width - 2]) vote(Math.max(0, x), y);
  const [paper] = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a));
  const [r, g, b] = [((paper >> 8) & 15) * 16 + 8, ((paper >> 4) & 15) * 16 + 8, (paper & 15) * 16 + 8];

  const rows = new Uint32Array(height);
  const columns = new Uint32Array(width);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      if (Math.abs(data[i] - r) + Math.abs(data[i + 1] - g) + Math.abs(data[i + 2] - b) > 72) {
        rows[y]++;
        columns[x]++;
      }
    }
  }
  // A single dot is dust, not content.
  const span = (counted: Uint32Array) => {
    const used = (i: number) => counted[i] + (counted[i + 1] ?? 0) >= 3;
    let from = 0;
    while (from < counted.length && !used(from)) from++;
    let to = counted.length - 1;
    while (to > from && !(counted[to] + (counted[to - 1] ?? 0) >= 3)) to--;
    return from < counted.length ? [from, to + 1] : null;
  };
  const across = span(columns);
  const down = span(rows);
  if (!across || !down) return null;
  const edge = rim * Math.max(width, height);
  const x0 = Math.max(0, across[0] - edge) / width;
  const x1 = Math.min(width, across[1] + edge) / width;
  const y0 = Math.max(0, down[0] - edge) / height;
  const y1 = Math.min(height, down[1] + edge) / height;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export function around(areas: CropArea[]): CropArea | null {
  if (!areas.length) return null;
  const x = Math.min(...areas.map((a) => a.x));
  const y = Math.min(...areas.map((a) => a.y));
  return { x, y, width: Math.max(...areas.map((a) => a.x + a.width)) - x, height: Math.max(...areas.map((a) => a.y + a.height)) - y };
}
