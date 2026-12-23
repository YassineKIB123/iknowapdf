import { detectDocumentQuad, enhanceDocument } from "./cv-core";

export interface Point {
  x: number;
  y: number;
}

export type FilterType = "original" | "magic" | "bw" | "grayscale";

/** Whole photo: used when no page outline is convincing (e.g. an already-cropped scan). */
export const FULL_FRAME: Point[] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

/** Long side of the working copy used for corner detection. */
const DETECT_MAX_DIM = 1200;

/**
 * Finds the 4 page corners in a photo (normalised 0..1, ordered TL, TR, BR, BL).
 * See cv-core.ts for the algorithm; this wrapper only rasterises the image.
 */
export function detectDocumentCorners(image: HTMLImageElement): Point[] {
  try {
    const nw = image.naturalWidth;
    const nh = image.naturalHeight;
    if (!nw || !nh) return FULL_FRAME;
    const scale = Math.min(1, DETECT_MAX_DIM / Math.max(nw, nh));
    const w = Math.max(1, Math.round(nw * scale));
    const h = Math.max(1, Math.round(nh * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return FULL_FRAME;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);
    return detectDocumentQuad({ data, width: w, height: h }) ?? FULL_FRAME;
  } catch {
    return FULL_FRAME;
  }
}

/** Longest side of a scanned page: about 200 pixels per inch on A4. */
const MAX_PAGE_SIDE = 2400;

/** Fills `out` with the page that lies between four corners of `src`. Runs in a worker, so it can't use anything outside itself. */
function flattenPixels(src: Uint32Array, srcW: number, srcH: number, outW: number, outH: number, m: number[]): Uint32Array {
  const out = new Uint32Array(outW * outH);
  const [a11, a12, a13, a21, a22, a23, a31, a32] = m;
  for (let y = 0; y < outH; y++) {
    const t = (y + 0.5) / outH;
    for (let x = 0; x < outW; x++) {
      const s = (x + 0.5) / outW;
      const d = a31 * s + a32 * t + 1;
      const sx = Math.max(0, Math.min(srcW - 1.001, (a11 * s + a12 * t + a13) / d - 0.5));
      const sy = Math.max(0, Math.min(srcH - 1.001, (a21 * s + a22 * t + a23) / d - 0.5));
      const ix = sx | 0;
      const iy = sy | 0;
      const fx = sx - ix;
      const fy = sy - iy;
      const i = iy * srcW + ix;
      const c0 = src[i];
      const c1 = src[i + 1];
      const c2 = src[i + srcW];
      const c3 = src[i + srcW + 1];
      const w0 = (1 - fx) * (1 - fy);
      const w1 = fx * (1 - fy);
      const w2 = (1 - fx) * fy;
      const w3 = fx * fy;
      let color = 0xff000000;
      for (let shift = 0; shift < 24; shift += 8)
        color |= ((((c0 >> shift) & 255) * w0 + ((c1 >> shift) & 255) * w1 + ((c2 >> shift) & 255) * w2 + ((c3 >> shift) & 255) * w3 + 0.5) | 0) << shift;
      out[y * outW + x] = color;
    }
  }
  return out;
}

function flattenInWorker(src: Uint32Array, ...rest: [number, number, number, number, number[]]): Promise<Uint32Array> {
  return new Promise((resolve, reject) => {
    const code = `const run = ${flattenPixels.toString()}; self.onmessage = (e) => { const out = run(...e.data); self.postMessage(out, [out.buffer]); };`;
    const url = URL.createObjectURL(new Blob([code], { type: "application/javascript" }));
    const worker = new Worker(url);
    const done = () => {
      worker.terminate();
      URL.revokeObjectURL(url);
    };
    worker.onmessage = (e) => {
      done();
      resolve(e.data);
    };
    worker.onerror = (e) => {
      done();
      reject(e);
    };
    worker.postMessage([src, ...rest]);
  });
}

/** Straightens the page between four corners (in pixels: top left, top right, bottom right, bottom left). */
export async function warpPerspective(image: HTMLImageElement, corners: Point[]): Promise<HTMLCanvasElement> {
  const dist = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
  const wide = Math.max(dist(corners[0], corners[1]), dist(corners[3], corners[2]));
  const tall = Math.max(dist(corners[0], corners[3]), dist(corners[1], corners[2]));
  const scale = Math.min(1, MAX_PAGE_SIDE / Math.max(wide, tall));
  const outW = Math.max(120, Math.round(wide * scale));
  const outH = Math.max(120, Math.round(tall * scale));

  // Large photos are first made smaller by the browser: skipping pixels would make thin letters break up.
  const shrink = scale < 0.8 ? scale * 1.2 : 1;
  const source = document.createElement("canvas");
  source.width = Math.round(image.naturalWidth * shrink);
  source.height = Math.round(image.naturalHeight * shrink);
  const context = source.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Your browser couldn't create an image canvas.");
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, source.width, source.height);
  const pixels = new Uint32Array(context.getImageData(0, 0, source.width, source.height).data.buffer);
  const [p0, p1, p2, p3] = corners.map((c) => ({ x: (c.x * source.width) / image.naturalWidth, y: (c.y * source.height) / image.naturalHeight }));

  // Projective mapping from the unit square to the four corners (Heckbert).
  const [dx1, dx2, sx] = [p1.x - p2.x, p3.x - p2.x, p0.x - p1.x + p2.x - p3.x];
  const [dy1, dy2, sy] = [p1.y - p2.y, p3.y - p2.y, p0.y - p1.y + p2.y - p3.y];
  const det = dx1 * dy2 - dx2 * dy1;
  const a31 = Math.abs(det) > 1e-7 ? (sx * dy2 - sy * dx2) / det : 0;
  const a32 = Math.abs(det) > 1e-7 ? (dx1 * sy - dy1 * sx) / det : 0;
  const matrix = [p1.x - p0.x + a31 * p1.x, p3.x - p0.x + a32 * p3.x, p0.x, p1.y - p0.y + a31 * p1.y, p3.y - p0.y + a32 * p3.y, p0.y, a31, a32];

  const { width, height } = source;
  source.width = source.height = 0;
  let out: Uint32Array;
  try {
    out = await flattenInWorker(pixels, width, height, outW, outH, matrix);
  } catch {
    out = flattenPixels(pixels, width, height, outW, outH, matrix);
  }
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  canvas.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(out.buffer as ArrayBuffer), outW, outH), 0, 0);
  return canvas;
}

/** True when most of the picture is light paper without much color, however dim the photo is. */
export function looksLikePaper(page: HTMLCanvasElement): boolean {
  const side = 64;
  const small = document.createElement("canvas");
  small.width = small.height = side;
  const context = small.getContext("2d", { willReadFrequently: true });
  if (!context) return true;
  context.imageSmoothingQuality = "high";
  context.drawImage(page, 0, 0, side, side);
  const { data } = context.getImageData(0, 0, side, side);
  const light: number[] = [];
  const plain: boolean[] = [];
  for (let i = 0; i < data.length; i += 4) {
    const high = Math.max(data[i], data[i + 1], data[i + 2]);
    light.push(high);
    plain.push(high - Math.min(data[i], data[i + 1], data[i + 2]) < high * 0.35);
  }
  const bright = [...light].sort((a, b) => a - b)[Math.floor(light.length * 0.95)];
  return light.filter((v, i) => plain[i] && v > bright * 0.45).length > light.length * 0.5;
}

function cloneCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const target = document.createElement("canvas");
  target.width = source.width;
  target.height = source.height;
  const ctx = target.getContext("2d");
  if (ctx) {
    ctx.drawImage(source, 0, 0);
  }
  return target;
}

export interface FilterOptions {
  /** B&W only: -40 (lighter) … +40 (darker). */
  bwOffset?: number;
}

/** Returns a new canvas with the scan filter applied; the source canvas is left untouched. */
export function processCanvasWithFilter(
  sourceCanvas: HTMLCanvasElement,
  filter: FilterType,
  options: FilterOptions = {}
): HTMLCanvasElement {
  const working = cloneCanvas(sourceCanvas);
  if (filter === "original") return working;
  const ctx = working.getContext("2d", { willReadFrequently: true });
  if (!ctx) return working;
  const imgData = ctx.getImageData(0, 0, working.width, working.height);
  enhanceDocument({ data: imgData.data, width: working.width, height: working.height }, filter, {
    bwOffset: options.bwOffset,
  });
  ctx.putImageData(imgData, 0, 0);
  return working;
}
