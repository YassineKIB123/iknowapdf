/** Saves a picture at another size or in another format. */
import { canEncodeWebp } from "./compress-image";
import { setImageDensity } from "./image-density";
import { drawableSize, drawSmooth, encodePicture, freeCanvas, newCanvas, openPicture, type OpenPicture, type PictureFormat } from "./picture";

export type Fit = "cover" | "contain" | "stretch";

export interface RenderOptions {
  /** The size in pixels. Without it the picture keeps its own. */
  width?: number;
  height?: number;
  /** What happens when the shape is another one. */
  fit?: Fit;
  /** Behind see-through parts and in the borders. JPG has always one, the others can stay clear. */
  background?: string | null;
  format: PictureFormat;
  /** 0 to 1, for JPG and WebP. */
  quality: number;
  /** How large it prints: written into JPG and PNG files. */
  dpi?: number;
}

export interface Rendered {
  blob: Blob;
  width: number;
  height: number;
  format: PictureFormat;
  /** This device can't hold the size that was asked for. */
  reduced: boolean;
}

/** What "same as the original" means for formats that browsers can open but not write. */
export async function closestFormat(kind: string, clear: boolean): Promise<PictureFormat> {
  if (kind === "jpg" || kind === "png") return kind;
  if (kind === "webp") return (await canEncodeWebp()) ? "webp" : clear ? "png" : "jpg";
  if (kind === "heic" || kind === "avif") return clear ? "png" : "jpg";
  return "png";
}

export async function drawPicture(picture: OpenPicture, options: Pick<RenderOptions, "width" | "height" | "fit" | "background">, solid: boolean): Promise<{ canvas: HTMLCanvasElement; reduced: boolean }> {
  const wanted = { width: options.width ?? picture.width, height: options.height ?? picture.height };
  const size = drawableSize(wanted.width, wanted.height);
  const [canvas, context] = newCanvas(size.width, size.height);
  const color = options.background ?? (solid ? "#ffffff" : null);
  if (color) {
    context.fillStyle = color;
    context.fillRect(0, 0, size.width, size.height);
  }
  let from = { x: 0, y: 0, width: picture.width, height: picture.height };
  let to = { x: 0, y: 0, ...size };
  if (options.fit === "cover") {
    const scale = Math.max(size.width / picture.width, size.height / picture.height);
    const [width, height] = [size.width / scale, size.height / scale];
    from = { x: (picture.width - width) / 2, y: (picture.height - height) / 2, width, height };
  } else if (options.fit === "contain") {
    const scale = Math.min(size.width / picture.width, size.height / picture.height);
    const [width, height] = [Math.round(picture.width * scale), Math.round(picture.height * scale)];
    to = { x: Math.round((size.width - width) / 2), y: Math.round((size.height - height) / 2), width, height };
  }
  if (picture.vector) context.drawImage(picture.source, from.x, from.y, from.width, from.height, to.x, to.y, to.width, to.height);
  else drawSmooth(context, picture.source, from, to);
  return { canvas, reduced: size.width < wanted.width };
}

export async function renderPicture(file: File, options: RenderOptions): Promise<Rendered> {
  const picture = await openPicture(file);
  let canvas: HTMLCanvasElement | null = null;
  try {
    const drawn = await drawPicture(picture, options, options.format === "jpg");
    canvas = drawn.canvas;
    const blob = await encodePicture(canvas, options.format, options.quality);
    return { blob: options.dpi ? await setImageDensity(blob, Math.round(options.dpi)) : blob, width: canvas.width, height: canvas.height, format: options.format, reduced: drawn.reduced };
  } finally {
    picture.release();
    freeCanvas(canvas);
  }
}

/** A Windows icon with several sizes, which is also what a website's favicon.ico is. */
export async function renderIcon(file: File, sizes: number[]): Promise<Blob> {
  const picture = await openPicture(file);
  try {
    const images: Uint8Array[] = [];
    for (const side of sizes) {
      const { canvas } = await drawPicture(picture, { width: side, height: side, fit: "contain" }, false);
      images.push(new Uint8Array(await (await encodePicture(canvas, "png")).arrayBuffer()));
      freeCanvas(canvas);
    }
    const head = new DataView(new ArrayBuffer(6 + 16 * sizes.length));
    head.setUint16(2, 1, true);
    head.setUint16(4, sizes.length, true);
    let at = head.byteLength;
    sizes.forEach((side, i) => {
      const entry = 6 + 16 * i;
      head.setUint8(entry, side & 255); // 256 is written as 0.
      head.setUint8(entry + 1, side & 255);
      head.setUint16(entry + 4, 1, true);
      head.setUint16(entry + 6, 32, true);
      head.setUint32(entry + 8, images[i].length, true);
      head.setUint32(entry + 12, at, true);
      at += images[i].length;
    });
    return new Blob([head.buffer, ...(images as BlobPart[])], { type: "image/x-icon" });
  } finally {
    picture.release();
  }
}
