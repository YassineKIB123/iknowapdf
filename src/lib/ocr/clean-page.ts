/** Makes a bad scan or a phone photo of a page readable: evens out shadows, darkens faded print, calms grain. */

/** Brightness the paper gets. */
const PAPER = 245;

function percentile(counts: Uint32Array | number[], total: number, share: number): number {
  let left = total * share;
  for (let value = 0; value < counts.length; value++) {
    left -= counts[value];
    if (left < 0) return value;
  }
  return counts.length - 1;
}

/** The value of `values` around (x, y) that `pick` chooses. */
function around(values: Float32Array, width: number, height: number, pick: (near: number[]) => number) {
  const out = new Float32Array(values.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const near: number[] = [];
      for (let j = Math.max(0, y - 1); j <= Math.min(height - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(width - 1, x + 1); i++) near.push(values[j * width + i]);
      out[y * width + x] = pick(near);
    }
  }
  return out;
}

/** How bright the paper is in every small square of the page. */
function paperOf(gray: Uint8Array, width: number, height: number) {
  const size = Math.max(12, Math.round(Math.max(width, height) / 60));
  const across = Math.ceil(width / size);
  const down = Math.ceil(height / size);
  let paper = new Float32Array(across * down);
  const counts = new Uint32Array(256);
  for (let by = 0; by < down; by++) {
    for (let bx = 0; bx < across; bx++) {
      counts.fill(0);
      const [x1, y1] = [Math.min(width, (bx + 1) * size), Math.min(height, (by + 1) * size)];
      for (let y = by * size; y < y1; y++) for (let x = bx * size; x < x1; x++) counts[gray[y * width + x]]++;
      paper[by * across + bx] = percentile(counts, (x1 - bx * size) * (y1 - by * size), 0.75);
    }
  }
  // Squares full of thick letters take the brightness of the ones beside them.
  paper = around(paper, across, down, (near) => Math.max(...near));
  paper = around(paper, across, down, (near) => near.sort((a, b) => a - b)[near.length >> 1]);
  paper = around(paper, across, down, (near) => near.reduce((a, b) => a + b, 0) / near.length);
  return { paper, size, across, down };
}

/** Grain: how much a pixel usually differs from the next one. */
function grainOf(gray: Uint8Array, width: number, height: number): number {
  const counts = new Uint32Array(256);
  let total = 0;
  for (let y = 0; y < height; y += 2) {
    for (let x = 1, at = y * width + 1; x < width; x += 2, at += 2) {
      counts[Math.abs(gray[at] - gray[at - 1])]++;
      total++;
    }
  }
  return percentile(counts, total, 0.5);
}

/** A light blur, enough to calm the grain without closing small letters. */
function soften(gray: Uint8Array, width: number, height: number): Uint8Array {
  const [middle, near, far] = [0.445, 0.24, 0.0375];
  const pass = (from: Uint8Array, step: number, length: number, lines: number, next: number) => {
    const to = new Uint8Array(from.length);
    for (let line = 0; line < lines; line++) {
      const start = line * next;
      for (let i = 0; i < length; i++) {
        const at = (k: number) => from[start + Math.min(length - 1, Math.max(0, k)) * step];
        to[start + i * step] = middle * at(i) + near * (at(i - 1) + at(i + 1)) + far * (at(i - 2) + at(i + 2)) + 0.5;
      }
    }
    return to;
  };
  return pass(pass(gray, 1, width, height, width), width, height, width, 1);
}

/** A cleaned copy of the page, or null when the page is clean enough to be read as it is. On a `grainy` page the engine takes minutes and finds nothing. */
export function cleanPage(canvas: HTMLCanvasElement): { clean: HTMLCanvasElement; grainy: boolean } | null {
  const { width, height } = canvas;
  const context = canvas.getContext("2d");
  if (!context || width < 100 || height < 40) return null;
  const image = context.getImageData(0, 0, width, height);
  const { data } = image;
  let gray: Uint8Array = new Uint8Array(width * height);
  for (let i = 0, at = 0; i < gray.length; i++, at += 4) gray[i] = (data[at] * 77 + data[at + 1] * 150 + data[at + 2] * 29) >> 8;

  const { paper, size, across, down } = paperOf(gray, width, height);
  const grainy = grainOf(gray, width, height) >= 8;

  const flat = new Uint8Array(gray.length);
  for (let y = 0; y < height; y++) {
    const v = Math.min(down - 1, Math.max(0, (y + 0.5) / size - 0.5));
    const [top, low] = [Math.floor(v) * across, Math.min(down - 1, Math.floor(v) + 1) * across];
    const fy = v - Math.floor(v);
    for (let x = 0; x < width; x++) {
      const u = Math.min(across - 1, Math.max(0, (x + 0.5) / size - 0.5));
      const left = Math.floor(u);
      const right = Math.min(across - 1, left + 1);
      const fx = u - left;
      const ground = (paper[top + left] * (1 - fx) + paper[top + right] * fx) * (1 - fy) + (paper[low + left] * (1 - fx) + paper[low + right] * fx) * fy;
      flat[y * width + x] = Math.min(255, (gray[y * width + x] / Math.max(20, ground)) * PAPER);
    }
  }
  gray = soften(flat, width, height);
  const counts = new Uint32Array(256);
  for (const value of gray) counts[value]++;
  const ink = percentile(counts, gray.length, 0.007);
  const faded = ink > 180 && ink < PAPER - 12;
  // Pictures are left alone: cleaning would only turn them into a mass of false letters.
  const inked = new Uint32Array(paper.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (gray[y * width + x] < PAPER - 30) inked[Math.floor(y / size) * across + Math.floor(x / size)]++;
  const mostlyPaper = inked.reduce((sum, count) => sum + count, 0) < gray.length * 0.5;
  const plain = paper.filter((_, i) => inked[i] < size * size * 0.35);
  const brightest = [...paper].sort((a, b) => a - b)[Math.floor(paper.length * 0.95)];
  const uneven = plain.length > paper.length * 0.4 && plain.filter((value) => value < brightest * 0.85).length > plain.length * 0.2;
  if (!uneven && !(mostlyPaper && (grainy || faded))) return null;

  // More contrast makes the grain stronger too, so only faded print gets it.
  const gain = faded ? Math.min(4, (PAPER - 20) / (PAPER - ink)) : 1;
  for (let i = 0, at = 0; i < gray.length; i++, at += 4) data[at] = data[at + 1] = data[at + 2] = PAPER - (PAPER - gray[i]) * gain;
  const clean = document.createElement("canvas");
  clean.width = width;
  clean.height = height;
  clean.getContext("2d")!.putImageData(image, 0, 0);
  return { clean, grainy };
}
