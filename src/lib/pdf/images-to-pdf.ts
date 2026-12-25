/** Pictures to PDF pages. JPEG files go in untouched, so nothing is lost and the PDF stays small. */
import {
  PDFDocument, PDFName, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState,
  type PDFImage, type PDFRawStream,
} from "pdf-lib";
import { readJpegOrientation } from "./pdf-utils";
import { placePicture, type PicturePage, type Turn } from "./picture-page";
import { canvasBlob } from "@/lib/background";

/** iPhone and camera photos carry a color profile; without it their colors come out duller. */
async function keepColors(pdf: PDFDocument, image: PDFImage, jpeg: Uint8Array) {
  const parts: Uint8Array[] = [];
  for (let at = 2; at + 4 < jpeg.length && jpeg[at] === 0xff; ) {
    const marker = jpeg[at + 1];
    const length = (jpeg[at + 2] << 8) | jpeg[at + 3];
    if (marker === 0xda || length < 2) break;
    if (marker === 0xe2 && String.fromCharCode(...jpeg.subarray(at + 4, at + 15)) === "ICC_PROFILE") {
      parts[jpeg[at + 16]] = jpeg.subarray(at + 18, at + 2 + length);
    }
    at += 2 + length;
  }
  const profile = new Uint8Array(await new Blob(parts.filter(Boolean) as BlobPart[]).arrayBuffer());
  if (String.fromCharCode(...profile.subarray(16, 20)) !== "RGB ") return;
  await image.embed();
  const { dict } = pdf.context.lookup(image.ref) as PDFRawStream;
  if (dict.get(PDFName.of("ColorSpace")) !== PDFName.of("DeviceRGB")) return;
  const stream = pdf.context.flateStream(profile, { N: 3, Alternate: "DeviceRGB" });
  dict.set(PDFName.of("ColorSpace"), pdf.context.obj(["ICCBased", pdf.context.register(stream)]));
}

const encode = async (canvas: HTMLCanvasElement, type: string, name: string) => {
  const blob = await canvasBlob(canvas, type, 0.95);
  if (!blob) throw new Error(`"${name}" is too large for your browser.`);
  return blob.arrayBuffer();
};

/** The picture and its EXIF orientation. The file's own bytes decide what it is, not its name. */
async function embedPicture(pdf: PDFDocument, file: File): Promise<{ image: PDFImage; turn: number }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
      const image = await pdf.embedJpg(bytes);
      await keepColors(pdf, image, bytes);
      return { image, turn: readJpegOrientation(bytes.buffer) };
    }
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return { image: await pdf.embedPng(bytes), turn: 1 };
  } catch {
    // An unusual variant: the browser's own decoder opens it below.
  }
  const { openPicture } = await import("@/lib/image/signature");
  const { canvas, clear } = await openPicture(file, 4000).catch(() => {
    throw new Error(`"${file.name}" couldn't be opened. It may be damaged, or not a picture.`);
  });
  const drawn = clear || /gif|bmp|svg/.test(file.type);
  const data = await encode(canvas, drawn ? "image/png" : "image/jpeg", file.name);
  canvas.width = canvas.height = 0;
  return { image: drawn ? await pdf.embedPng(data) : await pdf.embedJpg(data), turn: 1 };
}

/** Where the stored picture goes so that it shows upright: one matrix for each EXIF orientation. */
function matrixFor(turn: number, x: number, y: number, w: number, h: number): [number, number, number, number, number, number] {
  switch (turn) {
    case 2: return [-w, 0, 0, h, x + w, y];
    case 3: return [-w, 0, 0, -h, x + w, y + h];
    case 4: return [w, 0, 0, -h, x, y + h];
    case 5: return [0, -h, -w, 0, x + w, y + h];
    case 6: return [0, -h, w, 0, x, y + h];
    case 7: return [0, h, w, 0, x, y];
    case 8: return [0, h, -w, 0, x + w, y];
    default: return [w, 0, 0, h, x, y];
  }
}

/** The EXIF orientation that follows when a picture is turned a quarter to the right. */
const NEXT_TURN = [0, 6, 7, 8, 5, 2, 3, 4, 1];

/** One page per picture. `turns` are the visitor's own turns, on top of what the camera wrote. */
export async function imagesToPDF(files: File[], options: PicturePage, turns: Turn[] = []): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  for (const [i, file] of files.entries()) {
    const { image, turn: own } = await embedPicture(pdf, file);
    let turn = own || 1;
    for (let k = turns[i] ?? 0; k > 0; k--) turn = NEXT_TURN[turn] ?? 1;
    const [width, height] = turn >= 5 ? [image.height, image.width] : [image.width, image.height];
    const place = placePicture(width, height, options);
    const page = pdf.addPage(place.page);
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(...matrixFor(turn, place.x, place.y, place.width, place.height)),
      drawObject(page.node.newXObject("Image", image.ref)),
      popGraphicsState()
    );
  }
  return pdf.save({ useObjectStreams: true });
}
