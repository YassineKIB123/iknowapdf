/** Cuts a part out of a picture, turned and mirrored the way it is seen. */
import { drawableSize, encodePicture, freeCanvas, newCanvas, type OpenPicture, type PictureFormat } from "./picture";

/** Quarter turns to the right, then mirrored left to right. */
export interface View {
  turn: 0 | 1 | 2 | 3;
  mirrored: boolean;
}

const quarter = (turn: number) => (((turn % 4) + 4) % 4) as View["turn"];
/** The view after another turn to the right (1) or left (-1). */
export const turned = (view: View, by: 1 | -1): View => ({ ...view, turn: quarter(view.turn + (view.mirrored ? -by : by)) });
export const mirrored = (view: View): View => ({ ...view, mirrored: !view.mirrored });
export const upended = (view: View): View => ({ turn: quarter(view.turn + 2), mirrored: !view.mirrored });

export const sizeIn = (view: View, width: number, height: number) => (view.turn % 2 ? { width: height, height: width } : { width, height });

/** Draws the picture as it is seen, with the point (x, y) in the top left corner. */
function drawView(context: CanvasRenderingContext2D, source: CanvasImageSource, width: number, height: number, view: View, scale: number, x: number, y: number) {
  const seen = sizeIn(view, width, height);
  context.save();
  context.scale(scale, scale);
  context.translate(-x, -y);
  if (view.mirrored) {
    context.translate(seen.width, 0);
    context.scale(-1, 1);
  }
  if (view.turn) {
    context.translate(view.turn === 3 ? 0 : seen.width, view.turn === 1 ? 0 : seen.height);
    context.rotate((view.turn * Math.PI) / 2);
  }
  context.drawImage(source, 0, 0, width, height);
  context.restore();
}

/** Shows a small version in the page. */
export function showView(canvas: HTMLCanvasElement, source: HTMLCanvasElement, view: View) {
  const seen = sizeIn(view, source.width, source.height);
  canvas.width = seen.width;
  canvas.height = seen.height;
  const context = canvas.getContext("2d");
  if (context) drawView(context, source, source.width, source.height, view, 1, 0, 0);
}

export interface Part {
  x: number;
  y: number;
  width: number;
  height: number;
}

export async function cropPicture(picture: OpenPicture, view: View, part: Part, options: { round: boolean; format: PictureFormat; quality: number }): Promise<{ blob: Blob; width: number; height: number; reduced: boolean }> {
  const size = drawableSize(part.width, part.height);
  const [canvas, context] = newCanvas(size.width, size.height);
  try {
    if (options.format === "jpg") {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, size.width, size.height);
    }
    if (options.round) {
      context.beginPath();
      context.ellipse(size.width / 2, size.height / 2, size.width / 2, size.height / 2, 0, 0, Math.PI * 2);
      context.clip();
    }
    const scale = size.width / part.width;
    context.imageSmoothingEnabled = scale !== 1 || picture.vector;
    drawView(context, picture.source, picture.width, picture.height, view, scale, part.x, part.y);
    return { blob: await encodePicture(canvas, options.format, options.quality), ...size, reduced: scale < 1 };
  } finally {
    freeCanvas(canvas);
  }
}
