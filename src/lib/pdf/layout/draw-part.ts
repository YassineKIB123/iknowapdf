/**
 * Draws parts of a PDF page: one figure on a clear background, or the page without the text that is
 * written separately. pdf.js can't leave things out, so it gets an edited copy of the operator list
 * it produced itself. This uses internals of the bundled pdf.js 3.11 (public/pdfjs).
 */
import type { Box, OperatorList } from "./page-content";
import { canvasBlob } from "@/lib/background";

/* eslint-disable @typescript-eslint/no-explicit-any -- pdf.js is loaded as an untyped global script. */

/** The operator list with everything `keep` turns down left out. */
function filterOperators(list: OperatorList, OPS: Record<string, number>, keep: (op: number, isText: boolean) => boolean): OperatorList {
  const paths = new Set([OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const images = new Set([
    OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintInlineImageXObjectGroup, OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObject,
    OPS.paintImageMaskXObjectGroup, OPS.paintImageMaskXObjectRepeat, OPS.paintSolidColorImageMask, OPS.shadingFill,
  ]);
  const fnArray: number[] = [];
  const argsArray: any[] = [];
  const push = (fn: number, args: any) => {
    fnArray.push(fn);
    argsArray.push(args);
  };
  const modes: number[] = [];
  let mode = 0;
  // A soft mask is a stencil for something else: it always stays whole.
  const masks: boolean[] = [];
  let inMask = 0;
  list.fnArray.forEach((fn, i) => {
    const args = list.argsArray[i];
    if (fn === OPS.save) modes.push(mode);
    else if (fn === OPS.restore) mode = modes.pop() ?? 0;
    else if (fn === OPS.setTextRenderingMode) mode = args[0];
    else if (fn === OPS.beginGroup) {
      const mask = Boolean(args?.[0]?.smask);
      masks.push(mask);
      if (mask) inMask++;
    } else if (fn === OPS.endGroup && masks.pop()) inMask--;
    if (inMask) push(fn, args);
    else if (fn === OPS.showText && !keep(i, true)) {
      push(OPS.setTextRenderingMode, [3]);
      push(fn, args);
      push(OPS.setTextRenderingMode, [mode]);
    } else if (paths.has(fn) && !keep(i, false)) push(OPS.endPath, null);
    else if (images.has(fn) && !keep(i, false)) push(OPS.markPoint, []);
    else push(fn, args);
  });
  return { fnArray, argsArray, separateAnnots: list.separateAnnots };
}

export interface PartOptions {
  box: Box;
  /** Pixels per point. */
  scale: number;
  keep: (op: number, isText: boolean) => boolean;
  /** CSS color, or undefined to leave the background clear. */
  background?: string;
  rotation?: number;
}

export async function drawPart(page: any, list: OperatorList, OPS: Record<string, number>, { box, scale, keep, background, rotation }: PartOptions): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(box.width * scale));
  canvas.height = Math.max(1, Math.round(box.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Your browser couldn't create an image canvas.");
  const own = filterOperators(list, OPS, keep);
  // Every drawing gets its own state in pdf.js, or it would reuse the full list from before.
  const states = page._intentStates;
  const pump = page._pumpOperatorList;
  page._intentStates = new Map();
  page._pumpOperatorList = (intent: any) => {
    // render() finishes setting up right after this call.
    queueMicrotask(() => {
      const state = page._intentStates.get(intent.cacheKey);
      page._renderPageChunk({ length: own.fnArray.length, fnArray: own.fnArray, argsArray: own.argsArray, lastChunk: true, separateAnnots: own.separateAnnots ?? null }, state);
      page._startRenderPage(true, intent.cacheKey);
    });
  };
  try {
    const viewport = page.getViewport(rotation === undefined ? { scale } : { scale, rotation });
    await page.render({ canvasContext: context, viewport, transform: [1, 0, 0, 1, -box.x * scale, -box.y * scale], background: background ?? "rgba(0,0,0,0)" }).promise;
  } catch (error) {
    canvas.width = canvas.height = 0;
    throw error;
  } finally {
    page._intentStates = states;
    page._pumpOperatorList = pump;
  }
  return canvas;
}

export interface EncodedImage {
  bytes: Uint8Array;
  type: "png" | "jpeg";
  /** The color of all of it, when there is only one. */
  plain?: string;
}

function plainColor(canvas: HTMLCanvasElement): string | undefined {
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  for (let y = 0; y < canvas.height; y += 256) {
    const data = new Uint32Array(context.getImageData(0, y, canvas.width, Math.min(256, canvas.height - y)).data.buffer);
    const first = new Uint32Array(context.getImageData(0, 0, 1, 1).data.buffer)[0];
    if (data.some((pixel) => pixel !== first)) return undefined;
  }
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** Photos as JPEG, everything with flat colors or clear areas as PNG. */
export async function encodeCanvas(canvas: HTMLCanvasElement, forcePng = false): Promise<EncodedImage> {
  let photo = false;
  let opaque = false;
  if (!forcePng) {
    const sample = document.createElement("canvas");
    sample.width = Math.min(96, canvas.width);
    sample.height = Math.min(96, canvas.height);
    const context = sample.getContext("2d");
    if (context) {
      context.imageSmoothingEnabled = false;
      context.drawImage(canvas, 0, 0, sample.width, sample.height);
      const { data } = context.getImageData(0, 0, sample.width, sample.height);
      const colors = new Set<number>();
      let clear = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 250) clear++;
        colors.add(((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3));
      }
      opaque = clear === 0;
      photo = opaque && colors.size > (sample.width * sample.height) / 24 && canvas.width * canvas.height > 20000;
    }
    sample.width = sample.height = 0;
  }
  const save = (type: "jpeg" | "png") => canvasBlob(canvas, `image/${type}`, 0.92);
  let blob = await save(photo ? "jpeg" : "png");
  // Soft gradients and textures are far smaller as JPEG.
  if (blob && !photo && opaque && blob.size > 250_000) {
    const smaller = await save("jpeg");
    if (smaller && smaller.size < blob.size * 0.6) {
      blob = smaller;
      photo = true;
    }
  }
  if (!blob) throw new Error("Your browser couldn't save a picture from the PDF.");
  return { bytes: new Uint8Array(await blob.arrayBuffer()), type: photo ? "jpeg" : "png", plain: opaque && !photo ? plainColor(canvas) : undefined };
}
