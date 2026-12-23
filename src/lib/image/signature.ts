/** Signatures as pictures: always cut to the ink, on a clear background. */
import { decodeHeic, isHeicFile } from "./heic";

export interface PlacedPicture {
  /** PNG or JPEG as a data URL. */
  src: string;
  width: number;
  height: number;
}

export type Stroke = [number, number][];

export const SCRIPT_FONTS = ["IKScriptOne", "IKScriptTwo", "IKScriptThree"] as const;
export type ScriptFont = (typeof SCRIPT_FONTS)[number];
/** Names in other alphabets fall back to the system's own handwriting or text font. */
export const scriptStack = (font: ScriptFont) => `${font}, "Segoe Script", "Brush Script MT", cursive`;

let fonts: Promise<void> | null = null;

/** Loads the handwriting fonts from this site. */
export function loadScriptFonts(): Promise<void> {
  fonts ??= Promise.all(
    SCRIPT_FONTS.map(async (name) => {
      const face = new FontFace(name, `url(/fonts/script-1/${name}.woff2)`);
      document.fonts.add(await face.load());
    })
  ).then(
    () => undefined,
    () => {
      fonts = null;
    }
  );
  return fonts;
}

const PEN = 2.6;

/** Draws strokes as smooth lines. */
export function drawStrokes(context: CanvasRenderingContext2D, strokes: Stroke[], color: string) {
  context.strokeStyle = context.fillStyle = color;
  context.lineWidth = PEN;
  context.lineCap = context.lineJoin = "round";
  for (const points of strokes) {
    context.beginPath();
    if (points.length < 3) {
      const [first, last = first] = points;
      if (Math.hypot(last[0] - first[0], last[1] - first[1]) < 1) context.arc(first[0], first[1], PEN / 2, 0, Math.PI * 2);
      else {
        context.moveTo(first[0], first[1]);
        context.lineTo(last[0], last[1]);
        context.stroke();
        continue;
      }
      context.fill();
      continue;
    }
    context.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length - 1; i++) {
      const [x, y] = points[i];
      const [nx, ny] = points[i + 1];
      const end = i === points.length - 2 ? [nx, ny] : [(x + nx) / 2, (y + ny) / 2];
      context.quadraticCurveTo(x, y, end[0], end[1]);
    }
    context.stroke();
  }
}

function newCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(width));
  canvas.height = Math.max(1, Math.ceil(height));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Your browser couldn't create an image canvas.");
  return { canvas, context };
}

function finish(canvas: HTMLCanvasElement, type = "image/png"): PlacedPicture {
  const picture = { src: canvas.toDataURL(type, 0.92), width: canvas.width, height: canvas.height };
  canvas.width = canvas.height = 0;
  return picture;
}

/** The drawing at print quality, or null when nothing was drawn. */
export function strokesToPicture(strokes: Stroke[], color: string): PlacedPicture | null {
  const points = strokes.flat();
  if (!points.length) return null;
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const left = Math.min(...xs) - PEN;
  const top = Math.min(...ys) - PEN;
  const width = Math.max(...xs) + PEN - left;
  const height = Math.max(...ys) + PEN - top;
  // A tap by accident is not a signature.
  if (width < 14 && height < 14) return null;
  const scale = Math.min(4, 2400 / Math.max(width, height));
  const { canvas, context } = newCanvas(width * scale, height * scale);
  context.scale(scale, scale);
  context.translate(-left, -top);
  drawStrokes(context, strokes, color);
  return finish(canvas);
}

/** Text as a picture, cut to its letters. */
export function textToPicture(text: string, color: string, font: string, size = 160): PlacedPicture | null {
  if (!text.trim()) return null;
  const measure = newCanvas(1, 1).context;
  measure.font = font.replace("SIZE", `${size}px`);
  const m = measure.measureText(text.trim());
  const pad = size * 0.04;
  const width = m.actualBoundingBoxLeft + m.actualBoundingBoxRight + pad * 2;
  const height = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent + pad * 2;
  if (!(width > 1) || !(height > 1)) return null;
  const scale = Math.min(1, 4000 / width);
  const { canvas, context } = newCanvas(width * scale, height * scale);
  context.scale(scale, scale);
  context.font = measure.font;
  context.fillStyle = color;
  context.fillText(text.trim(), m.actualBoundingBoxLeft + pad, m.actualBoundingBoxAscent + pad);
  return finish(canvas);
}

/** Opens a photo or picture the way it is shown: turned upright, HEIC included. */
export async function openPicture(file: File, limit = 3000): Promise<{ canvas: HTMLCanvasElement; clear: boolean }> {
  let source: ImageBitmap | HTMLImageElement;
  const url = URL.createObjectURL(file);
  try {
    if (await isHeicFile(file)) source = await decodeHeic(file);
    else {
      source = new Image();
      source.src = url;
      await source.decode();
    }
    const width = "naturalWidth" in source ? source.naturalWidth : source.width;
    const height = "naturalHeight" in source ? source.naturalHeight : source.height;
    if (!width || !height) throw new Error("empty");
    const fill = limit / Math.max(width, height);
    // A drawing (SVG) has no pixels of its own, so it is drawn large.
    const scale = file.type === "image/svg+xml" ? fill : Math.min(1, fill);
    const { canvas, context } = newCanvas(width * scale, height * scale);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let clear = false;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 250) {
        clear = true;
        break;
      }
    }
    return { canvas, clear };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Any picture for a page: photos as JPEG, pictures with clear areas as PNG. */
export async function fileToPicture(file: File): Promise<PlacedPicture> {
  const { canvas, clear } = await openPicture(file);
  return finish(canvas, clear || file.type === "image/png" ? "image/png" : "image/jpeg");
}

/** A scanned or photographed signature: paper becomes clear, empty edges are cut off. */
export function cutOutInk(source: HTMLCanvasElement, removePaper: boolean): PlacedPicture | null {
  const { canvas, context } = newCanvas(source.width, source.height);
  context.drawImage(source, 0, 0);
  const { width, height } = canvas;
  const image = context.getImageData(0, 0, width, height);
  const { data } = image;
  if (removePaper) {
    // Paper is what most of the picture shows; shadows make it a little darker in places.
    const counts = new Uint32Array(256);
    const light = (i: number) => Math.round(data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11);
    for (let i = 0; i < data.length; i += 16) counts[light(i)]++;
    let paper = 255;
    for (let v = 254; v > 90; v--) if (counts[v] > counts[paper] || paper === 255) paper = v;
    const from = paper - 28;
    const to = paper - 95;
    for (let i = 0; i < data.length; i += 4) data[i + 3] = Math.round((data[i + 3] * Math.max(0, Math.min(1, (from - light(i)) / Math.max(1, from - to)))));
    context.putImageData(image, 0, 0);
  }
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < 24) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < left) return null;
  const cut = newCanvas(right - left + 1, bottom - top + 1);
  cut.context.drawImage(canvas, -left, -top);
  canvas.width = canvas.height = 0;
  return finish(cut.canvas);
}

/** A signature kept from an earlier visit, cut to its ink. */
export async function loadSignature(src: string): Promise<PlacedPicture | null> {
  if (!src.startsWith("data:image/")) return null;
  const image = new Image();
  image.src = src;
  await image.decode();
  const { canvas, context } = newCanvas(image.naturalWidth, image.naturalHeight);
  context.drawImage(image, 0, 0);
  return cutOutInk(canvas, false);
}

/** A drawn tick, the same on every device. */
export function checkMark(color: string): PlacedPicture {
  const { canvas, context } = newCanvas(200, 170);
  context.strokeStyle = color;
  context.lineWidth = 30;
  context.lineCap = context.lineJoin = "round";
  context.beginPath();
  context.moveTo(18, 92);
  context.lineTo(72, 148);
  context.lineTo(180, 20);
  context.stroke();
  return finish(canvas);
}
