import { encodePicture, freeCanvas, newCanvas } from "@/lib/image/picture";
import { loadPdfJs, PDFJS_DOC_OPTIONS } from "@/lib/pdf/pdf-utils";

const HEIGHT = 168;

/** A small picture of the first page, and the number of pages. */
export async function readCover(file: File): Promise<{ url: string; pages: number }> {
  if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
    const { drawSmooth, openPicture } = await import("@/lib/image/picture");
    const picture = await openPicture(file);
    try {
      const scale = Math.min(1, HEIGHT / picture.height);
      const [canvas, context] = newCanvas(picture.width * scale, picture.height * scale);
      drawSmooth(context, picture.source, { x: 0, y: 0, width: picture.width, height: picture.height }, { x: 0, y: 0, width: canvas.width, height: canvas.height });
      const blob = await encodePicture(canvas, "png");
      freeCanvas(canvas);
      return { url: URL.createObjectURL(blob), pages: 1 };
    } finally {
      picture.release();
    }
  }
  const pdfjs = await loadPdfJs();
  const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer(), ...PDFJS_DOC_OPTIONS }).promise;
  try {
    const page = await pdf.getPage(1);
    const { height } = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: HEIGHT / height });
    const [canvas, context] = newCanvas(viewport.width, viewport.height);
    await page.render({ canvasContext: context, viewport }).promise;
    const blob = await encodePicture(canvas, "jpg", 0.8);
    freeCanvas(canvas);
    return { url: URL.createObjectURL(blob), pages: pdf.numPages };
  } finally {
    void pdf.destroy();
  }
}
