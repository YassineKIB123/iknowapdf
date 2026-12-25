/** What the picture tools share: opening any picture, canvases that fit the device, and saving. */
import { canEncodeWebp, decodeImage } from "./compress-image";
import { canvasBlob } from "@/lib/background";

export type PictureFormat = "jpg" | "png" | "webp";
export const PICTURE_MIME: Record<PictureFormat, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

/** iPhones and iPads give an empty canvas above this, without an error. */
const SAFE_PIXELS = 16_700_000;
const MOST_PIXELS = 200_000_000;
const LONGEST_SIDE = 16_384;

export function newCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Your browser ran out of memory for this picture. Close other tabs and try again.");
  context.imageSmoothingQuality = "high";
  return [canvas, context];
}

/** Frees the memory at once, which matters on phones. */
export function freeCanvas(canvas: HTMLCanvasElement | null | undefined) {
  if (canvas) canvas.width = canvas.height = 0;
}

const tried = new Map<string, boolean>();

/** Whether this browser can really draw on a canvas of this size. */
export function canDraw(width: number, height: number): boolean {
  if (width > LONGEST_SIDE || height > LONGEST_SIDE || width * height > MOST_PIXELS) return false;
  if (width * height <= SAFE_PIXELS) return true;
  const key = `${width}x${height}`;
  const known = tried.get(key);
  if (known !== undefined) return known;
  let works = false;
  try {
    const [canvas, context] = newCanvas(width, height);
    context.fillRect(width - 1, height - 1, 1, 1);
    works = context.getImageData(width - 1, height - 1, 1, 1).data[3] === 255;
    freeCanvas(canvas);
  } catch {
    works = false;
  }
  tried.set(key, works);
  return works;
}

/** The size itself, or the largest one of the same shape that this browser can draw. */
export function drawableSize(width: number, height: number): { width: number; height: number } {
  if (canDraw(width, height)) return { width, height };
  const scale = Math.min(1, LONGEST_SIDE / width, LONGEST_SIDE / height, Math.sqrt(SAFE_PIXELS / (width * height)));
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

export async function encodePicture(canvas: HTMLCanvasElement, format: PictureFormat, quality = 0.92): Promise<Blob> {
  if (format === "webp" && !(await canEncodeWebp())) throw new Error("This browser can't save WebP. Choose JPG or PNG.");
  const blob = await canvasBlob(canvas, PICTURE_MIME[format], quality);
  if (!blob || !blob.size) throw new Error("The picture is too large for this browser. Choose a smaller size.");
  return blob;
}

/** What the bytes really are. The file extension is often wrong. */
export function pictureKind(bytes: Uint8Array): string | null {
  const text = String.fromCharCode(...bytes.subarray(0, 32));
  if (text.startsWith("\xff\xd8\xff")) return "jpg";
  if (text.startsWith("\x89PNG")) return "png";
  if (text.startsWith("GIF8")) return "gif";
  if (text.startsWith("BM")) return "bmp";
  if (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP") return "webp";
  if (text.slice(4, 8) === "ftyp") return /avi[fs]/.test(text.slice(8, 32)) ? "avif" : /hei[cxms]|hev[cx]|mif1|msf1/.test(text.slice(8, 32)) ? "heic" : null;
  if (text.startsWith("II*\0") || text.startsWith("MM\0*")) return "tiff";
  if (text.startsWith("\0\0\x01\0")) return "ico";
  if (text.startsWith("%PDF")) return "pdf";
  return null;
}

export interface OpenPicture {
  source: CanvasImageSource;
  width: number;
  height: number;
  /** jpg, png, webp, heic, avif, gif, bmp, svg… */
  kind: string;
  /** SVG: sharp at every size. */
  vector: boolean;
  release: () => void;
}

/** SVGs without a size of their own get one, so that they can be drawn. */
async function openSvg(file: Blob): Promise<OpenPicture> {
  const root = new DOMParser().parseFromString(await file.text(), "image/svg+xml").documentElement;
  if (root.nodeName.toLowerCase() !== "svg") throw new Error("This SVG file is damaged and can't be opened.");
  const view = (root.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const boxed = view.length === 4 && view[2] > 0 && view[3] > 0;
  const units: Record<string, number> = { "": 1, px: 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };
  const measure = (key: string) => {
    const [, number, unit] = /^\s*([\d.]+)\s*([a-z%]*)\s*$/i.exec(root.getAttribute(key) ?? "") ?? [];
    const factor = units[(unit ?? "").toLowerCase()];
    return number && factor ? Number(number) * factor : 0;
  };
  let [width, height] = [measure("width"), measure("height")];
  if (boxed && !(width && height)) {
    const scale = width ? width / view[2] : height ? height / view[3] : 1;
    [width, height] = [view[2] * scale, view[3] * scale];
  }
  [width, height] = [Math.max(1, Math.round(width || 300)), Math.max(1, Math.round(height || 150))];
  if (!boxed) root.setAttribute("viewBox", `0 0 ${width} ${height}`);
  root.setAttribute("width", String(width));
  root.setAttribute("height", String(height));
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(root)], { type: "image/svg+xml" }));
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new Error("This SVG file is damaged and can't be opened.");
  }
  return { source: image, width, height, kind: "svg", vector: true, release: () => URL.revokeObjectURL(url) };
}

const WRONG_KIND: Record<string, string> = {
  tiff: "TIFF pictures can't be opened by the browser. Save the picture as PNG or JPG first.",
  pdf: "This is a PDF, not a picture. Use PDF to Images for it.",
};

export async function openPicture(file: File): Promise<OpenPicture> {
  if (!file.size) throw new Error("This file is empty (0 bytes). Copy or download it again.");
  const kind = pictureKind(new Uint8Array(await file.slice(0, 32).arrayBuffer()));
  if (!kind && (/\.svg$/i.test(file.name) || file.type === "image/svg+xml" || /<svg[\s>]/i.test(await file.slice(0, 4000).text()))) return openSvg(file);
  if (kind && WRONG_KIND[kind]) throw new Error(WRONG_KIND[kind]);
  // The decoder goes by the name, so a HEIC photo that is called .jpg gets its real one.
  const named = kind === "heic" && !/\.hei[cf]$/i.test(file.name) ? new File([file], "photo.heic", { type: "image/heic" }) : file;
  let opened;
  try {
    opened = await decodeImage(named);
  } catch {
    throw new Error(
      kind === "avif"
        ? "This browser can't open AVIF pictures. Update it, or use a current version of Chrome, Edge, Firefox or Safari."
        : kind
          ? `This ${kind.toUpperCase()} picture is damaged and can't be opened.`
          : "This file isn't a picture that can be opened. Use JPG, PNG, WebP, HEIC, AVIF, GIF, BMP or SVG."
    );
  }
  return { ...opened, kind: kind ?? "picture", vector: false };
}

/** Draws a part of a picture smaller without jagged edges: halved step by step, then to the exact size. */
export function drawSmooth(context: CanvasRenderingContext2D, source: CanvasImageSource, from: { x: number; y: number; width: number; height: number }, to: { x: number; y: number; width: number; height: number }) {
  let { x, y, width, height } = from;
  let current = source;
  let step: HTMLCanvasElement | null = null;
  while (width >= to.width * 2 && height >= to.height * 2 && width * height > 4) {
    const half = { width: Math.max(1, Math.round(width / 2)), height: Math.max(1, Math.round(height / 2)) };
    if (!step && !canDraw(half.width, half.height)) break;
    const [next, pen] = newCanvas(half.width, half.height);
    pen.drawImage(current, x, y, width, height, 0, 0, half.width, half.height);
    freeCanvas(step);
    current = step = next;
    [x, y, width, height] = [0, 0, half.width, half.height];
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(current, x, y, width, height, to.x, to.y, to.width, to.height);
  freeCanvas(step);
}

/** Saves one file as it is and several as a ZIP. Equal names get a number. */
export async function packFiles(files: { name: string; blob: Blob }[], zipName: string): Promise<{ name: string; blob: Blob }> {
  if (files.length === 1) return files[0];
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  const used = new Set<string>();
  for (const { name, blob } of files) {
    const [, base, extension] = /^(.*?)(\.[^.]*)?$/.exec(name)!;
    let unique = name;
    for (let i = 2; used.has(unique.toLowerCase()); i++) unique = `${base} (${i})${extension ?? ""}`;
    used.add(unique.toLowerCase());
    zip.file(unique, blob);
  }
  return { name: zipName, blob: await zip.generateAsync({ type: "blob" }) };
}
