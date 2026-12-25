/** Paints over part of the pictures of a page, in the picture itself. */
import type { PDFDocument, PDFRef } from "pdf-lib";
import { applyMatrix, invert, multiply } from "../content-stream";
import { drawPart } from "../layout/draw-part";
import type { Box, OperatorList, Picture } from "../layout/page-content";
import type { ImageUse, PageSource } from "./page-source";
import type { StreamEdits } from "./take-out";
import { canvasBlob } from "@/lib/background";

/* eslint-disable @typescript-eslint/no-explicit-any -- pdf.js is loaded as an untyped global script. */

export interface Cover extends Box {
  color: string;
}

export const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
export const inside = (a: Box, b: Box, slack = 0.6) => a.x >= b.x - slack && a.y >= b.y - slack && a.x + a.width <= b.x + b.width + slack && a.y + a.height <= b.y + b.height + slack;

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Embeds a canvas: black and white with one bit per dot, photos as JPEG, the rest without loss.
 * `size` is the number of bytes the picture had, so that the file doesn't grow.
 */
export async function embedCanvas(doc: PDFDocument, canvas: HTMLCanvasElement, size = Infinity): Promise<PDFRef> {
  const { width, height } = canvas;
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, width, height);
  let clear = false;
  let gray = true;
  let bilevel = true;
  let changes = 0;
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
    if (a < 255) clear = true;
    if (gray && (Math.abs(r - g) > 2 || Math.abs(g - b) > 2)) gray = false;
    if (bilevel && r > 6 && r < 249) bilevel = false;
    if (i > 4 && Math.abs(r - data[i - 4]) + Math.abs(g - data[i - 3]) > 6) changes++;
  }
  const { context } = doc;
  let written = 0;
  const base = { Type: "XObject", Subtype: "Image", Width: width, Height: height };
  const packed = async (pixels: Uint8Array, entries: Record<string, unknown>) => {
    const bytes = await deflate(pixels);
    written = bytes.length;
    return context.register(context.stream(bytes, { ...base, ...entries, Filter: "FlateDecode" } as never));
  };
  if (!clear && gray && bilevel) {
    const row = Math.ceil(width / 8);
    const bits = new Uint8Array(row * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4] > 127) bits[y * row + (x >> 3)] |= 128 >> (x & 7);
    return packed(bits, { ColorSpace: "DeviceGray", BitsPerComponent: 1 });
  }
  const jpeg = async () => {
    let blob: Blob | null = null;
    for (const quality of [0.93, 0.88, 0.82, 0.76]) {
      blob = await canvasBlob(canvas, "image/jpeg", quality);
      if (!blob || blob.size <= size * 1.1) break;
    }
    return blob && (await doc.embedJpg(await blob.arrayBuffer())).ref;
  };
  if (!clear && changes > (width * height) / 12) {
    const photo = await jpeg();
    if (photo) return photo;
  }
  const channels = gray ? 1 : 3;
  const pixels = new Uint8Array(width * height * channels);
  const alpha = clear ? new Uint8Array(width * height) : null;
  for (let i = 0, p = 0, k = 0; i < data.length; i += 4, k++) {
    pixels[p++] = data[i];
    if (channels === 3) {
      pixels[p++] = data[i + 1];
      pixels[p++] = data[i + 2];
    }
    if (alpha) alpha[k] = data[i + 3];
  }
  const mask = alpha ? await packed(alpha, { ColorSpace: "DeviceGray", BitsPerComponent: 8 }) : undefined;
  const exact = await packed(pixels, { ColorSpace: channels === 1 ? "DeviceGray" : "DeviceRGB", BitsPerComponent: 8, ...(mask ? { SMask: mask } : {}) });
  if (clear || written <= size * 1.3) return exact;
  // It was a JPEG with even areas before.
  const photo = await jpeg();
  if (!photo) return exact;
  context.delete(exact);
  return photo;
}

function toCanvas(image: any): HTMLCanvasElement | null {
  const { width, height, bitmap, data, kind } = image ?? {};
  if (!width || !height || width * height > 60_000_000) return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  if (bitmap) context.drawImage(bitmap, 0, 0);
  else if (data) {
    const out = context.createImageData(width, height);
    const row = (width + 7) >> 3;
    for (let i = 0; i < width * height; i++) {
      const at = i * 4;
      if (kind === 1) {
        const y = Math.floor(i / width);
        const x = i - y * width;
        out.data[at] = out.data[at + 1] = out.data[at + 2] = data[y * row + (x >> 3)] & (128 >> (x & 7)) ? 255 : 0;
        out.data[at + 3] = 255;
      } else {
        const from = i * (kind === 2 ? 3 : 4);
        out.data[at] = data[from];
        out.data[at + 1] = data[from + 1];
        out.data[at + 2] = data[from + 2];
        out.data[at + 3] = kind === 2 ? 255 : data[from + 3];
      }
    }
    context.putImageData(out, 0, 0);
  } else return null;
  return canvas;
}

const waitFor = (store: any, id: string) =>
  new Promise<any>((resolve) => {
    const timer = setTimeout(() => resolve(null), 15000);
    store.get(id, (value: any) => {
      clearTimeout(timer);
      resolve(value);
    });
  });

export interface PageDrawing {
  page: any;
  list: OperatorList;
  OPS: Record<string, number>;
  pictures: Picture[];
}

/** Erases what the covers hide from every picture they touch. Returns false when a picture could not be changed. */
export async function erasePictures(doc: PDFDocument, edits: StreamEdits, source: PageSource, covers: Cover[], { page, list, OPS, pictures }: PageDrawing): Promise<boolean> {
  let complete = true;
  const free = [...pictures];
  const near = (a: Box, b: Box) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.width - b.width) + Math.abs(a.height - b.height);
  for (const use of source.images) {
    const hits = covers.filter((c) => overlap(c, use.box) > 0.5);
    if (!hits.length) continue;
    if (hits.some((c) => inside(use.box, c))) {
      edits.set(use.stream, use.index, "");
      continue;
    }
    // The clip can make the shown box smaller, never larger.
    const found = free.filter((p) => inside(p, use.box, 1.5)).sort((a, b) => near(a, use.box) - near(b, use.box))[0];
    if (!found) {
      complete = false;
      continue;
    }
    free.splice(free.indexOf(found), 1);
    const done = (await erasePixels(doc, edits, use, hits, found, page, list, OPS)) || (await eraseDrawing(doc, edits, use, hits, found, page, list, OPS));
    if (!done) complete = false;
  }
  return complete;
}

/** An ordinary picture keeps its size and place; only its pixels change. */
async function erasePixels(doc: PDFDocument, edits: StreamEdits, use: ImageUse, covers: Cover[], picture: Picture, page: any, list: OperatorList, OPS: Record<string, number>): Promise<boolean> {
  if (list.fnArray[picture.op] !== OPS.paintImageXObject || !use.image) return false;
  const id: string = list.argsArray[picture.op][0];
  const image = await waitFor(id.startsWith("g_") ? page.commonObjs : page.objs, id);
  const back = invert(use.matrix);
  const canvas = toCanvas(image);
  if (!canvas || !back) return false;
  const context = canvas.getContext("2d")!;
  for (const c of covers) {
    context.beginPath();
    for (const [x, y] of [[c.x, c.y], [c.x + c.width, c.y], [c.x + c.width, c.y + c.height], [c.x, c.y + c.height]]) {
      const [u, v] = applyMatrix(back, x, y);
      context.lineTo(u * canvas.width, (1 - v) * canvas.height);
    }
    context.closePath();
    context.fillStyle = c.color;
    context.fill();
  }
  const name = edits.addObject(use.stream, await embedCanvas(doc, canvas, use.image.getContentsSize()));
  canvas.width = canvas.height = 0;
  edits.set(use.stream, use.index, `/${name} Do`);
  return true;
}

/** Stencils and pictures inside the content stream: drawn once more without the covered part. */
async function eraseDrawing(doc: PDFDocument, edits: StreamEdits, use: ImageUse, covers: Cover[], picture: Picture, page: any, list: OperatorList, OPS: Record<string, number>): Promise<boolean> {
  const back = invert(use.matrix);
  if (!back) return false;
  const box: Box = { x: picture.x, y: picture.y, width: picture.width, height: picture.height };
  const scale = Math.min(Math.max(2, (picture.pixels?.[0] ?? 0) / box.width || 0), 300 / 72, Math.sqrt(30_000_000 / (box.width * box.height)));
  const canvas = await drawPart(page, list, OPS, { box, scale, keep: (op) => op === picture.op });
  const context = canvas.getContext("2d")!;
  for (const c of covers) context.clearRect((c.x - box.x) * scale, (c.y - box.y) * scale, c.width * scale, c.height * scale);
  const name = edits.addObject(use.stream, await embedCanvas(doc, canvas));
  canvas.width = canvas.height = 0;
  const place = multiply([box.width, 0, 0, -box.height, box.x, box.y + box.height], back);
  edits.set(use.stream, use.index, `q ${place.map((v) => String(Math.round(v * 1e6) / 1e6)).join(" ")} cm /${name} Do Q`);
  return true;
}

