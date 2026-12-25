import { PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString } from "pdf-lib";
import type { PDFDict, PDFFont, PDFImage, PDFObject, PDFPage, PDFRef } from "pdf-lib";
import { readElement, shape } from "./display-list";
import type { DisplayList, DrawItem, GlyphRun, Paint, PathSegment, Rgba, TextPiece, VectorShape } from "./display-list";
import { loadFontkit } from "./fonts";
import type { FontFile } from "./fonts";
import type { LayoutHost } from "./layout-host";
import { PX } from "./layout-host";
import { canvasBlob } from "@/lib/background";

/** Measurements in points. */
export interface PageBox {
  width: number;
  height: number;
  margin: { top: number; right: number; bottom: number; left: number };
  /** Distance of the header and footer from the page edges. */
  headerAt?: number;
  footerAt?: number;
}

export interface PageFurniture {
  default?: HTMLElement;
  first?: HTMLElement;
  even?: HTMLElement;
}

/** Text that flows over as many pages as it needs. `body` must be laid out at the column width. */
export interface FlowSection {
  kind: "flow";
  page: PageBox;
  body: HTMLElement;
  header?: PageFurniture;
  footer?: PageFurniture;
  /** Use the "first" header and footer on the section's first page. */
  titlePage?: boolean;
  /** Keep going on the current page instead of starting a new one. */
  continuous?: boolean;
  columns?: { count: number; gap: number; line: boolean };
  notes?: Map<string, HTMLElement>;
  pageNumberStart?: number;
  formatPageNumber?: (n: number) => string;
  /** Shrinks the content, e.g. to fit a wide sheet on the page. */
  scale?: number;
}

/** A page whose content is already placed, like a slide. */
export interface FixedPage {
  kind: "fixed";
  width: number;
  height: number;
  root: HTMLElement;
}

const num = (v: number) => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? "0" : String(r);
};
const rgb = (c: Rgba) => `${num(c[0])} ${num(c[1])} ${num(c[2])}`;

interface SubsetEmbedder {
  subset: { includeGlyph: (glyph: unknown) => number };
  glyphs: unknown[];
  glyphIdMap: Map<number, number>;
  glyphCache: { invalidate: () => void };
}

/** Everything shared by the pages of one output file: fonts, pictures, transparency. */
export class Writer {
  private fonts = new Map<string, { font: PDFFont; name: string }>();
  /** Fonts the PDF had before, by their id: text can go on in them. */
  readonly ownFonts = new Map<string, PDFObject>();
  private images = new Map<string, Promise<{ image: PDFImage; name: string } | null>>();
  private states = new Map<string, { name: string; ref: PDFRef }>();
  private shadings = 0;
  private invisible: { name: string; ref: PDFRef } | null = null;

  constructor(readonly doc: PDFDocument) {}

  async font(face: FontFile) {
    let entry = this.fonts.get(face.key);
    if (!entry && face.own !== undefined) {
      entry = { font: { ref: this.ownFonts.get(face.own) } as unknown as PDFFont, name: `F${this.fonts.size + 1}` };
      this.fonts.set(face.key, entry);
    } else if (!entry) {
      const font = await this.doc.embedFont(new Uint8Array(face.bytes), { subset: true });
      entry = { font, name: `F${this.fonts.size + 1}` };
      this.fonts.set(face.key, entry);
    }
    return entry;
  }

  /** Hex string for shaped glyphs. pdf-lib only encodes plain strings, which would lose kerning and marks. */
  encode(font: PDFFont, glyph: { id: number; code?: string }): string {
    if (glyph.code !== undefined) return glyph.code;
    const embedder = (font as unknown as { embedder: SubsetEmbedder }).embedder;
    const id = embedder.subset.includeGlyph(glyph);
    embedder.glyphs[id - 1] = glyph;
    embedder.glyphIdMap.set(glyph.id, id);
    embedder.glyphCache.invalidate();
    return id.toString(16).padStart(4, "0");
  }

  image(src: string) {
    let pending = this.images.get(src);
    if (!pending) {
      const name = `I${this.images.size + 1}`;
      pending = embedPicture(this.doc, src)
        .then((image) => ({ image, name }))
        .catch(() => null);
      this.images.set(src, pending);
    }
    return pending;
  }

  alpha(fill: number, stroke = fill) {
    const key = `${num(fill)}|${num(stroke)}`;
    let state = this.states.get(key);
    if (!state) {
      state = { name: `G${this.states.size + 1}`, ref: this.doc.context.register(this.doc.context.obj({ Type: "ExtGState", ca: fill, CA: stroke })) };
      this.states.set(key, state);
    }
    return state;
  }

  multiplyState() {
    let state = this.states.get("multiply");
    if (!state) this.states.set("multiply", (state = { name: "GM", ref: this.doc.context.register(this.doc.context.obj({ Type: "ExtGState", BM: "Multiply" })) }));
    return state;
  }

  nextShading = () => `S${++this.shadings}`;

  /** A font with no shapes: keeps text drawn as a picture selectable and searchable. */
  hiddenFont() {
    if (this.invisible) return this.invisible;
    const { context } = this.doc;
    const cmap =
      "/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Adobe-Identity-UCS def /CMapType 2 def\n" +
      "1 begincodespacerange <0000> <FFFF> endcodespacerange 1 beginbfrange <0000> <FFFF> <0000> endbfrange\n" +
      "endcmap CMapName currentdict /CMap defineresource pop end end";
    const descriptor = context.register(
      context.obj({ Type: "FontDescriptor", FontName: "HiddenText", Flags: 5, FontBBox: [0, -200, 1000, 900], ItalicAngle: 0, Ascent: 900, Descent: -200, CapHeight: 900, StemV: 80 })
    );
    const descendant = context.register(
      context.obj({ Type: "Font", Subtype: "CIDFontType2", BaseFont: "HiddenText", CIDSystemInfo: { Registry: PDFString.of("Adobe"), Ordering: PDFString.of("Identity"), Supplement: 0 }, FontDescriptor: descriptor, DW: 1000 })
    );
    const ref = context.register(
      context.obj({ Type: "Font", Subtype: "Type0", BaseFont: "HiddenText", Encoding: "Identity-H", DescendantFonts: [descendant], ToUnicode: context.register(context.flateStream(cmap)) })
    );
    return (this.invisible = { name: "FH", ref });
  }
}

export async function embedPicture(doc: PDFDocument, src: string): Promise<PDFImage> {
  const blob = await (await fetch(src)).blob();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  try {
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return await doc.embedJpg(bytes);
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return await doc.embedPng(bytes);
  } catch {
    // Unusual variants go through the browser's decoder below.
  }
  const img = new Image();
  img.src = src;
  await img.decode();
  const scale = Math.min(1, 3000 / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  // Vector pictures (SVG) can report tiny sizes.
  const boost = /svg/.test(blob.type) ? Math.max(1, 1600 / Math.max(img.naturalWidth, 1)) : 1;
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale * boost));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale * boost));
  canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
  const png = await canvasBlob(canvas, "image/png");
  canvas.width = canvas.height = 0;
  if (!png) throw new Error("A picture could not be read.");
  return doc.embedPng(await png.arrayBuffer());
}

/** Collects one page's drawing commands and the resources they use. */
export class PageCanvas {
  private out: string[] = [];
  private resources = { Font: new Map<string, PDFObject>(), XObject: new Map<string, PDFObject>(), ExtGState: new Map<string, PDFObject>(), Shading: new Map<string, PDFObject>() };
  links: { x: number; y: number; width: number; height: number; href: string }[] = [];

  constructor(private readonly writer: Writer, private readonly height: number) {}

  save = () => this.out.push("q");
  restore = () => this.out.push("Q");
  /** Colors darken what is below them, like a marker pen. */
  multiply() {
    const state = this.writer.multiplyState();
    this.resources.ExtGState.set(state.name, state.ref);
    this.out.push(`/${state.name} gs`);
  }
  transform = (m: number[]) => this.out.push(`${m.map((v) => String(Math.round(v * 1e6) / 1e6)).join(" ")} cm`);

  clip(x: number, top: number, width: number, height: number) {
    this.out.push(`${num(x)} ${num(this.height - top - height)} ${num(width)} ${num(height)} re W n`);
  }

  /** Draws items at scale `s` (layout pixels to points), with their (0, `from`) placed at (`x`, `top`) from the page's top-left. */
  async draw(items: DrawItem[], s: number, x: number, top: number, from: number, window?: [number, number]) {
    const { height } = this;
    const X = (v: number) => x + v * s;
    const Y = (v: number) => height - (top + (v - from) * s);
    for (const item of items) {
      if (window) {
        const [start, end] = window;
        // Boxes and borders continue on every page they touch; everything else is drawn once.
        const middle = (item.top + item.bottom) / 2;
        const outside = (item.kind === "rect" || item.kind === "line") && item.bottom > item.top ? item.bottom <= start + 0.5 || item.top >= end - 0.5 : middle < start || middle >= end;
        if (outside) continue;
      }
      const cut = (a: number, b: number): [number, number] => (window ? [Math.max(a, window[0]), Math.min(b, window[1])] : [a, b]);
      switch (item.kind) {
        case "rect": {
          const [y0, y1] = cut(item.y, item.y + item.height);
          if (y1 <= y0) break;
          this.fillState(item.color);
          const r = Math.min(item.radius, item.width / 2, item.height / 2) * s;
          if (r > 0.2) this.out.push(roundedRect(X(item.x), Y(y1), item.width * s, (y1 - y0) * s, r) + " f");
          else this.out.push(`${num(X(item.x))} ${num(Y(y1))} ${num(item.width * s)} ${num((y1 - y0) * s)} re f`);
          this.endState(item.color);
          break;
        }
        case "line": {
          let { y1, y2 } = item;
          if (y1 !== y2) [y1, y2] = cut(y1, y2);
          else if (window && (y1 < window[0] - 8 || y1 > window[1] + 8)) {
            // Border of a row that was cut in two: close it at the page break.
            y1 = y2 = y1 < window[0] ? window[0] : window[1];
          }
          this.strokeLine(X(item.x1), Y(y1), X(item.x2), Y(y2), Math.max(0.24, item.width * s), item.color, item.style);
          break;
        }
        case "text":
          await this.text(item, s, X, Y(item.baseline));
          break;
        case "picture-text":
          await this.pictureText(item, s, X(item.x), Y(item.baseline));
          break;
        case "image": {
          const entry = await this.writer.image(item.src);
          if (!entry) break;
          this.resources.XObject.set(entry.name, entry.image.ref);
          this.save();
          if (item.opacity < 1) this.useAlpha(item.opacity, item.opacity);
          this.out.push(`${num(item.width * s)} 0 0 ${num(item.height * s)} ${num(X(item.x))} ${num(Y(item.y + item.height))} cm /${entry.name} Do`);
          this.restore();
          break;
        }
        case "vector":
          await this.vector(item.shape, X(item.x), Y(item.y), (item.width * s) / item.shape.width, (item.height * s) / item.shape.height);
          break;
        case "link":
          this.links.push({ x: X(item.x), y: Y(item.y + item.height), width: item.width * s, height: item.height * s, href: item.href });
          break;
        case "group": {
          this.save();
          if (item.rotate || item.flipX || item.flipY) {
            const cx = X(item.cx);
            const cy = Y(item.cy);
            const angle = (-item.rotate * Math.PI) / 180;
            const [c, sn] = [Math.cos(angle), Math.sin(angle)];
            const fx = item.flipX ? -1 : 1;
            const fy = item.flipY ? -1 : 1;
            const m = [c * fx, sn * fx, -sn * fy, c * fy];
            this.out.push(`${m.map(num).join(" ")} ${num(cx - m[0] * cx - m[2] * cy)} ${num(cy - m[1] * cx - m[3] * cy)} cm`);
          }
          if (item.clip) this.out.push(`${num(X(item.clip[0]))} ${num(Y(item.clip[1] + item.clip[3]))} ${num(item.clip[2] * s)} ${num(item.clip[3] * s)} re W n`);
          await this.draw(item.items, s, x, top, from);
          this.restore();
          break;
        }
      }
    }
  }

  private useAlpha(fill: number, stroke: number) {
    const state = this.writer.alpha(fill, stroke);
    this.resources.ExtGState.set(state.name, state.ref);
    this.out.push(`/${state.name} gs`);
  }

  private fillState(color: Rgba) {
    if (color[3] < 1) {
      this.save();
      this.useAlpha(color[3], color[3]);
    }
    this.out.push(`${rgb(color)} rg`);
  }
  private endState(color: Rgba) {
    if (color[3] < 1) this.restore();
  }

  strokeLine(x1: number, y1: number, x2: number, y2: number, width: number, color: Rgba, style = "solid") {
    this.save();
    if (color[3] < 1) this.useAlpha(color[3], color[3]);
    this.out.push(`${rgb(color)} RG`);
    const draw = (dx: number, dy: number, w: number) => this.out.push(`${num(w)} w ${num(x1 + dx)} ${num(y1 + dy)} m ${num(x2 + dx)} ${num(y2 + dy)} l S`);
    if (style === "double") {
      const horizontal = y1 === y2;
      const off = width / 3;
      draw(horizontal ? 0 : off, horizontal ? off : 0, width / 3);
      draw(horizontal ? 0 : -off, horizontal ? -off : 0, width / 3);
    } else {
      if (style === "dashed") this.out.push(`[${num(width * 3)} ${num(width * 2)}] 0 d`);
      if (style === "dotted") this.out.push(width > 1 ? `[0 ${num(width * 2)}] 0 d 1 J` : `[${num(width)} ${num(width * 1.5)}] 0 d`);
      draw(0, 0, width);
    }
    this.restore();
  }

  private async text(item: DrawItem & { kind: "text" }, s: number, X: (v: number) => number, y: number) {
    const { font, name } = await this.writer.font(item.face);
    this.resources.Font.set(name, font.ref);
    const size = item.size * s;
    const unit = 1000 / item.face.font.unitsPerEm;
    const perPixel = 1000 / item.size;
    const start = item.pieces[0].x;
    // Everything below is in thousandths of the font size, the unit TJ uses.
    let pen = 0;
    const parts: string[] = [];
    let hex = "";
    const flush = () => {
      if (hex) parts.push(`<${hex}>`);
      hex = "";
    };
    const moveTo = (target: number) => {
      if (Math.abs(target - pen) < 0.6) return;
      flush();
      parts.push(num(pen - target));
      pen = target;
    };
    const rises: { index: number; rise: number }[] = [];
    const letter = item.spacing * perPixel;
    const space = item.pieces.length > 1 ? shape(item.face, " ").glyphs[0] : null;
    const drawRun = (run: GlyphRun, origin: number) => {
      let at = origin;
      run.glyphs.forEach((glyph, i) => {
        const p = run.positions[i];
        moveTo(at + p.xOffset * unit);
        if (p.yOffset) {
          flush();
          rises.push({ index: parts.length, rise: (p.yOffset * unit * size) / 1000 });
        }
        hex += this.writer.encode(font, glyph);
        pen += glyph.advanceWidth * unit + letter;
        if (p.yOffset) flush();
        at += p.xAdvance * unit + letter;
      });
      return at;
    };
    item.pieces.forEach((piece: TextPiece, i) => {
      const at = (piece.x - start) * perPixel;
      const end = drawRun(piece.run, at);
      const next = item.pieces[i + 1];
      if (next && space && (next.x - start) * perPixel > end + 60) {
        // A real space character, so copying and searching the PDF keeps the words apart.
        moveTo(end);
        hex += this.writer.encode(font, space);
        pen += space.advanceWidth * unit + letter;
      }
    });
    flush();

    if (item.color[3] < 1) {
      this.save();
      this.useAlpha(item.color[3], item.color[3]);
    }
    const slant = item.slant ? num(0.21) : "0";
    this.out.push(`BT /${name} ${num(size)} Tf ${item.paint ?? `${rgb(item.color)} rg`} ${letter ? `${num(item.spacing * s)} Tc ` : ""}1 0 ${slant} 1 ${num(X(start))} ${num(y)} Tm`);
    if (rises.length === 0) this.out.push(`[${parts.join("")}] TJ`);
    else {
      let from = 0;
      for (const { index, rise } of rises) {
        if (index > from) this.out.push(`[${parts.slice(from, index).join("")}] TJ`);
        this.out.push(`${num(rise)} Ts [${parts[index]}] TJ 0 Ts`);
        from = index + 1;
      }
      if (from < parts.length) this.out.push(`[${parts.slice(from).join("")}] TJ`);
    }
    this.out.push(letter ? "0 Tc ET" : "ET");
    if (item.color[3] < 1) this.restore();
  }

  /** Scripts without an embedded font (Chinese, Thai, emoji...): a sharp picture plus invisible text. */
  private async pictureText(item: DrawItem & { kind: "picture-text" }, s: number, x: number, y: number) {
    const zoom = Math.max(1, (300 / 72) * s);
    const canvas = document.createElement("canvas");
    const above = item.size * 1.15;
    const total = item.size * 1.6;
    const pad = item.size * 0.1;
    canvas.width = Math.max(1, Math.ceil((item.width + pad * 2) * zoom));
    canvas.height = Math.max(1, Math.ceil(total * zoom));
    const ctx = canvas.getContext("2d")!;
    ctx.scale(zoom, zoom);
    ctx.font = item.font;
    ctx.direction = item.rtl ? "rtl" : "ltr";
    ctx.textAlign = "left";
    ctx.fillStyle = `rgba(${item.color.slice(0, 3).map((v) => Math.round(v * 255)).join(",")},${item.color[3]})`;
    ctx.fillText(item.text, pad, above);
    const src = canvas.toDataURL("image/png");
    canvas.width = canvas.height = 0;
    const entry = await this.writer.image(src);
    if (!entry) return;
    this.resources.XObject.set(entry.name, entry.image.ref);
    this.out.push(`q ${num((item.width + pad * 2) * s)} 0 0 ${num(total * s)} ${num(x - pad * s)} ${num(y - (total - above) * s)} cm /${entry.name} Do Q`);
    const hidden = this.writer.hiddenFont();
    this.resources.Font.set(hidden.name, hidden.ref);
    const units = item.text.length;
    const code = Array.from({ length: units }, (_, i) => item.text.charCodeAt(i).toString(16).padStart(4, "0")).join("");
    const size = item.size * s;
    this.out.push(`BT /${hidden.name} ${num(size)} Tf 3 Tr ${num((item.width / item.size / units) * 100)} Tz 1 0 0 1 ${num(x)} ${num(y)} Tm <${code}> Tj 0 Tr 100 Tz ET`);
  }

  private async vector(shapeData: VectorShape, x: number, top: number, sx: number, sy: number) {
    const point = (px: number, py: number) => `${num(x + px * sx)} ${num(top - py * sy)}`;
    for (const path of shapeData.paths) {
      const d = pathOperators(path.segments, point);
      if (!d) continue;
      this.save();
      if (path.fill) {
        if ("color" in path.fill) {
          this.fillState(path.fill.color);
          this.out.push(`${d} f*`);
          this.endState(path.fill.color);
        } else {
          this.save();
          this.out.push(`${d} W* n`);
          await this.fillClip(path.fill, x, top, shapeData.width * sx, shapeData.height * sy);
          this.restore();
        }
      }
      if (path.stroke) {
        const { color, width, dash, cap } = path.stroke;
        const w = Math.max(0.2, width * Math.min(Math.abs(sx), Math.abs(sy)));
        if (color[3] < 1) this.useAlpha(color[3], color[3]);
        this.out.push(`${rgb(color)} RG ${num(w)} w ${cap ?? 0} J 1 j${dash ? ` [${dash.map((v) => num(v * w)).join(" ")}] 0 d` : ""} ${d} S`);
      }
      this.restore();
    }
  }

  /** Paints a gradient or picture over the current clip. */
  private async fillClip(paint: Exclude<Paint, { color: Rgba }>, x: number, top: number, width: number, height: number) {
    if ("image" in paint) {
      const entry = await this.writer.image(paint.image);
      if (!entry) return;
      this.resources.XObject.set(entry.name, entry.image.ref);
      if (paint.opacity !== undefined && paint.opacity < 1) this.useAlpha(paint.opacity, paint.opacity);
      const place = (w: number, h: number, left: number, up: number) => this.out.push(`q ${num(w)} 0 0 ${num(h)} ${num(left)} ${num(up - h)} cm /${entry.name} Do Q`);
      if (paint.tile) {
        const w = entry.image.width * 0.75 * paint.tile.sx;
        const h = entry.image.height * 0.75 * paint.tile.sy;
        // Tiny textures would need thousands of copies; those are stretched instead.
        if (w > 0 && h > 0 && (width / w) * (height / h) < 4000) {
          const start = (offset: number, size: number) => (((offset % size) + size) % size) - size;
          for (let dy = start(paint.tile.y, h); dy < height; dy += h) for (let dx = start(paint.tile.x, w); dx < width; dx += w) place(w, h, x + dx, top - dy);
          return;
        }
      }
      const [l, t, r, b] = paint.area ?? [0, 0, 1, 1];
      place((r - l) * width, (b - t) * height, x + l * width, top - t * height);
      return;
    }
    const { context } = this.writer.doc;
    const stops = [...paint.gradient.stops].sort((a, b) => a.at - b.at);
    if (stops.length === 0) return;
    // The first and last colours reach to the edges.
    if (stops[0].at > 0) stops.unshift({ at: 0, color: stops[0].color });
    if (stops[stops.length - 1].at < 1) stops.push({ at: 1, color: stops[stops.length - 1].color });
    const ramp = (value: (c: Rgba) => number[]) => {
      const parts = stops.slice(1).map((stop, i) => context.obj({ FunctionType: 2, Domain: [0, 1], C0: value(stops[i].color), C1: value(stop.color), N: 1 }));
      return parts.length === 1 ? parts[0] : context.obj({ FunctionType: 3, Domain: [0, 1], Functions: parts, Bounds: stops.slice(1, -1).map((s) => s.at), Encode: parts.flatMap(() => [0, 1]) });
    };
    const cx = x + width / 2;
    const cy = top - height / 2;
    let coords: number[];
    if (paint.gradient.type === "radial") {
      const [fx, fy] = paint.gradient.center ?? [0.5, 0.5];
      const [ox, oy] = [x + fx * width, top - fy * height];
      const reach = Math.hypot(Math.max(fx, 1 - fx) * width, Math.max(fy, 1 - fy) * height);
      coords = [ox, oy, 0, ox, oy, reach];
    }
    else {
      const angle = (paint.gradient.angle * Math.PI) / 180;
      const reach = (Math.abs(width * Math.cos(angle)) + Math.abs(height * Math.sin(angle))) / 2;
      coords = [cx - Math.cos(angle) * reach, cy + Math.sin(angle) * reach, cx + Math.cos(angle) * reach, cy - Math.sin(angle) * reach];
    }
    const name = this.writer.nextShading();
    const shading = (space: string, value: (c: Rgba) => number[]) => context.register(context.obj({ ShadingType: paint.gradient.type === "radial" ? 3 : 2, ColorSpace: space, Coords: coords, Domain: [0, 1], Function: ramp(value), Extend: [true, true] }));
    this.resources.Shading.set(name, shading("DeviceRGB", (c) => c.slice(0, 3)));
    const alphas = stops.map((s) => s.color[3]);
    const [low, high] = [Math.min(...alphas), Math.max(...alphas)];
    if (high - low > 0.02) {
      // Colours that fade out: a grey copy of the gradient sets the transparency.
      const form = context.register(
        context.flateStream("/M sh", {
          Type: "XObject", Subtype: "Form", BBox: [x, top - height, x + width, top], Group: { Type: "Group", S: "Transparency", CS: "DeviceGray" }, Resources: { Shading: { M: shading("DeviceGray", (c) => [c[3]]) } },
        })
      );
      const mask = `M${name}`;
      this.resources.ExtGState.set(mask, context.register(context.obj({ Type: "ExtGState", SMask: { Type: "Mask", S: "Luminosity", G: form } })));
      this.out.push(`/${mask} gs`);
    } else if (high < 1) this.useAlpha(high, high);
    this.out.push(`/${name} sh`);
  }

  /** The drawing as a form that can be placed on a page. */
  toForm(width: number): PDFRef {
    const { context } = this.writer.doc;
    return context.register(context.flateStream(this.out.join("\n"), { Type: "XObject", Subtype: "Form", BBox: [0, 0, width, this.height], Resources: this.resourceDict() }));
  }

  finish(page: PDFPage) {
    page.node.set(PDFName.of("Resources"), this.resourceDict());
    page.node.set(PDFName.of("Contents"), this.writer.doc.context.register(this.writer.doc.context.flateStream(this.out.join("\n"))));
  }

  private resourceDict(): PDFDict {
    const { context } = this.writer.doc;
    const resources = context.obj({}) as PDFDict;
    for (const [kind, entries] of Object.entries(this.resources)) {
      if (entries.size === 0) continue;
      const dict = context.obj({}) as PDFDict;
      for (const [name, value] of entries) dict.set(PDFName.of(name), value);
      resources.set(PDFName.of(kind), dict);
    }
    return resources;
  }
}

function pathOperators(segments: PathSegment[], point: (x: number, y: number) => string): string {
  return segments
    .map((seg) => {
      if (seg[0] === "Z") return "h";
      if (seg[0] === "C") return `${point(seg[1], seg[2])} ${point(seg[3], seg[4])} ${point(seg[5], seg[6])} c`;
      return `${point(seg[1], seg[2])} ${seg[0] === "M" ? "m" : "l"}`;
    })
    .join(" ");
}

function roundedRect(x: number, y: number, w: number, h: number, r: number): string {
  const k = r * 0.5523;
  const p = (...v: number[]) => v.map(num).join(" ");
  return [
    `${p(x + r, y)} m ${p(x + w - r, y)} l ${p(x + w - r + k, y, x + w, y + r - k, x + w, y + r)} c`,
    `${p(x + w, y + h - r)} l ${p(x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h)} c`,
    `${p(x + r, y + h)} l ${p(x + r - k, y + h, x, y + h - r + k, x, y + h - r)} c`,
    `${p(x, y + r)} l ${p(x, y + r - k, x + r - k, y, x + r, y)} c h`,
  ].join(" ");
}

// ---------------------------------------------------------------------------
// Page breaking
// ---------------------------------------------------------------------------

/** Merges overlapping "don't cut here" ranges, but only while the block stays shorter than a page. */
function mergeRanges(ranges: [number, number][], limit: number): [number, number][] {
  const sorted = ranges.filter(([a, b]) => b > a && b - a < limit).sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: [number, number][] = [];
  for (const r of sorted) {
    const last = merged[merged.length - 1];
    if (last && r[0] < last[1] - 1 && Math.max(last[1], r[1]) - last[0] < limit) last[1] = Math.max(last[1], r[1]);
    else merged.push([...r]);
  }
  return merged;
}

/** Largest position up to `limit` that doesn't cut through a protected range; `limit` when there is none. */
function safeCut(ranges: [number, number][], start: number, limit: number): number {
  let cut = limit;
  for (let i = ranges.length - 1; i >= 0; i--) {
    const [a, b] = ranges[i];
    if (a >= cut) continue;
    if (b > cut + 0.5) cut = a;
  }
  return cut > start + 1 ? cut : limit;
}

interface PagePlan {
  section: FlowSection;
  /** First page of its section. */
  first: boolean;
  number: number;
  label: string;
  slices: { list: DisplayList; from: number; to: number; x: number; top: number; scale: number; head: DisplayList["heads"][number] | null }[];
  notes: string[];
  separators: { x: number; top: number; bottom: number }[];
}

const measure = (element: HTMLElement | undefined) => (element ? element.getBoundingClientRect().height / PX : 0);

export async function writePdf(host: LayoutHost, parts: (FlowSection | FixedPage)[], options: { title?: string; onPage?: (n: number) => void } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(await loadFontkit());
  if (options.title) doc.setTitle(options.title);
  doc.setProducer("iKnowAPDF");
  doc.setCreator("iKnowAPDF");
  const writer = new Writer(doc);
  noteOwner.clear();
  const plans: (PagePlan | FixedPage)[] = [];

  let current: PagePlan | null = null;
  let cursor = 0; // points used below the top margin of the current page
  let pageNumber = 0;

  for (const part of parts) {
    if (part.kind === "fixed") {
      plans.push(part);
      pageNumber++;
      current = null;
      continue;
    }
    const list = readElement(host, part.body);
    const scale = part.scale ?? 1;
    const s = scale / PX;
    const { page } = part;
    const format = part.formatPageNumber ?? String;
    const columns = part.columns && part.columns.count > 1 ? part.columns : { count: 1, gap: 0, line: false };
    const textWidth = page.width - page.margin.left - page.margin.right;
    const columnWidth = (textWidth - columns.gap * (columns.count - 1)) / columns.count;

    const furniture = (kind: "header" | "footer", first: boolean, n: number) => {
      const set = part[kind];
      if (!set) return undefined;
      if (part.titlePage && first) return set.first;
      return n % 2 === 0 && set.even ? set.even : set.default;
    };
    const frame = (first: boolean, n: number) => {
      const header = measure(furniture("header", first, n));
      const footer = measure(furniture("footer", first, n));
      return {
        top: Math.max(page.margin.top, header > 0 ? (page.headerAt ?? 36) + header : 0),
        bottom: Math.max(page.margin.bottom, footer > 0 ? (page.footerAt ?? 36) + footer : 0),
      };
    };

    const samePaper = current !== null && Math.abs(current.section.page.width - page.width) < 1 && Math.abs(current.section.page.height - page.height) < 1;
    let firstPage = true;
    const startPage = (): PagePlan => {
      pageNumber = firstPage && part.pageNumberStart !== undefined ? part.pageNumberStart : pageNumber + 1;
      const plan: PagePlan = { section: part, first: firstPage, number: pageNumber, label: format(pageNumber), slices: [], notes: [], separators: [] };
      plans.push(plan);
      cursor = 0;
      firstPage = false;
      return plan;
    };
    let plan: PagePlan;
    if (part.continuous && samePaper && current) {
      plan = current;
      firstPage = false;
    } else plan = startPage();

    const area = () => {
      const f = plan.section === part ? frame(plan.first, plan.number) : { top: plan.section.page.margin.top, bottom: plan.section.page.margin.bottom };
      return { top: f.top, height: page.height - f.top - f.bottom };
    };
    const noteHeight = (ids: string[]) => {
      const total = ids.reduce((sum, id) => sum + measure(part.notes?.get(id)), 0);
      return total > 0 ? total + 10 : 0;
    };
    const lastInk = list.items.reduce((max, item) => Math.max(max, item.bottom), 0);
    const following = parts[parts.indexOf(part) + 1];
    // Blank lines at the end only matter when more text continues below them.
    const end = Math.max(lastInk, list.breaks[list.breaks.length - 1] ?? 0, following?.kind === "flow" && following.continuous ? list.height : 0, 1);
    const pageLimit = (page.height - page.margin.top - page.margin.bottom) / s;
    const ranges = mergeRanges(list.keep, pageLimit * 0.98);
    let from = 0;
    let column = 0;
    let columnTop = cursor;
    let deepest = cursor;

    /** Where the block starting at `start` must end to fit in `room` points. */
    const nextCut = (start: number, room: number, notesSoFar: string[]) => {
      const head = list.heads.find((h) => start > h.headBottom + 1 && start < h.bottom - 1 && h.headBottom - h.headTop < pageLimit / 3) ?? null;
      const reserved = head ? (head.headBottom - head.headTop) * s : 0;
      const pageBreak = list.breaks.find((b) => b > start + 1) ?? Infinity;
      const columnBreak = columns.count > 1 ? (list.columnBreaks.find((b) => b > start + 1) ?? Infinity) : Infinity;
      const forced = Math.min(pageBreak, columnBreak);
      let to = 0;
      let ids: string[] = [];
      for (let attempt = 0; attempt < 6; attempt++) {
        const limit = start + (room - reserved - noteHeight([...notesSoFar, ...ids])) / s;
        to = end <= limit ? end : safeCut(ranges, start, limit);
        if (forced <= Math.min(limit, end) + 1) to = Math.min(to, forced);
        const found = list.notes.filter((n) => n.at >= start - 1 && n.at < to - 1 && !notesSoFar.includes(n.id)).map((n) => n.id);
        if (found.length === ids.length) break;
        ids = found;
      }
      return { to, head, ids, forced: Math.abs(to - forced) < 1, newPage: Math.abs(to - pageBreak) < 1 };
    };

    // Balance the last page of a multi-column section when more text follows on the same page.
    const balance = columns.count > 1 && list.columnBreaks.length === 0 && following?.kind === "flow" && following.continuous;

    for (let guard = 0; from < end - 0.5 && guard < 20000; guard++) {
      const { top, height } = area();
      let room = height - columnTop;
      if (balance && column === 0) {
        // Smallest column height that still holds everything left.
        const fits = (h: number) => {
          let at = from;
          for (let c = 0; c < columns.count && at < end - 0.5; c++) {
            const step = nextCut(at, h, plan.notes);
            if (step.to > at + h / s + 1) return false;
            at = step.to;
          }
          return at >= end - 0.5;
        };
        if (fits(room)) {
          let [lo, hi] = [0, room];
          for (let i = 0; i < 12; i++) {
            const mid = (lo + hi) / 2;
            if (fits(mid)) hi = mid;
            else lo = mid;
          }
          room = hi + 0.5;
          balancedRoom = room;
        } else balancedRoom = null;
      } else if (balance && balancedRoom !== null) room = balancedRoom;

      const cut = nextCut(from, room, plan.notes);
      const tooTall = cut.to - from > (room + 1) / s;
      const nothingFits = (cut.to <= from + 1 || tooTall || room < 12) && (columnTop > 0.5 || plan.slices.some((sl) => sl.list === list));
      if (!nothingFits) {
        const { left } = page.margin;
        const x = left + column * (columnWidth + columns.gap);
        plan.slices.push({ list, from, to: cut.to, x, top: top + columnTop, scale: s, head: cut.head });
        plan.notes.push(...cut.ids);
        if (cut.ids.length && part.notes) for (const id of cut.ids) if (!noteOwner.has(id)) noteOwner.set(id, part);
        const used = (cut.to - from) * s + (cut.head ? (cut.head.headBottom - cut.head.headTop) * s : 0);
        deepest = Math.max(deepest, columnTop + used);
        if (columns.line && column > 0) plan.separators.push({ x: x - columns.gap / 2, top: top + columnTop, bottom: top + columnTop + used });
        from = cut.to;
        if (from >= end - 0.5) {
          cursor = columns.count > 1 ? deepest : columnTop + used;
          break;
        }
        // Blank space at the top of a page after an automatic break is dropped, like Word does.
        if (!cut.forced) {
          const nextInk = list.items.reduce((min, item) => (item.bottom > from + 1 ? Math.min(min, Math.max(from, item.top)) : min), Infinity);
          const limitBreak = list.breaks.find((b) => b > from + 1) ?? Infinity;
          if (Number.isFinite(nextInk)) from = Math.max(from, Math.min(nextInk, limitBreak));
        }
      }
      const pageForced = !nothingFits && cut.newPage;
      if (!pageForced && column + 1 < columns.count) {
        column++;
      } else {
        column = 0;
        plan = startPage();
        columnTop = 0;
        deepest = 0;
      }
    }
    current = plan;
  }

  // --- drawing ---
  const total = plans.length;
  const pdfPages: PDFPage[] = [];
  const links: { page: PDFPage; x: number; y: number; width: number; height: number; href: string }[] = [];
  const anchors = new Map<string, { page: number; y: number }>();
  const headings: { text: string; level: number; page: number; y: number }[] = [];
  const furnitureLists = new Map<HTMLElement, DisplayList>();

  for (const [index, plan] of plans.entries()) {
    options.onPage?.(index + 1);
    if ("kind" in plan) {
      const page = doc.addPage([plan.width, plan.height]);
      pdfPages.push(page);
      const canvas = new PageCanvas(writer, plan.height);
      const list = readElement(host, plan.root);
      await canvas.draw(list.items, 1 / PX, 0, 0, 0);
      canvas.finish(page);
      const at = (y: number) => plan.height - y / PX;
      for (const a of list.anchors) if (!anchors.has(a.name)) anchors.set(a.name, { page: index, y: at(a.at) });
      for (const h of list.headings) if (h.text) headings.push({ text: h.text, level: h.level, page: index, y: at(h.at) });
      canvas.links.forEach((l) => links.push({ page, ...l }));
      continue;
    }
    const { section } = plan;
    const { page: size } = section;
    const page = doc.addPage([size.width, size.height]);
    pdfPages.push(page);
    const canvas = new PageCanvas(writer, size.height);

    const extra = async (element: HTMLElement | undefined, x: number, top: number) => {
      if (!element) return;
      const fields = [...element.querySelectorAll<HTMLElement>("[data-field]")];
      for (const field of fields) field.textContent = field.dataset.field === "NUMPAGES" ? String(total) : plan.label;
      let list = fields.length === 0 ? furnitureLists.get(element) : undefined;
      if (!list) {
        list = readElement(host, element);
        furnitureLists.set(element, list);
      }
      await drawPageObjects(list, "behind");
      await canvas.draw(list.items, 1 / PX, x, top, 0);
      await drawPageObjects(list, "front");
    };
    const drawPageObjects = async (list: DisplayList, layer: string, from = -Infinity, to = Infinity) => {
      for (const { element, at } of list.pageObjects) if (at >= from - 1 && at < to && element.dataset.pageObject === layer) await drawPageObject(element);
    };
    const drawPageObject = async (object: HTMLElement) => {
      // Laid out where it is, drawn where the page wants it.
      const { pageObject, x, y } = object.dataset;
      delete object.dataset.pageObject;
      const holder = host.document.createElement("div");
      object.replaceWith(holder);
      const stage = host.document.createElement("div");
      stage.style.position = "relative";
      stage.append(object);
      host.root.append(stage);
      const list = readElement(host, stage);
      await canvas.draw(list.items, 1 / PX, Number(x), Number(y), 0);
      holder.replaceWith(object);
      stage.remove();
      object.dataset.pageObject = pageObject ?? "";
    };

    const even = plan.number % 2 === 0;
    const pick = (set?: PageFurniture) => (set ? (section.titlePage && plan.first ? set.first : even && set.even ? set.even : set.default) : undefined);
    const header = pick(section.header);
    const footer = pick(section.footer);
    await extra(header, size.margin.left, size.headerAt ?? 36);
    if (footer) await extra(footer, size.margin.left, size.height - (size.footerAt ?? 36) - measure(footer));

    for (const slice of plan.slices) {
      const { list, from, to, x, scale, head } = slice;
      let { top } = slice;
      if (head) {
        await canvas.draw(head.items, scale, x, top, head.headTop);
        top += (head.headBottom - head.headTop) * scale;
      }
      await drawPageObjects(list, "behind", from, to);
      await canvas.draw(list.items, scale, x, top, from, [from, to]);
      await drawPageObjects(list, "front", from, to);
      const at = (y: number) => size.height - (top + (y - from) * scale);
      for (const a of list.anchors) if (a.at >= from - 1 && a.at < to && !anchors.has(a.name)) anchors.set(a.name, { page: index, y: at(a.at) });
      for (const h of list.headings) if (h.at >= from - 1 && h.at < to && h.text) headings.push({ text: h.text, level: h.level, page: index, y: at(h.at) });
    }
    for (const line of plan.separators) canvas.strokeLine(line.x, size.height - line.top, line.x, size.height - line.bottom, 0.5, [0, 0, 0, 1]);

    if (plan.notes.length > 0) {
      const blocks = plan.notes.map((id) => noteOwner.get(id)?.notes?.get(id)).filter((n): n is HTMLElement => n !== undefined);
      const height = blocks.reduce((sum, b) => sum + measure(b), 0);
      let y = size.height - Math.max(size.margin.bottom, footer ? (size.footerAt ?? 36) + measure(footer) : 0) - height;
      canvas.strokeLine(size.margin.left, size.height - (y - 4), size.margin.left + 144, size.height - (y - 4), 0.5, [0, 0, 0, 1]);
      for (const block of blocks) {
        await extra(block, size.margin.left, y);
        y += measure(block);
      }
    }
    canvas.finish(page);
    canvas.links.forEach((l) => links.push({ page, ...l }));
  }
  if (pdfPages.length === 0) doc.addPage([595.28, 841.89]);

  addLinks(doc, pdfPages, links, anchors);
  addBookmarks(doc, pdfPages, headings);
  return doc.save({ useObjectStreams: true });
}

/** Which section each footnote belongs to; rebuilt for every document. */
const noteOwner = new Map<string, FlowSection>();
let balancedRoom: number | null = null;

function addLinks(
  doc: PDFDocument,
  pages: PDFPage[],
  links: { page: PDFPage; x: number; y: number; width: number; height: number; href: string }[],
  anchors: Map<string, { page: number; y: number }>
) {
  for (const { page, x, y, width, height, href } of links) {
    if (width < 0.5 || height < 0.5) continue;
    const base = { Type: "Annot", Subtype: "Link", Rect: [x, y, x + width, y + height], Border: [0, 0, 0] };
    let annotation: PDFDict | null = null;
    if (href.startsWith("#")) {
      const target = anchors.get(href.slice(1));
      if (target) annotation = doc.context.obj({ ...base, Dest: [pages[target.page].ref, "XYZ", null, target.y + 4, null] }) as PDFDict;
    } else if (/^(https?|mailto|tel|ftp):/i.test(href)) {
      annotation = doc.context.obj({ ...base, A: { Type: "Action", S: "URI", URI: PDFString.of(encodeURI(decodeSafely(href)).replace(/[()\\]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)) } }) as PDFDict;
    }
    if (annotation) page.node.addAnnot(doc.context.register(annotation));
  }
}

function decodeSafely(url: string): string {
  try {
    return decodeURI(url);
  } catch {
    return url;
  }
}

function addBookmarks(doc: PDFDocument, pages: PDFPage[], headings: { text: string; level: number; page: number; y: number }[]) {
  if (headings.length < 2) return;
  interface Node {
    heading: (typeof headings)[number] | null;
    children: Node[];
  }
  const root: Node = { heading: null, children: [] };
  const path: Node[] = [root];
  for (const heading of headings) {
    while (path.length > 1 && path[path.length - 1].heading!.level >= heading.level) path.pop();
    const node: Node = { heading, children: [] };
    path[path.length - 1].children.push(node);
    path.push(node);
  }
  const { context } = doc;
  const write = (nodes: Node[], parent: PDFRef): [PDFRef, PDFRef] => {
    const refs = nodes.map(() => context.nextRef());
    nodes.forEach(({ heading, children }, i) => {
      const dict = context.obj({ Parent: parent, Dest: [pages[heading!.page].ref, "XYZ", null, heading!.y + 6, null] }) as PDFDict;
      dict.set(PDFName.of("Title"), PDFHexString.fromText(heading!.text.slice(0, 200)));
      if (i > 0) dict.set(PDFName.of("Prev"), refs[i - 1]);
      if (i < refs.length - 1) dict.set(PDFName.of("Next"), refs[i + 1]);
      if (children.length > 0) {
        const [first, last] = write(children, refs[i]);
        dict.set(PDFName.of("First"), first);
        dict.set(PDFName.of("Last"), last);
        dict.set(PDFName.of("Count"), PDFNumber.of(children.length));
      }
      context.assign(refs[i], dict);
    });
    return [refs[0], refs[refs.length - 1]];
  };
  const ref = context.nextRef();
  const [first, last] = write(root.children, ref);
  context.assign(ref, context.obj({ Type: "Outlines", First: first, Last: last, Count: headings.length }));
  doc.catalog.set(PDFName.of("Outlines"), ref);
}
