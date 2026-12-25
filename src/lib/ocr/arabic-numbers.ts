/**
 * Numbers in Arabic lines. Tesseract keeps only the last digit of a number that opens a right-to-left
 * line, reads "45%" as "9645" and hardly knows the digits ٠-٩. The first is cured by a second reading
 * with a word of the same page placed to the right of the number, so that it no longer stands at the
 * edge. The other two are read here, by comparing the shapes with the fonts of the device.
 */
import type { OcrLine } from "./ocr";

type Word = NonNullable<OcrLine["words"]>[number];

const ARABIC_LETTER = /[\u0621-\u064A\u066E-\u06D3\uFB50-\uFDFF\uFE70-\uFEFC]/;
const ARABIC_WORD = /^[\u0621-\u064A]{3,}$/;
const DIGIT = /[0-9\u0660-\u0669\u06F0-\u06F9]/;

const LATIN = "0123456789";
const INDIC = "٠١٢٣٤٥٦٧٨٩";
const MARKS = "%٪.,:/-()";
const FONTS = ["Arial", "Times New Roman", "Tahoma", "Segoe UI", "Geeza Pro", "Noto Naskh Arabic", "Noto Sans Arabic", "Calibri", "Traditional Arabic", "Amiri", "serif", "sans-serif"];

const GRID = 14;

interface Shape {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** How much of each cell of a GRID x GRID raster is ink, stretched over the whole shape. */
  ink: Float32Array;
}

interface Template extends Shape {
  text: string;
  /** Height of a tall digit of the same font; the shape is measured in it, from the baseline. */
  digit: number;
}

interface Bitmap {
  width: number;
  height: number;
  /** 1 where there is ink. */
  ink: Uint8Array;
}

/** Connected pieces of ink, from left to right. */
function piecesOf({ width, height, ink }: Bitmap, smallest: number): { x0: number; y0: number; x1: number; y1: number; label: number }[] & { labels?: Int32Array } {
  const labels = new Int32Array(width * height);
  const stack: number[] = [];
  const pieces: ReturnType<typeof piecesOf> = [];
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start] || labels[start]) continue;
    const label = pieces.length + 1;
    const box = { x0: width, y0: height, x1: 0, y1: 0, label };
    let count = 0;
    labels[start] = label;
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
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const next = ny * width + nx;
          if (ink[next] && !labels[next]) {
            labels[next] = label;
            stack.push(next);
          }
        }
      }
    }
    if (count >= smallest) pieces.push(box);
    else pieces.push({ ...box, x0: -1 });
  }
  const kept: ReturnType<typeof piecesOf> = pieces.filter((p) => p.x0 >= 0).sort((a, b) => a.x0 - b.x0);
  kept.labels = labels;
  return kept;
}

/** The raster of some pieces together. */
function shapeOf({ width }: Bitmap, labels: Int32Array, pieces: { x0: number; y0: number; x1: number; y1: number; label: number }[]): Shape {
  const x0 = Math.min(...pieces.map((p) => p.x0));
  const y0 = Math.min(...pieces.map((p) => p.y0));
  const x1 = Math.max(...pieces.map((p) => p.x1));
  const y1 = Math.max(...pieces.map((p) => p.y1));
  const own = new Set(pieces.map((p) => p.label));
  const ink = new Float32Array(GRID * GRID);
  const [stepX, stepY] = [(x1 - x0) / GRID, (y1 - y0) / GRID];
  // Every cell looks at the pixels it covers, at least one.
  for (let row = 0; row < GRID; row++) {
    const top = Math.floor(y0 + row * stepY);
    const bottom = Math.max(top + 1, Math.ceil(y0 + (row + 1) * stepY));
    for (let column = 0; column < GRID; column++) {
      const left = Math.floor(x0 + column * stepX);
      const right = Math.max(left + 1, Math.ceil(x0 + (column + 1) * stepX));
      let dark = 0;
      for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) if (own.has(labels[y * width + x])) dark++;
      ink[row * GRID + column] = dark / ((bottom - top) * (right - left));
    }
  }
  return { x0, y0, x1, y1, ink };
}

let templates: Template[] | null = null;

/** The signs in every font the device has. Fonts it doesn't have come out as copies of another one. */
function signTemplates(): Template[] {
  if (templates) return templates;
  templates = [];
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size * 2;
  canvas.height = size * 2;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return templates;
  const seen = new Set<string>();
  const baseline = Math.round(size * 1.4);
  for (const font of FONTS) {
    for (const weight of ["400", "700"]) {
      const drawn = [...LATIN, ...INDIC, ...MARKS].map((text) => {
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = "#000";
        context.direction = "ltr";
        context.font = `${weight} ${size}px "${font}", ${font === "serif" ? "serif" : "sans-serif"}`;
        context.fillText(text, size * 0.4, baseline);
        const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
        const bitmap: Bitmap = { width: canvas.width, height: canvas.height, ink: new Uint8Array(canvas.width * canvas.height) };
        for (let i = 0; i < bitmap.ink.length; i++) bitmap.ink[i] = data[i * 4] < 128 ? 1 : 0;
        const pieces = piecesOf(bitmap, 3);
        return pieces.length ? { text, shape: shapeOf(bitmap, pieces.labels!, pieces) } : null;
      });
      const heightOf = (text: string) => {
        const shape = drawn.find((d) => d?.text === text)?.shape;
        return shape ? shape.y1 - shape.y0 : 0;
      };
      const key = drawn.map((d) => (d ? `${d.shape.x1 - d.shape.x0},${d.shape.y0},${d.shape.y1}` : "-")).join(";");
      if (seen.has(key)) continue;
      seen.add(key);
      for (const d of drawn) {
        if (!d) continue;
        // Marks are used with the digits of either script.
        for (const digit of LATIN.includes(d.text) ? [heightOf("0")] : INDIC.includes(d.text) ? [heightOf("١")] : [heightOf("0"), heightOf("١")]) {
          if (digit) templates.push({ ...d.shape, y0: d.shape.y0 - baseline, y1: d.shape.y1 - baseline, text: d.text, digit });
        }
      }
    }
  }
  return templates;
}

/** 0 = the same shape at the same height above the line; from about 0.5 on it is another sign. */
function difference(shape: Shape, template: Template, digit: number, baseline: number): number {
  const width = (shape.x1 - shape.x0) / digit;
  const height = (shape.y1 - shape.y0) / digit;
  const ownWidth = (template.x1 - template.x0) / template.digit;
  const ownHeight = (template.y1 - template.y0) / template.digit;
  const sizes = Math.abs(width - ownWidth) + Math.abs(height - ownHeight);
  const middle = Math.abs((shape.y0 + shape.y1) / 2 - baseline - ((template.y0 + template.y1) / 2 / template.digit) * digit) / digit;
  if (sizes > 0.7 || middle > 0.35) return 1;
  let common = 0;
  let one = 0;
  let two = 0;
  for (let i = 0; i < shape.ink.length; i++) {
    const [a, b] = [shape.ink[i], template.ink[i]];
    common += a * b;
    one += a * a;
    two += b * b;
  }
  return 1 - common / Math.sqrt(one * two || 1) + sizes * 0.45 + middle * 0.6;
}

interface Figures {
  signs: { text: string; x0: number; x1: number }[];
  text: string;
  /** Mean difference to the best templates, and that of the sign that fits worst. */
  cost: number;
  worst: number;
  digits: number;
}

/** Reads a group of signs as digits of one script, or null when it can't be a number. */
function readFigures(bitmap: Bitmap, labels: Int32Array, pieces: ReturnType<typeof piecesOf>, script: string): Figures | null {
  const all = signTemplates().filter((t) => script.includes(t.text) || MARKS.includes(t.text));
  const shapes = new Map<string, Shape>();
  const shapeAt = (from: number, count: number) => {
    const key = `${from},${count}`;
    if (!shapes.has(key)) shapes.set(key, shapeOf(bitmap, labels, pieces.slice(from, from + count)));
    return shapes.get(key)!;
  };
  // The tall digits give the size and the line they stand on. Which ones are tall isn't known: try.
  const heights = pieces.map((p) => ({ height: p.y1 - p.y0, baseline: p.y1 })).sort((a, b) => b.height - a.height);
  const frames = heights.filter((h, i) => i < 6 && h.height > heights[0].height * 0.5 && !heights.slice(0, i).some((o) => Math.abs(o.height - h.height) < 2 && Math.abs(o.baseline - h.baseline) < 2));
  let best: Figures | null = null;
  for (const { height, baseline } of frames) {
    const reach: ({ cost: number; worst: number; signs: Figures["signs"] } | null)[] = [{ cost: 0, worst: 0, signs: [] }, ...pieces.map(() => null)];
    for (let from = 0; from < pieces.length; from++) {
      const before = reach[from];
      if (!before) continue;
      // Percent signs are three pieces, colons two.
      for (let count = 1; count <= 3 && from + count <= pieces.length; count++) {
        const shape = shapeAt(from, count);
        if (shape.x1 - shape.x0 > height * 1.6) break;
        // What stands above or below belongs to the same sign.
        const next = pieces[from + count];
        if (next && Math.min(next.x1, shape.x1) - Math.max(next.x0, shape.x0) > Math.min(next.x1 - next.x0, shape.x1 - shape.x0) * 0.6) continue;
        let sign: { cost: number; text: string } | null = null;
        for (const template of all) {
          // A dash or a full stop between the digits ٠-٩ is nearly always a zero.
          const cost = difference(shape, template, height, baseline) + ("-.".includes(template.text) && script === INDIC ? 0.1 : 0);
          if (!sign || cost < sign.cost) sign = { cost, text: template.text };
        }
        const cost = before.cost + sign!.cost * count;
        const known = reach[from + count];
        if (!known || cost < known.cost) reach[from + count] = { cost, worst: Math.max(before.worst, sign!.cost), signs: [...before.signs, { text: sign!.text, x0: shape.x0, x1: shape.x1 }] };
      }
    }
    const end = reach[pieces.length];
    if (!end) continue; // something too wide for a sign
    const text = end.signs.map((sign) => sign.text).join("");
    const found = { signs: end.signs, text, cost: end.cost / pieces.length, worst: end.worst, digits: digitsIn(text).length };
    if (found.digits && (!best || found.cost < best.cost)) best = found;
  }
  return best;
}

/** Black and white, with the threshold between the paper and the ink of this line. */
function inkOf(canvas: HTMLCanvasElement, x: number, y: number, width: number, height: number): Bitmap | null {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context || width < 4 || height < 4) return null;
  const { data } = context.getImageData(x, y, width, height);
  const count = new Uint32Array(256);
  const grey = new Uint8Array(width * height);
  for (let i = 0; i < grey.length; i++) {
    grey[i] = (data[i * 4] * 77 + data[i * 4 + 1] * 151 + data[i * 4 + 2] * 28) >> 8;
    count[grey[i]]++;
  }
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * count[i];
  let [below, weight, most, limit] = [0, 0, -1, 128];
  for (let i = 0; i < 255; i++) {
    weight += count[i];
    below += i * count[i];
    if (!weight || weight === grey.length) continue;
    const between = weight * (grey.length - weight) * (below / weight - (sum - below) / (grey.length - weight)) ** 2;
    if (between > most) [most, limit] = [between, i];
  }
  const ink = new Uint8Array(grey.length);
  const inverted = count.slice(0, limit + 1).reduce((n, c) => n + c, 0) > grey.length / 2; // white on dark
  for (let i = 0; i < ink.length; i++) ink[i] = grey[i] <= limit !== inverted ? 1 : 0;
  return { width, height, ink };
}

const digitsIn = (text: string) => [...text].filter((c) => DIGIT.test(c)).join("");

const lettersIn = (text: string) => [...text].filter((c) => ARABIC_LETTER.test(c)).length;

/** A word Tesseract is sure of. A letter on its own, other than "and", is more often a digit. */
const isArabic = (word: Word) => (word.confidence ?? 90) >= 55 && (lettersIn(word.text) > 1 || word.text === "و");

/** Right-to-left lines, by the letters in them. */
function runsRightToLeft(line: OcrLine): boolean {
  const arabic = (line.words ?? []).filter((w) => ARABIC_LETTER.test(w.text)).length;
  const latin = (line.words ?? []).filter((w) => /\p{Script=Latin}{2,}/u.test(w.text) && (w.confidence ?? 90) >= 70).length;
  return arabic > 0 && arabic >= latin;
}

/** A word that can stand to the right of a number: read well, with clear paper on both sides. */
function anchorIn(canvas: HTMLCanvasElement, line: OcrLine): { word: Word; margin: number } | null {
  const height = line.y1 - line.y0;
  const margin = Math.max(3, Math.round(height * 0.08));
  const candidates = (line.words ?? []).slice(1).filter((w) => ARABIC_WORD.test(w.text) && (w.confidence ?? 0) >= 85);
  candidates.sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0));
  for (const word of candidates.slice(0, 5)) {
    const area = inkOf(canvas, word.x0 - margin * 2, line.y0, word.x1 - word.x0 + margin * 4, height);
    if (!area) continue;
    let clear = true;
    for (let y = 0; y < area.height && clear; y++) {
      for (let x = 0; x < margin; x++) if (area.ink[y * area.width + x] || area.ink[y * area.width + area.width - 1 - x]) clear = false;
    }
    if (clear) return { word, margin: margin * 2 };
  }
  return null;
}

/** Reads the lines that open with something else than a word once more, all of them in one picture. The words come back in the places of the page. */
async function readOpenings(canvas: HTMLCanvasElement, lines: OcrLine[], again: (canvas: HTMLCanvasElement) => Promise<OcrLine[]>) {
  const spare = lines.filter((l) => runsRightToLeft(l)).map((line) => ({ line, anchor: anchorIn(canvas, line) })).filter((a) => a.anchor);
  const rows = lines.flatMap((line) => {
    const first = line.words?.[0];
    if (!first || !runsRightToLeft(line) || isArabic(first)) return [];
    const height = line.y1 - line.y0;
    // A word of the line itself fits best, then one from a line of the same size.
    const from = spare.find((s) => s.line === line) ?? [...spare].sort((a, b) => Math.abs(a.line.y1 - a.line.y0 - height) - Math.abs(b.line.y1 - b.line.y0 - height))[0];
    return from ? [{ line, from: from.line, ...from.anchor!, height }] : [];
  });
  const openings = new Map<OcrLine, Word[]>();
  // Pictures of a dozen lines: a page full of them would be larger than a phone can hold.
  for (let start = 0; start < rows.length; start += 12) {
    const part = rows.slice(start, start + 12);
    const pad = (row: (typeof rows)[number]) => Math.round(row.height * 0.25);
    const reach = (row: (typeof rows)[number]) => Math.min(canvas.width, row.line.x1 + Math.round(row.height * 0.4));
    const anchorWidth = (row: (typeof rows)[number]) => ((row.word.x1 - row.word.x0 + row.margin * 2) * (row.height + pad(row) * 2)) / (row.from.y1 - row.from.y0 + pad(row) * 2);
    const width = Math.ceil(Math.max(...part.map((row) => reach(row) - row.line.x0 + pad(row) + anchorWidth(row)))) + 80;
    const picture = document.createElement("canvas");
    picture.width = width;
    picture.height = part.reduce((h, row) => h + row.height + pad(row) * 4, 60);
    const context = picture.getContext("2d");
    if (!context) return openings;
    context.fillStyle = paperColor(canvas, part[0].line);
    context.fillRect(0, 0, picture.width, picture.height);
    let y = 30;
    const places = part.map((row) => {
      const extra = pad(row);
      const tall = row.height + extra * 2;
      const right = width - 40;
      const anchor = Math.round(anchorWidth(row));
      const end = reach(row);
      const begin = Math.max(0, row.line.x0 - extra);
      context.drawImage(canvas, row.word.x0 - row.margin, row.from.y0 - extra, row.word.x1 - row.word.x0 + row.margin * 2, row.from.y1 - row.from.y0 + extra * 2, right - anchor, y, anchor, tall);
      context.drawImage(canvas, begin, row.line.y0 - extra, end - begin, tall, right - anchor - (end - begin), y, end - begin, tall);
      const place = { row, y0: y, y1: y + tall, shift: begin - (right - anchor - (end - begin)), edge: right - anchor };
      y += tall + extra * 2;
      return place;
    });
    const found = await again(picture);
    picture.width = picture.height = 0;
    for (const { row, y0, y1, shift, edge } of places) {
      const words = found.filter((l) => (l.y0 + l.y1) / 2 > y0 && (l.y0 + l.y1) / 2 < y1).flatMap((l) => l.words ?? []).filter((w) => (w.x0 + w.x1) / 2 < edge).sort((a, b) => b.x1 - a.x1);
      if (words.length) openings.set(row.line, words.map((w) => ({ ...w, x0: w.x0 + shift, x1: Math.min(w.x1, edge) + shift })));
    }
  }
  return openings;
}

function paperColor(canvas: HTMLCanvasElement, line: OcrLine): string {
  const data = canvas.getContext("2d", { willReadFrequently: true })?.getImageData(line.x0, line.y0, Math.max(1, line.x1 - line.x0), Math.max(1, line.y1 - line.y0)).data;
  if (!data) return "#fff";
  const tones: number[] = [];
  for (let i = 0; i < data.length; i += 4 * 37) tones.push(data[i + 1]);
  const tone = tones.sort((a, b) => a - b)[tones.length >> 1] ?? 255;
  return `rgb(${tone},${tone},${tone})`;
}

/** Puts a number in Western digits together from what Tesseract read and what the shapes say. */
function agree(read: string, shapes: Figures, reread: boolean): string | null {
  const own = shapes.text.replace(/[%٪]/g, "");
  const [seen, digits] = [digitsIn(read), digitsIn(own)];
  const kept = reread && seen ? read : null;
  if (own !== shapes.text) {
    // Tesseract makes 96, 9 or 6 of a percent sign, never 00.
    const rest = seen.startsWith(digits) ? seen.slice(digits.length) : seen.endsWith(digits) ? seen.slice(0, -digits.length) : null;
    if (rest !== null ? !rest || /[967]/.test(rest) : shapes.cost < 0.15 || (shapes.cost < 0.26 && seen.length < 4)) return `${own}%`;
    return kept;
  }
  const marks = (text: string) => text.replace(/[^.,:/-]/g, "").length;
  if (seen === digits) return marks(own) > marks(read) ? own : read; // commas get lost
  // A digit too few: the edge of the line again. Without any digit it may be a foreign word.
  if (seen.length < shapes.digits && shapes.cost < (seen ? 0.18 : 0.14) && shapes.worst < 0.3) return own;
  return kept;
}

/** The digits ٠-٩ all take the same room: more than that between two of them is a space. */
function numbersIn({ signs }: Figures, size: number): Figures["signs"] {
  const middle = (sign: { x0: number; x1: number }) => (sign.x0 + sign.x1) / 2;
  const steps = signs.slice(1).flatMap((sign, i) => (DIGIT.test(sign.text) && DIGIT.test(signs[i].text) ? [middle(sign) - middle(signs[i])] : []));
  const limit = Math.max(size * 0.72, (steps.sort((a, b) => a - b)[steps.length >> 1] ?? 0) * 1.5);
  const numbers: Figures["signs"] = [];
  signs.forEach((sign, i) => {
    const last = numbers[numbers.length - 1];
    if (last && !(DIGIT.test(sign.text) && DIGIT.test(signs[i - 1].text) && middle(sign) - middle(signs[i - 1]) > limit)) {
      last.text += sign.text;
      last.x1 = sign.x1;
    } else numbers.push({ ...sign });
  });
  return numbers;
}

/** Corrects the numbers in the right-to-left lines of a page. */
export async function correctArabicNumbers(canvas: HTMLCanvasElement, lines: OcrLine[], again: (canvas: HTMLCanvasElement) => Promise<OcrLine[]>): Promise<void> {
  const openings = await readOpenings(canvas, lines, again);
  for (const line of lines) {
    if (!line.words?.length || !runsRightToLeft(line)) continue;
    const height = line.y1 - line.y0;
    const extra = Math.round(height * 0.15);
    const size = Math.min(line.rowHeight ?? height, height * 0.9);
    // Numbers can be missing altogether: look past both ends, up to the next column.
    const beside = lines.filter((l) => l !== line && Math.min(l.y1, line.y1) - Math.max(l.y0, line.y0) > height * 0.3);
    const left = Math.round(Math.max(0, line.x0 - size * 8, ...beside.filter((l) => l.x0 < line.x0).map((l) => Math.min(l.x1 + 1, line.x0 - extra))));
    const right = Math.round(Math.min(canvas.width, line.x1 + size * 8, ...beside.filter((l) => l.x1 > line.x1).map((l) => Math.max(l.x0 - 1, line.x1 + extra))));
    const top = Math.max(0, line.y0 - extra);
    const second = openings.get(line);
    // The second reading is the better one, unless words got lost in it.
    if (second && second.filter(isArabic).length >= line.words.filter(isArabic).length) line.words = second;
    const sure = line.words.filter(isArabic);

    const bitmap = inkOf(canvas, left, top, right - left, Math.min(canvas.height, line.y1 + extra) - top);
    if (!bitmap) continue;
    // Pieces of the lines above and below reach into the picture at its edges.
    const pieces = piecesOf(bitmap, Math.max(3, (height / 40) ** 2));
    const labels = pieces.labels!;
    const own = pieces.filter((p) => p.y1 > extra + 1 && p.y0 < bitmap.height - extra - 1);
    const covered = (piece: { x0: number; x1: number }) => sure.some((w) => Math.min(left + piece.x1, w.x1) - Math.max(left + piece.x0, w.x0) > (piece.x1 - piece.x0) * 0.5);
    // Groups of signs with a space between them. Those that aren't a word Tesseract is sure of may be numbers.
    const groups: { pieces: typeof own; x0: number; x1: number; unsure: boolean }[] = [];
    for (const piece of own) {
      const unsure = !covered(piece);
      const last = groups[groups.length - 1];
      if (!last || left + piece.x0 - last.x1 > size * 0.2 || unsure !== last.unsure) groups.push({ pieces: [piece], x0: left + piece.x0, x1: left + piece.x1, unsure });
      else {
        last.pieces.push(piece);
        last.x1 = Math.max(last.x1, left + piece.x1);
      }
    }
    // Ink right next to a word is a letter or a dot of it.
    groups.forEach((group, i) => {
      const near = [groups[i - 1] && group.x0 - groups[i - 1].x1, groups[i + 1] && groups[i + 1].x0 - group.x1];
      if (group.unsure && near.some((gap, k) => gap !== undefined && gap < size * 0.12 && !groups[k ? i + 1 : i - 1].unsure)) group.unsure = false;
    });
    // Ink far from the line isn't part of it.
    const reach = (from: number, step: number) => {
      let at = from;
      while (groups[at + step] && (step > 0 ? groups[at + step].x0 - groups[at].x1 : groups[at].x0 - groups[at + step].x1) < size) at += step;
      return at;
    };
    const inLine = groups.map((g, i) => (g.x1 > line.x0 && g.x0 < line.x1 ? i : -1)).filter((i) => i >= 0);
    if (!inLine.length) continue;
    const [first, last] = [reach(inLine[0], -1), reach(inLine[inLine.length - 1], 1)];
    if (!groups.slice(first, last + 1).some((g) => g.unsure)) continue;
    const numbers: Word[] = [];
    /** Looks for the longest stretch of groups that is a number: pieces of a word can stand next to it. */
    const longest = (from: number, to: number, script: string, limit: number, worst: number, joined: (group: number) => boolean) => {
      for (let length = to - from; length > 0; length--) {
        for (let start = from; start + length <= to; start++) {
          if (!Array.from({ length: length - 1 }, (_, i) => joined(start + i)).every(Boolean)) continue;
          const [x0, x1] = [groups[start].x0, groups[start + length - 1].x1];
          if (line.words!.some((w) => lettersIn(w.text) > 2 && (w.confidence ?? 0) >= 30 && Math.min(x1, w.x1) - Math.max(x0, w.x0) > (w.x1 - w.x0) * 0.5)) continue;
          const run = groups.slice(start, start + length).flatMap((g) => g.pieces);
          const figures = run.length <= 40 ? readFigures(bitmap, labels, run, script) : null;
          if (figures && figures.cost < (figures.digits > 1 ? limit : limit * 0.7) && figures.worst < worst) return { start, end: start + length, figures };
        }
      }
      return null;
    };
    const inside = (x0: number, x1: number) => line.words!.filter((w) => !isArabic(w) && Math.min(x1, w.x1) - Math.max(x0, w.x0) > Math.min(w.x1 - w.x0, x1 - x0) * 0.5);
    const search = (from: number, to: number) => {
      if (from >= to) return;
      const indic = longest(from, to, INDIC, 0.33, 0.42, () => true);
      // "1" has much room around it too: only a gap that Tesseract saw as well, or a wide one, is a space.
      const western = longest(from, to, LATIN, 0.27, 0.32, (group) => {
        const [end, next] = [groups[group].x1, groups[group + 1].x0];
        return next - end < size * 0.3 || line.words!.some((w) => !isArabic(w) && w.x0 < end - 1 && w.x1 > next + 1);
      });
      const best = indic && (!western || indic.figures.cost < western.figures.cost || indic.end - indic.start > western.end - western.start + 1) ? indic : western;
      if (!best) return;
      const [x0, x1] = [groups[best.start].x0, groups[best.end - 1].x1];
      const read = inside(x0, x1).map((w) => w.text).join("");
      // One stroke alone can be a letter of a word that wasn't read well, or dirt.
      const stroke = /^[1١]$/.test(digitsIn(best.figures.text)) && !DIGIT.test(read);
      if (stroke) {
        // Not a number.
      } else if (best === indic) {
        if (indic.figures.digits > 1 || lettersIn(read) < 2) {
          for (const n of numbersIn(indic.figures, size)) numbers.push({ text: n.text.replace(/^([%٪])(.+)$/, "$2$1"), x0: left + n.x0, x1: left + n.x1, confidence: 90 });
        }
      } else {
        const text = agree(read, best.figures, second !== undefined);
        if (text) numbers.push({ text, x0, x1, confidence: 90 });
      }
      search(from, best.start);
      search(best.end, to);
    };
    for (let from = first, to = first; from <= last; from = to) {
      to = from + 1;
      if (!groups[from].unsure) continue;
      // The digits ٠-٩ are narrow and stand far apart, so the groups are looked at together.
      while (to <= last && groups[to].unsure && to - from < 14 && groups[to].x0 - groups[to - 1].x1 < size * 0.6) to++;
      search(from, to);
    }
    if (second && line.words === second) line.text = line.words.map((w) => w.text).join(" ");
    if (!numbers.length) continue;
    // Whatever Tesseract had made of those places goes.
    const rest = line.words.filter((w) => isArabic(w) || !numbers.some((n) => Math.min(n.x1, w.x1) - Math.max(n.x0, w.x0) > Math.min(n.x1 - n.x0, w.x1 - w.x0) * 0.4));
    for (const n of numbers) {
      const place = rest.findIndex((w) => w.x0 + w.x1 < n.x0 + n.x1);
      rest.splice(place < 0 ? rest.length : place, 0, n);
    }
    line.words = rest;
    line.text = line.words.map((w) => w.text).join(" ");
    line.x0 = Math.min(line.x0, ...numbers.map((n) => n.x0));
    line.x1 = Math.max(line.x1, ...numbers.map((n) => n.x1));
  }
}
