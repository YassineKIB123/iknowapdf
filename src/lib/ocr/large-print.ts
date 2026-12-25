/**
 * Large print. Between ordinary text the engine passes over letters that are much larger, like the word
 * "INVOICE" at the top of a page. What was passed over is looked for here and read again on its own, smaller.
 */
import type { OcrLine } from "./ocr";

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The page is searched in a small copy, this long. */
const SMALL = 800;
/** Letters are read best at about this height. */
const LETTER = 44;
/** More places than this are parts of a picture. */
const MOST = 8;

const middle = (box: Box) => (box.y0 + box.y1) / 2;

/** Rows of large letters that aren't in any of the lines, in pixels of the page. */
function passedOver(canvas: HTMLCanvasElement, lines: OcrLine[]): Box[] {
  const scale = Math.min(1, SMALL / Math.max(canvas.width, canvas.height));
  const small = document.createElement("canvas");
  const width = (small.width = Math.max(1, Math.round(canvas.width * scale)));
  const height = (small.height = Math.max(1, Math.round(canvas.height * scale)));
  const context = small.getContext("2d", { willReadFrequently: true });
  if (!context) return [];
  context.drawImage(canvas, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  small.width = small.height = 0;

  const gray = new Uint8Array(width * height);
  const counts = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) counts[(gray[i] = (data[i * 4] * 77 + data[i * 4 + 1] * 150 + data[i * 4 + 2] * 29) >> 8)]++;
  let left = gray.length / 2;
  const paper = counts.findIndex((n) => (left -= n) < 0);
  if (paper < 100) return [];
  const ink = gray.map((value) => (value < paper * 0.7 ? 1 : 0));
  for (const line of lines) {
    const [x0, x1] = [Math.max(0, Math.floor(line.x0 * scale) - 2), Math.min(width, Math.ceil(line.x1 * scale) + 2)];
    for (let y = Math.max(0, Math.floor(line.y0 * scale) - 1); y < Math.min(height, line.y1 * scale + 1); y++) ink.fill(0, y * width + x0, y * width + x1);
  }

  const heights = lines.filter((l) => l.y1 > l.y0).map((l) => (l.rowHeight || l.y1 - l.y0) * scale).sort((a, b) => a - b);
  const usual = heights[heights.length >> 1] ?? 0;
  const least = Math.max(12, usual * 1.5);
  const letters: Box[] = [];
  const stack: number[] = [];
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start]) continue;
    const box = { x0: width, y0: height, x1: 0, y1: 0 };
    let count = 0;
    ink[start] = 0;
    stack.push(start);
    while (stack.length) {
      const at = stack.pop()!;
      const x = at % width;
      const y = (at - x) / width;
      count++;
      box.x0 = Math.min(box.x0, x);
      box.x1 = Math.max(box.x1, x + 1);
      box.y0 = Math.min(box.y0, y);
      box.y1 = Math.max(box.y1, y + 1);
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
          if (!ink[ny * width + nx]) continue;
          ink[ny * width + nx] = 0;
          stack.push(ny * width + nx);
        }
      }
    }
    const [w, h] = [box.x1 - box.x0, box.y1 - box.y0];
    // No lines, frames or solid areas.
    if (h >= least * 0.6 && h <= height * 0.3 && w <= h * 8 && count >= w * h * 0.12 && !(w > h * 0.7 && count > w * h * 0.85)) letters.push(box);
  }
  if (letters.length > 400) return [];

  const rows: (Box & { count: number })[] = [];
  for (const letter of letters.sort((a, b) => a.x0 - b.x0)) {
    const tall = letter.y1 - letter.y0;
    const row = rows.find((r) => Math.min(r.y1, letter.y1) - Math.max(r.y0, letter.y0) > Math.min(tall, r.y1 - r.y0) * 0.6 && letter.x0 - r.x1 < Math.max(tall, r.y1 - r.y0) * 1.2);
    if (!row) rows.push({ ...letter, count: 1 });
    else Object.assign(row, { x1: Math.max(row.x1, letter.x1), y0: Math.min(row.y0, letter.y0), y1: Math.max(row.y1, letter.y1), count: row.count + 1 });
  }
  const large = rows.filter((row) => row.y1 - row.y0 >= least && (row.count > 1 || row.x1 - row.x0 > (row.y1 - row.y0) * 1.5));
  return large.length > MOST ? [] : large.map(({ x0, y0, x1, y1 }) => ({ x0: x0 / scale, y0: y0 / scale, x1: x1 / scale, y1: y1 / scale }));
}

/** Adds the large print that was passed over to `lines`, where it stands on the page. True when there was any. */
export async function addLargePrint(canvas: HTMLCanvasElement, lines: OcrLine[], read: (part: HTMLCanvasElement) => Promise<OcrLine[]>): Promise<boolean> {
  const found = await Promise.all(
    passedOver(canvas, lines).map(async (box) => {
      const tall = box.y1 - box.y0;
      const scale = Math.min(1, LETTER / tall);
      const edge = tall * 0.5;
      const part = document.createElement("canvas");
      part.width = Math.ceil((box.x1 - box.x0 + edge * 2) * scale);
      part.height = Math.ceil((tall + edge * 2) * scale);
      const context = part.getContext("2d");
      if (!context) return [];
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, part.width, part.height);
      context.imageSmoothingQuality = "high";
      context.drawImage(canvas, (edge - box.x0) * scale, (edge - box.y0) * scale, canvas.width * scale, canvas.height * scale);
      const again = await read(part);
      part.width = part.height = 0;
      const [x, y] = [box.x0 - edge, box.y0 - edge];
      return again.flatMap((line) => {
        // Only what is surely a word: a drawing may look like letters.
        const words = line.words ?? [];
        const sure = words.reduce((sum, word) => sum + (word.confidence ?? 0), 0) / words.length;
        if (!(sure >= 80) || (line.text.match(/[\p{L}\p{N}]/gu) ?? []).length < 2 || line.y1 - line.y0 < LETTER * 0.4) return [];
        return [
          {
            ...line,
            x0: x + line.x0 / scale,
            x1: x + line.x1 / scale,
            y0: y + line.y0 / scale,
            y1: y + line.y1 / scale,
            rowHeight: line.rowHeight && line.rowHeight / scale,
            baseline: line.baseline && y + line.baseline / scale,
            words: words.map((word) => ({ ...word, x0: x + word.x0 / scale, x1: x + word.x1 / scale })),
          },
        ];
      });
    })
  );
  found.flat().forEach((line, i) => {
    const below = lines.findIndex((other) => middle(other) > middle(line) && other.x1 > line.x0 && other.x0 < line.x1);
    const next = below >= 0 ? below : lines.findIndex((other) => other.y0 > line.y1);
    lines.splice(next < 0 ? lines.length : next, 0, { ...line, paragraph: -1 - i });
  });
  return found.some((part) => part.length > 0);
}
