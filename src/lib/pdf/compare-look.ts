/** Compares what two pages look like, pixel by pixel: for drawings, pictures and scans. */
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Box } from "./layout/page-content";

export interface LookComparison {
  /** Both pages on top of each other: only before in red, only after in blue. */
  canvas: HTMLCanvasElement;
  /** Shares of the canvas that differ. */
  spots: Box[];
  /** 0-1: how much of what is drawn differs. */
  share: number;
}

export const ONLY_BEFORE = "#dc2626";
export const ONLY_AFTER = "#2563eb";

const LONG_SIDE = 1500;

interface Sheet {
  width: number;
  height: number;
  /** 0 is white. */
  dark: Uint8Array;
}

async function draw(pdf: PDFDocumentProxy, number: number, scale: number, width: number, height: number): Promise<Sheet> {
  const page = await pdf.getPage(number);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Your browser couldn't create an image canvas.");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  await page.render({ canvas, canvasContext: context, viewport: page.getViewport({ scale }) }).promise;
  page.cleanup();
  const { data } = context.getImageData(0, 0, width, height);
  canvas.width = canvas.height = 0;
  const dark = new Uint8Array(width * height);
  for (let i = 0; i < dark.length; i++) dark[i] = 255 - Math.round(data[i * 4] * 0.3 + data[i * 4 + 1] * 0.59 + data[i * 4 + 2] * 0.11);
  return { width, height, dark };
}

/** A smaller copy, for finding out how far a scan is off. */
function shrink({ width, height, dark }: Sheet, by: number): Sheet {
  const [w, h] = [Math.floor(width / by), Math.floor(height / by)];
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let dy = 0; dy < by; dy++) for (let dx = 0; dx < by; dx++) sum += dark[(y * by + dy) * width + x * by + dx];
      out[y * w + x] = sum / (by * by);
    }
  }
  return { width: w, height: h, dark: out };
}

function distance(a: Sheet, b: Sheet, dx: number, dy: number, step = 1): number {
  let sum = 0;
  let count = 0;
  for (let y = Math.max(0, -dy); y < Math.min(a.height, b.height - dy); y += step) {
    for (let x = Math.max(0, -dx); x < Math.min(a.width, b.width - dx); x += step) {
      sum += Math.abs(a.dark[y * a.width + x] - b.dark[(y + dy) * b.width + x + dx]);
      count++;
    }
  }
  return count ? sum / count : Infinity;
}

/** How far `b` has to move to lie on `a`: two scans never sit in quite the same place. */
function offset(a: Sheet, b: Sheet): [number, number] {
  const still = distance(a, b, 0, 0, 2);
  if (still < 0.3) return [0, 0];
  const search = (from: Sheet, to: Sheet, [cx, cy]: [number, number], reach: number, step: number): [number, number] => {
    let best: [number, number] = [cx, cy];
    let least = Infinity;
    for (let dy = cy - reach; dy <= cy + reach; dy++) {
      for (let dx = cx - reach; dx <= cx + reach; dx++) {
        const own = distance(from, to, dx, dy, step);
        if (own < least) [least, best] = [own, [dx, dy]];
      }
    }
    return best;
  };
  const rough = search(shrink(a, 6), shrink(b, 6), [0, 0], 8, 1);
  const best = search(a, b, [rough[0] * 6, rough[1] * 6], 5, 5);
  return distance(a, b, best[0], best[1], 2) < still * 0.8 ? best : [0, 0];
}

export async function compareLook(before: { pdf: PDFDocumentProxy; page: number } | null, after: { pdf: PDFDocumentProxy; page: number } | null): Promise<LookComparison> {
  const sizes = await Promise.all([before, after].map(async (side) => side && (await side.pdf.getPage(side.page)).getViewport({ scale: 1 })));
  const [wide, tall] = [Math.max(...sizes.map((s) => s?.width ?? 0)), Math.max(...sizes.map((s) => s?.height ?? 0))];
  const scale = Math.min(3, LONG_SIDE / Math.max(wide, tall));
  const [width, height] = [Math.max(1, Math.round(wide * scale)), Math.max(1, Math.round(tall * scale))];
  const blank = (): Sheet => ({ width, height, dark: new Uint8Array(width * height) });
  const a = before ? await draw(before.pdf, before.page, scale, width, height) : blank();
  const b = after ? await draw(after.pdf, after.page, scale, width, height) : blank();
  const [dx, dy] = before && after ? offset(a, b) : [0, 0];
  const moved = dx || dy ? blank() : b;
  if (dx || dy) {
    for (let y = Math.max(0, -dy); y < Math.min(height, height - dy); y++) for (let x = Math.max(0, -dx); x < Math.min(width, width - dx); x++) moved.dark[y * width + x] = b.dark[(y + dy) * width + x + dx];
  }

  /** The darkest and lightest around every pixel: edges are drawn a little differently every time. */
  const around = (sheet: Sheet) => {
    const [high, low] = [new Uint8Array(sheet.dark), new Uint8Array(sheet.dark)];
    for (const step of [1, width]) {
      const [h, l] = [high.slice(), low.slice()];
      for (let i = step; i < h.length - step; i++) {
        high[i] = Math.max(h[i - step], h[i], h[i + step]);
        low[i] = Math.min(l[i - step], l[i], l[i + step]);
      }
    }
    return { high, low };
  };
  const [nearA, nearB] = [around(a), around(moved)];
  const LIMIT = 60;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  const image = context.createImageData(width, height);
  const cell = 12;
  const [columns, rows] = [Math.ceil(width / cell), Math.ceil(height / cell)];
  const marks = new Uint16Array(columns * rows);
  let ink = 0;
  let differs = 0;
  const colors = [ONLY_BEFORE, ONLY_AFTER].map((c) => [1, 3, 5].map((at) => parseInt(c.slice(at, at + 2), 16)));
  for (let i = 0; i < a.dark.length; i++) {
    const [p, q] = [a.dark[i], moved.dark[i]];
    if (p > 40 || q > 40) ink++;
    const only = p - nearB.high[i] > LIMIT || nearB.low[i] - p > LIMIT ? (p > q ? 0 : 1) : q - nearA.high[i] > LIMIT || nearA.low[i] - q > LIMIT ? (q > p ? 1 : 0) : -1;
    let rgb: number[];
    if (only >= 0) {
      differs++;
      marks[Math.floor(Math.floor(i / width) / cell) * columns + Math.floor((i % width) / cell)]++;
      const strength = Math.min(1, Math.abs(p - q) / 160 + 0.25);
      rgb = colors[only].map((v) => 255 - (255 - v) * strength);
    } else {
      // What is the same stays visible, but steps back.
      const shade = 255 - Math.max(p, q) * 0.45;
      rgb = [shade, shade, shade];
    }
    image.data.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
  }
  context.putImageData(image, 0, 0);
  return { canvas, spots: spotsOf(marks, columns, rows, cell, width, height), share: ink ? differs / ink : 0 };
}

/** Boxes around the places that differ. */
function spotsOf(marks: Uint16Array, columns: number, rows: number, cell: number, width: number, height: number): Box[] {
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < columns && y < rows && marks[y * columns + x] >= 3;
  const seen = new Uint8Array(marks.length);
  const spots: Box[] = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      if (!on(x, y) || seen[y * columns + x]) continue;
      let [x0, x1, y0, y1] = [x, x, y, y];
      const open = [[x, y]];
      seen[y * columns + x] = 1;
      while (open.length) {
        const [cx, cy] = open.pop()!;
        [x0, x1, y0, y1] = [Math.min(x0, cx), Math.max(x1, cx), Math.min(y0, cy), Math.max(y1, cy)];
        for (let ny = cy - 2; ny <= cy + 2; ny++) {
          for (let nx = cx - 2; nx <= cx + 2; nx++) {
            if (!on(nx, ny) || seen[ny * columns + nx]) continue;
            seen[ny * columns + nx] = 1;
            open.push([nx, ny]);
          }
        }
      }
      spots.push({ x: (x0 * cell - 4) / width, y: (y0 * cell - 4) / height, width: ((x1 - x0 + 1) * cell + 8) / width, height: ((y1 - y0 + 1) * cell + 8) / height });
    }
  }
  return spots.sort((p, q) => p.y - q.y || p.x - q.x);
}
