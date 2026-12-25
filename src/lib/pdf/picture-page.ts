/** How a picture sits on its PDF page. Kept apart from the PDF code so that the preview loads fast. */
export interface PicturePage {
  orientation: "auto" | "portrait" | "landscape";
  /** In points. */
  margin: number;
  pageSize: "A4" | "Letter" | "fit";
}

/** Quarter turns to the right. */
export type Turn = 0 | 1 | 2 | 3;

const A4 = [595.28, 841.89] as const;
const LETTER = [612, 792] as const;

/** The page for a picture and the place of the picture on it, in points. */
export function placePicture(width: number, height: number, { orientation, margin, pageSize }: PicturePage) {
  if (pageSize === "fit") {
    // The size it has on a screen (96 pixels per inch), up to the length of an A4 page: a phone
    // photo with a point for every pixel would make a page of more than a meter.
    const scale = Math.min(0.75, A4[1] / Math.max(width, height));
    const [w, h] = [width * scale, height * scale];
    return { page: [w + margin * 2, h + margin * 2] as [number, number], x: margin, y: margin, width: w, height: h };
  }
  const wide = orientation === "auto" ? width > height : orientation === "landscape";
  const [short, long] = pageSize === "Letter" ? LETTER : A4;
  const page: [number, number] = wide ? [long, short] : [short, long];
  const scale = Math.min((page[0] - margin * 2) / width, (page[1] - margin * 2) / height);
  const [w, h] = [width * scale, height * scale];
  return { page, x: (page[0] - w) / 2, y: (page[1] - h) / 2, width: w, height: h };
}
