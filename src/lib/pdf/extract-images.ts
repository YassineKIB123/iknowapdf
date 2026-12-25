/** Finds the pictures inside a PDF and saves them: JPEG photos byte for byte, everything else without loss. */
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFObjectCopier, PDFRawStream, PDFRef, PDFStream } from "pdf-lib";
import type { PDFObject } from "pdf-lib";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { drawableSize, drawSmooth, encodePicture, freeCanvas, newCanvas } from "../image/picture";
import { decodeStream, getPageContent, isName, multiply, numbersOf, parseContentStream } from "./content-stream";
import type { ContentOp, Matrix } from "./content-stream";
import { loadPdfJs, openPdfForEditing, PDFJS_DOC_OPTIONS, readJpegOrientation } from "./pdf-utils";

export interface FoundPicture {
  id: number;
  /** As it is seen on the page, turned the right way up. */
  width: number;
  height: number;
  pages: number[];
  /** What "as it is" gives. */
  format: "jpg" | "png";
  /** The JPEG inside the PDF is taken out without saving it again. */
  original: boolean;
  /** Bullets, lines, icons and the like. */
  tiny: boolean;
}

export interface PictureBook {
  pictures: FoundPicture[];
  /** A small version that fits into a square with this side. */
  thumbnail: (id: number, side: number) => Promise<Blob>;
  save: (id: number, as: "original" | "jpg" | "png") => Promise<{ blob: Blob; extension: "jpg" | "png"; smaller: boolean }>;
  close: () => void;
}

const N = (name: string) => PDFName.of(name);
const TINY = 40;

interface Source {
  key: string;
  width: number;
  height: number;
  /** EXIF orientation that shows the picture the way the page does. */
  turn: number;
  pages: Set<number>;
  stream?: PDFRawStream;
  inline?: { bytes: Uint8Array; resources: PDFDict | undefined };
  jpeg?: Blob;
  lossy?: boolean;
}

const numberIn = (dict: PDFDict, key: string) => {
  const value = dict.lookup(N(key));
  return value instanceof PDFNumber ? value.asNumber() : 0;
};

function filtersOf(dict: PDFDict): PDFName[] {
  const filter = dict.lookup(N("Filter"));
  if (filter instanceof PDFName) return [filter];
  return filter instanceof PDFArray ? filter.asArray().map((_, i) => filter.lookup(i)).filter((f): f is PDFName => f instanceof PDFName) : [];
}

/** The EXIF number for the quarter turn (and mirroring) of a picture that is drawn with this matrix. */
function turnOf([a, b, c, d]: readonly number[]): number {
  if (Math.abs(a) + Math.abs(d) >= Math.abs(b) + Math.abs(c)) return a >= 0 ? (d >= 0 ? 1 : 4) : d >= 0 ? 2 : 3;
  return b >= 0 ? (c >= 0 ? 7 : 8) : c >= 0 ? 6 : 5;
}

/** Where x, y and the start go when a w × h picture is drawn with an EXIF orientation, in PDF coordinates. */
function turnMatrix(turn: number, w: number, h: number): Matrix {
  const matrices: Record<number, Matrix> = {
    1: [w, 0, 0, h, 0, 0],
    2: [-w, 0, 0, h, w, 0],
    3: [-w, 0, 0, -h, w, h],
    4: [w, 0, 0, -h, 0, h],
    5: [0, -w, -h, 0, h, w],
    6: [0, -w, h, 0, 0, w],
    7: [0, w, h, 0, 0, 0],
    8: [0, w, -h, 0, h, 0],
  };
  return matrices[turn];
}

/** Every picture that is painted somewhere, in reading order. */
function collect(doc: PDFDocument, onPage: (done: number, total: number) => void): Source[] {
  const found = new Map<string, Source>();
  const parsed = new Map<PDFStream, { bytes: Uint8Array; ops: ContentOp[] }>();
  const contentOf = (stream: PDFStream) => {
    let known = parsed.get(stream);
    if (!known) {
      const bytes = decodeStream(stream) ?? new Uint8Array();
      parsed.set(stream, (known = { bytes, ops: parseContentStream(bytes) }));
    }
    return known;
  };
  let page = 0;

  const add = (key: string, matrix: Matrix, make: () => Omit<Source, "key" | "turn" | "pages">) => {
    const known = found.get(key);
    if (known) return void known.pages.add(page);
    const source = make();
    if (source.width > 0 && source.height > 0) found.set(key, { ...source, key, turn: turnOf(matrix), pages: new Set([page]) });
  };

  const walkForm = (form: PDFStream, resources: PDFDict | undefined, matrix: Matrix, depth: number) => {
    const { bytes, ops } = contentOf(form);
    const own = numbersOf(form.dict.lookupMaybe(N("Matrix"), PDFArray));
    walk(bytes, ops, form.dict.lookupMaybe(N("Resources"), PDFDict) ?? resources, own?.length === 6 ? multiply(own, matrix) : matrix, depth + 1);
  };

  const walk = (bytes: Uint8Array, ops: ContentOp[], resources: PDFDict | undefined, start: Matrix, depth: number) => {
    if (depth > 8) return;
    const xObjects = resources?.lookupMaybe(N("XObject"), PDFDict);
    const stack: Matrix[] = [];
    let matrix = start;
    for (const { op, args, start: from, end: to } of ops) {
      const last = args[args.length - 1];
      if (op === "q") stack.push(matrix);
      else if (op === "Q") matrix = stack.pop() ?? matrix;
      else if (op === "cm" && args.length >= 6) matrix = multiply(args.slice(-6) as number[], matrix);
      else if (op === "INLINE_IMAGE") {
        const value = (...names: string[]) => {
          const at = args.findIndex((entry, i) => i % 2 === 0 && isName(entry) && names.includes(entry.name));
          return at < 0 ? undefined : args[at + 1];
        };
        const [width, height] = [value("W", "Width"), value("H", "Height")].map((v) => (typeof v === "number" ? v : 0));
        const raw = bytes.slice(from, to);
        let hash = 0;
        for (const byte of raw) hash = (Math.imul(hash, 31) + byte) | 0;
        add(`inline ${raw.length} ${hash}`, matrix, () => ({ width, height, inline: { bytes: raw, resources } }));
      } else if ((op === "scn" || op === "SCN") && isName(last)) {
        const pattern = resources?.lookupMaybe(N("Pattern"), PDFDict)?.lookup(N(last.name));
        if (pattern instanceof PDFStream) walkForm(pattern, resources, [1, 0, 0, 1, 0, 0], depth);
      } else if (op === "Do" && isName(last)) {
        const ref = xObjects?.get(N(last.name));
        const target = xObjects?.lookup(N(last.name));
        if (!(target instanceof PDFStream)) continue;
        const kind = target.dict.lookup(N("Subtype"));
        if (kind === N("Form")) walkForm(target, resources, matrix, depth);
        else if (kind === N("Image") && target instanceof PDFRawStream) {
          add(ref instanceof PDFRef ? ref.tag : `direct ${page} ${last.name}`, matrix, () => ({ width: numberIn(target.dict, "Width"), height: numberIn(target.dict, "Height"), stream: target }));
        }
      }
    }
  };

  const all = doc.getPages();
  all.forEach((sheet, i) => {
    page = i + 1;
    onPage(i, all.length);
    const quarter = ((Math.round(sheet.getRotation().angle / 90) % 4) + 4) % 4;
    const view = ([[1, 0, 0, 1, 0, 0], [0, -1, 1, 0, 0, 0], [-1, 0, 0, -1, 0, 0], [0, 1, -1, 0, 0, 0]] as Matrix[])[quarter];
    try {
      const bytes = getPageContent(sheet);
      walk(bytes, parseContentStream(bytes), sheet.node.Resources(), view, 0);
    } catch {
      // One damaged page must not hide the pictures of the others.
    }
    const annotations = sheet.node.Annots();
    for (let k = 0; annotations && k < annotations.size(); k++) {
      try {
        const annotation = annotations.lookup(k);
        const normal = annotation instanceof PDFDict ? annotation.lookupMaybe(N("AP"), PDFDict)?.lookup(N("N")) : undefined;
        if (normal instanceof PDFStream) walkForm(normal, undefined, view, 0);
      } catch {
        // The same for a damaged comment.
      }
    }
  });
  return [...found.values()];
}

/** The same logo is often stored again for every page. */
function joinEqual(sources: Source[]): Source[] {
  const kept = new Map<string, Source>();
  for (const source of sources) {
    const contents = source.stream?.contents;
    let key = source.key;
    if (contents && source.stream) {
      let hash = 2166136261;
      const step = Math.max(1, Math.floor(contents.length / 8192));
      for (let i = 0; i < contents.length; i += step) hash = Math.imul(hash ^ contents[i], 16777619);
      const mask = source.stream.dict.lookup(N("SMask"));
      key = [source.width, source.height, source.turn, contents.length, hash, mask instanceof PDFRawStream ? mask.contents.length : 0, source.stream.dict.has(N("Mask"))].join(" ");
    }
    const known = kept.get(key);
    if (known) source.pages.forEach((page) => known.pages.add(page));
    else kept.set(key, source);
  }
  return [...kept.values()];
}

const segment = (marker: number, body: Uint8Array) => {
  const out = new Uint8Array(body.length + 4);
  out.set([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255]);
  out.set(body, 4);
  return out;
};

/** Reads the header of a JPEG: its size, number of colors, and the pieces in front of the picture data. */
function readJpeg(bytes: Uint8Array) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const segments: { marker: number; from: number; to: number; text: string }[] = [];
  let frame: { width: number; height: number; colors: number; bits: number } | null = null;
  let at = 2;
  while (at + 4 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    if (marker === 0xff) {
      at++;
      continue;
    }
    const to = at + 2 + (bytes[at + 2] << 8) + bytes[at + 3];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      frame = { bits: bytes[at + 4], height: (bytes[at + 5] << 8) | bytes[at + 6], width: (bytes[at + 7] << 8) | bytes[at + 8], colors: bytes[at + 9] };
    }
    if (marker === 0xda) break;
    segments.push({ marker, from: at, to, text: String.fromCharCode(...bytes.subarray(at + 4, Math.min(to, at + 18))) });
    at = to;
  }
  return frame ? { ...frame, segments } : null;
}

/** The JPEG inside the PDF, when a picture viewer shows it the same way as the PDF does. */
function originalJpeg(source: Source): Blob | null {
  const dict = source.stream?.dict;
  if (!dict || !source.stream) return null;
  const filters = filtersOf(dict);
  if (filters[filters.length - 1] !== N("DCTDecode")) return null;
  if (["SMask", "Mask"].some((key) => dict.lookup(N(key))) || numberIn(dict, "SMaskInData") > 0) return null;
  const decode = numbersOf(dict.lookupMaybe(N("Decode"), PDFArray));
  if (decode?.some((value, i) => value !== i % 2)) return null;
  const parameters = dict.lookup(N("DecodeParms"));
  if (parameters instanceof PDFDict && parameters.has(N("ColorTransform"))) return null;

  let bytes: Uint8Array | null = source.stream.contents;
  if (filters.length > 1) {
    const outer = dict.clone();
    outer.set(N("Filter"), dict.context.obj(filters.slice(0, -1)));
    outer.delete(N("DecodeParms"));
    bytes = decodeStream(PDFRawStream.of(outer, source.stream.contents));
  }
  const header = bytes && readJpeg(bytes);
  if (!bytes || !header || header.bits !== 8 || header.width !== source.width || header.height !== source.height) return null;

  const space = dict.lookup(N("ColorSpace"));
  const family = space instanceof PDFArray ? space.lookup(0) : space;
  const profile = space instanceof PDFArray && family === N("ICCBased") ? space.lookup(1) : undefined;
  const colors = family === N("DeviceRGB") || family === N("CalRGB") ? 3 : family === N("DeviceGray") || family === N("CalGray") ? 1 : profile instanceof PDFStream ? numberIn(profile.dict, "N") : 0;
  if (colors !== header.colors || ![1, 3].includes(colors)) return null;

  const isExif = (piece: { marker: number; text: string }) => piece.marker === 0xe1 && piece.text.startsWith("Exif");
  const start: Uint8Array[] = [];
  let skip = new Set<number>();
  const turned = readJpegOrientation(bytes.slice(0, 200_000).buffer as ArrayBuffer) !== source.turn;
  if (turned) {
    // PDF ignores the turn inside a JPEG and has its own. The file gets the one that is seen on the page.
    skip = new Set(header.segments.filter(isExif).map((piece) => piece.from));
    if (source.turn !== 1) start.push(segment(0xe1, new Uint8Array([69, 120, 105, 102, 0, 0, 77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, source.turn, 0, 0, 0, 0, 0, 0])));
  }
  if (profile instanceof PDFStream && !header.segments.some((piece) => piece.marker === 0xe2 && piece.text.startsWith("ICC_PROFILE"))) {
    // The color profile is stored next to the picture. Without it, photos in a wide color range look dull.
    const data = decodeStream(profile);
    if (data && data.length < 4_000_000 && !new TextDecoder("latin1").decode(data).replaceAll("\0", "").includes("sRGB")) {
      const size = 65_000;
      const count = Math.ceil(data.length / size);
      for (let i = 0; i < count; i++) {
        const part = data.subarray(i * size, (i + 1) * size);
        const body = new Uint8Array(14 + part.length);
        body.set([...new TextEncoder().encode("ICC_PROFILE\0"), i + 1, count]);
        body.set(part, 14);
        start.push(segment(0xe2, body));
      }
    }
  }
  if (!start.length && !skip.size) return new Blob([bytes as BlobPart], { type: "image/jpeg" });
  // JFIF wants to be the first piece.
  const jfif = header.segments[0]?.marker === 0xe0 ? header.segments[0] : null;
  const rest = header.segments[header.segments.length - 1].to;
  const kept = header.segments.filter((piece) => piece !== jfif && !skip.has(piece.from)).map((piece) => bytes!.subarray(piece.from, piece.to));
  const parts = [bytes.subarray(0, 2), ...(jfif ? [bytes.subarray(jfif.from, jfif.to)] : []), ...start, ...kept, bytes.subarray(rest)];
  return new Blob(parts as BlobPart[], { type: "image/jpeg" });
}

/** A PDF with one picture on each page, so that PDF.js can decode every kind. */
async function makeAlbum(doc: PDFDocument, sources: Source[]): Promise<{ pdf: PDFDocumentProxy; page: Map<Source, number> } | null> {
  if (!sources.length) return null;
  const album = await PDFDocument.create();
  const copier = PDFObjectCopier.for(doc.context, album.context);
  const place = new Map<Source, number>();
  for (const source of sources) {
    const [w, h] = source.turn > 4 ? [source.height, source.width] : [source.width, source.height];
    const page = album.addPage([w, h]);
    const matrix = `q ${turnMatrix(source.turn, source.width, source.height).join(" ")} cm `;
    let content: Uint8Array;
    if (source.inline) {
      const spaces = source.inline.resources?.lookup(N("ColorSpace"));
      if (spaces instanceof PDFDict) page.node.set(N("Resources"), album.context.obj({ ColorSpace: copier.copy(spaces) }));
      const [before, after] = [matrix, "\nQ"].map((text) => new TextEncoder().encode(text));
      content = new Uint8Array(before.length + source.inline.bytes.length + after.length);
      content.set(before);
      content.set(source.inline.bytes, before.length);
      content.set(after, before.length + source.inline.bytes.length);
    } else {
      const stream = source.stream!;
      const bare = PDFRawStream.of(stream.dict.clone(), stream.contents);
      for (const key of ["Metadata", "OC", "Alternates", "StructParent", "OPI"]) bare.dict.delete(N(key));
      const name = page.node.newXObject("Im", album.context.register(copier.copy(bare as PDFObject)));
      content = new TextEncoder().encode(`${matrix}${name.toString()} Do Q`);
    }
    page.node.set(N("Contents"), album.context.register(album.context.stream(content)));
    place.set(source, album.getPageCount());
  }
  const pdfjs = await loadPdfJs();
  return { pdf: await pdfjs.getDocument({ data: await album.save({ useObjectStreams: false }), ...PDFJS_DOC_OPTIONS }).promise, page: place };
}

/** Fax-like masks are painted in one color and mean black on white. */
const isStencil = (source: Source) => {
  if (source.stream) return source.stream.dict.lookup(N("ImageMask"))?.toString() === "true";
  const ops = source.inline ? parseContentStream(source.inline.bytes) : [];
  const args = ops[0]?.args ?? [];
  return args.some((entry, i) => i % 2 === 0 && isName(entry) && ["IM", "ImageMask"].includes(entry.name) && args[i + 1] === true);
};

export async function openPictures(bytes: Uint8Array, name: string, onProgress: (done: number, total: number) => void): Promise<PictureBook> {
  const { doc } = await openPdfForEditing(bytes, name);
  const sources = joinEqual(collect(doc, onProgress));
  for (const source of sources) {
    // A picture can be a single dot with a detailed mask: the larger of both counts.
    const mask = source.stream?.dict.lookup(N("SMask")) ?? source.stream?.dict.lookup(N("Mask"));
    source.jpeg = originalJpeg(source) ?? undefined;
    source.lossy = !!source.stream && filtersOf(source.stream.dict).some((f) => f === N("DCTDecode") || f === N("JPXDecode"));
    if (mask instanceof PDFStream) {
      source.width = Math.max(source.width, numberIn(mask.dict, "Width"));
      source.height = Math.max(source.height, numberIn(mask.dict, "Height"));
    }
  }
  const album = await makeAlbum(doc, sources.filter((source) => !source.jpeg));
  const hasMask = (source: Source) => !!source.stream && ["SMask", "Mask"].some((key) => source.stream!.dict.lookup(N(key)));

  const draw = async (source: Source, width: number, height: number, clear: boolean): Promise<HTMLCanvasElement> => {
    const [canvas, context] = newCanvas(width, height);
    if (source.jpeg) {
      const bitmap = await createImageBitmap(source.jpeg, { imageOrientation: "from-image" });
      drawSmooth(context, bitmap, { x: 0, y: 0, width: bitmap.width, height: bitmap.height }, { x: 0, y: 0, width, height });
      bitmap.close();
      return canvas;
    }
    const page = await album!.pdf.getPage(album!.page.get(source)!);
    try {
      const viewport = page.getViewport({ scale: width / (source.turn > 4 ? source.height : source.width) });
      await page.render({ canvasContext: context, viewport, background: clear && !isStencil(source) ? "rgba(0,0,0,0)" : "#ffffff" } as Parameters<typeof page.render>[0]).promise;
    } finally {
      page.cleanup();
    }
    return canvas;
  };

  const seen = (source: Source) => (source.turn > 4 ? { width: source.height, height: source.width } : { width: source.width, height: source.height });
  return {
    pictures: sources.map((source, id) => ({
      id,
      ...seen(source),
      pages: [...source.pages].sort((a, b) => a - b),
      format: source.jpeg || (source.lossy && !hasMask(source)) ? "jpg" : "png",
      original: !!source.jpeg,
      tiny: source.width < TINY || source.height < TINY,
    })),
    async thumbnail(id, side) {
      const size = seen(sources[id]);
      const scale = Math.min(1, side / Math.max(size.width, size.height));
      const canvas = await draw(sources[id], Math.max(1, Math.round(size.width * scale)), Math.max(1, Math.round(size.height * scale)), true);
      try {
        return await encodePicture(canvas, "png");
      } finally {
        freeCanvas(canvas);
      }
    },
    async save(id, as) {
      const source = sources[id];
      const extension = as === "original" ? (source.jpeg || (source.lossy && !hasMask(source)) ? "jpg" : "png") : as;
      if (source.jpeg && extension === "jpg") return { blob: source.jpeg, extension, smaller: false };
      const full = seen(source);
      const size = drawableSize(full.width, full.height);
      const canvas = await draw(source, size.width, size.height, extension === "png");
      try {
        return { blob: await encodePicture(canvas, extension, 0.95), extension, smaller: size.width < full.width };
      } finally {
        freeCanvas(canvas);
      }
    },
    close: () => void album?.pdf.loadingTask.destroy(),
  };
}
