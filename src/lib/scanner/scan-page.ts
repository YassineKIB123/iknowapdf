/** One scanned page: the photo it came from, how it is cut and cleaned, and the finished picture. */
import { openPicture } from "@/lib/image/signature";
import { detectDocumentCorners, looksLikePaper, processCanvasWithFilter, warpPerspective, type FilterType, type Point } from "./image-processing";
import { canvasBlob } from "@/lib/background";

/** The photo, upright and small enough for every phone. */
export interface ScanPhoto {
  url: string;
  width: number;
  height: number;
}

export interface ScanLook {
  /** Page corners as shares of the photo: top left, top right, bottom right, bottom left. */
  corners: Point[];
  /** Quarter turns clockwise. */
  turn: number;
  filter: FilterType;
  /** B&W strength: -40 (lighter) to +40 (darker). */
  bwOffset: number;
}

export interface ScannedPage extends ScanLook {
  id: string;
  photo: ScanPhoto;
  url: string;
  blob: Blob;
}

/** iPhones show nothing for canvases above 16.7 megapixels. */
const PHOTO_LIMIT = 4000;

const toBlob = async (canvas: HTMLCanvasElement, type: string, quality?: number) => {
  const blob = await canvasBlob(canvas, type, quality);
  if (!blob) throw new Error("This picture is too large for your browser.");
  return blob;
};

const release = (canvas: HTMLCanvasElement) => {
  canvas.width = canvas.height = 0;
};

export async function photoFromCanvas(canvas: HTMLCanvasElement): Promise<ScanPhoto> {
  const context = canvas.getContext("2d");
  if (context) {
    // Clear areas would turn black in a JPEG.
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  const { width, height } = canvas;
  const url = URL.createObjectURL(await toBlob(canvas, "image/jpeg", 0.95));
  release(canvas);
  return { url, width, height };
}

/** Opens a photo file; HEIC and turned phone photos included. Throws when it isn't a picture. */
export const photoFromFile = async (file: File) => photoFromCanvas((await openPicture(file, PHOTO_LIMIT)).canvas);

async function load(photo: ScanPhoto): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = photo.url;
  await image.decode();
  return image;
}

export const findCorners = async (photo: ScanPhoto) => detectDocumentCorners(await load(photo));

/** The last page that was cut out, so that changing its filter doesn't cut it out again. */
let flat: { key: string; canvas: HTMLCanvasElement } | null = null;

async function flatten(photo: ScanPhoto, corners: Point[]): Promise<HTMLCanvasElement> {
  const key = photo.url + JSON.stringify(corners);
  if (flat?.key !== key) {
    const canvas = await warpPerspective(await load(photo), corners.map((c) => ({ x: c.x * photo.width, y: c.y * photo.height })));
    if (flat) release(flat.canvas);
    flat = { key, canvas };
  }
  return flat.canvas;
}

/** Frees the memory of the last page that was worked on. */
export function forgetScan() {
  if (flat) release(flat.canvas);
  flat = null;
}

/** The filter to start with: photos and dark slides have no paper to whiten. */
export const suggestFilter = async (photo: ScanPhoto, corners: Point[]): Promise<FilterType> => (looksLikePaper(await flatten(photo, corners)) ? "magic" : "original");

/** Cuts the page out, cleans it and turns it. B&W pages are PNG: a JPEG would blur the edges of the letters. */
export async function renderScan(photo: ScanPhoto, { corners, turn, filter, bwOffset }: ScanLook): Promise<Blob> {
  const clean = processCanvasWithFilter(await flatten(photo, corners), filter, { bwOffset });
  let page = clean;
  if (turn % 4) {
    const side = turn % 2 === 1;
    page = document.createElement("canvas");
    page.width = side ? clean.height : clean.width;
    page.height = side ? clean.width : clean.height;
    const context = page.getContext("2d");
    if (!context) throw new Error("Your browser couldn't create an image canvas.");
    context.translate(page.width / 2, page.height / 2);
    context.rotate((turn * Math.PI) / 2);
    context.drawImage(clean, -clean.width / 2, -clean.height / 2);
    release(clean);
  }
  const blob = await (filter === "bw" ? toBlob(page, "image/png") : toBlob(page, "image/jpeg", 0.9));
  release(page);
  return blob;
}

const A4 = [595.28, 841.89] as const;
const LETTER = [612, 792] as const;
const MARGIN = 24;

/** One PDF page per scan. Pages of paper fill the sheet; receipts and cards keep their shape on A4. */
export async function scansToPdf(pages: { blob: Blob; filter: FilterType }[]): Promise<Uint8Array> {
  const { PDFDocument } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  for (const { blob, filter } of pages) {
    const bytes = await blob.arrayBuffer();
    const image = await (filter === "bw" ? doc.embedPng(bytes) : doc.embedJpg(bytes));
    const wide = image.width > image.height;
    const shape = Math.max(image.width, image.height) / Math.min(image.width, image.height);
    const isPage = shape > 1.2 && shape < 1.55;
    const [short, long] = isPage && shape < 1.35 ? LETTER : A4;
    const [width, height] = wide ? [long, short] : [short, long];
    const margin = isPage ? 0 : MARGIN;
    const scale = Math.min((width - margin * 2) / image.width, (height - margin * 2) / image.height);
    const page = doc.addPage([width, height]);
    page.drawImage(image, { x: (width - image.width * scale) / 2, y: (height - image.height * scale) / 2, width: image.width * scale, height: image.height * scale });
  }
  return doc.save({ useObjectStreams: true });
}
