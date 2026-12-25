import type { ImagePaint, Paint, PathSegment, Rgba, VectorPath, VectorShape } from "./display-list";
import { attr, emu, kid, kids, readColor } from "./ooxml";
import type { ColorScheme, OfficePackage, Theme } from "./ooxml";
import { canvasBlob } from "@/lib/background";

/** DrawingML: fills, outlines and shape outlines used by Word, Excel and PowerPoint. */

export interface DrawingContext {
  pkg: OfficePackage;
  /** Part the XML comes from, for picture references. */
  part: string;
  scheme: ColorScheme;
  theme: Theme;
  /** Fill inherited from the group (a:grpFill). */
  groupFill?: Paint | null;
  /** Values of sheet cells, for charts saved without a copy of their numbers. */
  cells?: (reference: string) => { list: (string | null)[]; format: string; numeric: boolean } | null;
}

export async function pictureUrl(ctx: DrawingContext, blip: Element | undefined, placeholder?: Rgba | null): Promise<string | null> {
  if (!blip) return null;
  // Office stores an SVG next to its PNG preview; the PNG is the safe choice.
  const id = attr(blip, "embed") ?? attr(blip, "link");
  const rel = id ? (await ctx.pkg.rels(ctx.part)).get(id) : undefined;
  if (!rel || rel.external) return null;
  const url = await ctx.pkg.image(rel.target);
  return url ? recolored(ctx, rel.target, url, blip, placeholder) : null;
}

/** Picture colour settings: two-tone, grey, brightness, a transparent colour. */
async function recolored(ctx: DrawingContext, part: string, url: string, blip: Element, placeholder?: Rgba | null): Promise<string> {
  const two = kid(blip, "duotone");
  const tones = two ? kids(two).map((c) => readColor({ children: [c] } as unknown as Element, ctx.scheme, placeholder) ?? [0, 0, 0, 1]) : [];
  const light = kid(blip, "lum");
  const [bright, contrast] = [Number(attr(light, "bright") ?? 0) / 100000, Number(attr(light, "contrast") ?? 0) / 100000];
  const swap = kid(blip, "clrChange");
  const from = readColor(kid(swap, "clrFrom"), ctx.scheme);
  const to = readColor(kid(swap, "clrTo"), ctx.scheme);
  const grey = Boolean(kid(blip, "grayscl"));
  if (tones.length < 2 && !bright && !contrast && !grey && !(from && to)) return url;
  const key = `${part}|${JSON.stringify([tones, bright, contrast, grey, from, to])}`;
  const edited = await ctx.pkg.keep(key, async () => {
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch {
      return null;
    }
    const scale = Math.min(1, 3000 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const c2d = canvas.getContext("2d")!;
    c2d.drawImage(img, 0, 0, canvas.width, canvas.height);
    const pixels = c2d.getImageData(0, 0, canvas.width, canvas.height);
    const d = pixels.data;
    let clear = false;
    for (let i = 0; i < d.length; i += 4) {
      if (from && to && Math.abs(d[i] - from[0] * 255) < 4 && Math.abs(d[i + 1] - from[1] * 255) < 4 && Math.abs(d[i + 2] - from[2] * 255) < 4) {
        for (let k = 0; k < 4; k++) d[i + k] = to[k] * 255;
      }
      const y = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255;
      for (let k = 0; k < 3; k++) {
        if (tones.length > 1) d[i + k] = (tones[0][k] + (tones[1][k] - tones[0][k]) * y) * 255;
        else if (grey) d[i + k] = y * 255;
        if (bright || contrast) d[i + k] = ((d[i + k] / 255 - 0.5) * (contrast >= 0 ? 1 / Math.max(0.02, 1 - contrast) : 1 + contrast) + 0.5 + bright) * 255;
      }
      if (d[i + 3] < 255) clear = true;
    }
    c2d.putImageData(pixels, 0, 0);
    const blob = await canvasBlob(canvas, clear ? "image/png" : "image/jpeg", 0.92);
    canvas.width = canvas.height = 0;
    return blob && URL.createObjectURL(blob);
  });
  return edited ?? url;
}

const isFill = (e: Element) => /^(noFill|solidFill|gradFill|blipFill|pattFill|grpFill)$/.test(e.localName);

/** Reads the fill inside `holder`. undefined = not specified, null = explicitly none. */
export async function readFill(holder: Element | undefined, ctx: DrawingContext, placeholder?: Rgba | null): Promise<Paint | null | undefined> {
  const node = holder && (isFill(holder) ? holder : [...holder.children].find(isFill));
  if (!node) return undefined;
  switch (node.localName) {
    case "solidFill": {
      const color = readColor(node, ctx.scheme, placeholder);
      return color ? { color } : null;
    }
    case "pattFill": {
      // Patterns become the even colour they give from a distance.
      const back = readColor(kid(node, "bgClr"), ctx.scheme, placeholder) ?? [1, 1, 1, 1];
      const front = readColor(kid(node, "fgClr"), ctx.scheme, placeholder) ?? [0, 0, 0, 1];
      const name = attr(node, "prst") ?? "";
      const share = /^pct(\d+)/.test(name) ? Number(name.slice(3)) / 100 : /^dk|^wd|smCheck|lgCheck|trellis/.test(name) ? 0.5 : 0.25;
      return { color: back.map((v, i) => v + (front[i] - v) * share) as Rgba };
    }
    case "gradFill": {
      const stops = kids(kid(node, "gsLst"), "gs").flatMap((gs) => {
        const color = readColor(gs, ctx.scheme, placeholder);
        return color ? [{ at: Number(attr(gs, "pos")) / 100000, color }] : [];
      });
      if (stops.length === 0) return null;
      if (stops.length === 1) return { color: stops[0].color };
      const path = kid(node, "path");
      // Rings start at fillToRect, which can lie outside the shape.
      const focus = kid(path, "fillToRect");
      const at = (a: string, b: string) => (Number(attr(focus, a) ?? 0) + 100000 - Number(attr(focus, b) ?? 0)) / 200000;
      const center: [number, number] | undefined = focus ? [at("l", "r"), at("t", "b")] : undefined;
      return { gradient: { center, type: path ? "radial" : "linear", angle: Number(attr(kid(node, "lin"), "ang") ?? 5400000) / 60000, stops } };
    }
    case "blipFill": {
      const url = await pictureUrl(ctx, kid(node, "blip"), placeholder);
      return url ? picturePaint(node, url) : null;
    }
    case "grpFill":
      return ctx.groupFill;
    default:
      return null;
  }
}

/** Crop, stretch, repeat and transparency settings of a picture fill. */
export function picturePaint(blipFill: Element, url: string): ImagePaint {
  const side = (e: Element | undefined, name: string) => Number(attr(e, name) ?? 0) / 100000;
  const amount = attr(kid(blipFill, "blip", "alphaModFix"), "amt");
  const paint: ImagePaint = { image: url, opacity: amount === null ? undefined : Number(amount) / 100000 };
  const tile = kid(blipFill, "tile");
  if (tile) {
    paint.tile = { sx: Number(attr(tile, "sx") ?? 100000) / 100000, sy: Number(attr(tile, "sy") ?? 100000) / 100000, x: emu(attr(tile, "tx")), y: emu(attr(tile, "ty")) };
    return paint;
  }
  const crop = kid(blipFill, "srcRect");
  const fit = kid(blipFill, "stretch", "fillRect");
  const span = (from: string, to: string): [number, number] => {
    const start = side(fit, from);
    const size = 1 - side(fit, to) - start;
    const full = size / Math.max(0.01, 1 - side(crop, from) - side(crop, to));
    return [start - side(crop, from) * full, start - side(crop, from) * full + full];
  };
  const [l, r] = span("l", "r");
  const [t, b] = span("t", "b");
  if (l || t || r !== 1 || b !== 1) paint.area = [l, t, r, b];
  return paint;
}

export type Stroke = NonNullable<VectorPath["stroke"]> & { head?: string; tail?: string };

const DASHES: Record<string, number[]> = { dash: [4, 3], sysDash: [3, 1], dot: [1, 3], sysDot: [1, 1], dashDot: [4, 3, 1, 3], sysDashDot: [3, 1, 1, 1], lgDash: [8, 3], lgDashDot: [8, 3, 1, 3], lgDashDotDot: [8, 3, 1, 3, 1, 3], sysDashDotDot: [3, 1, 1, 1, 1, 1] };

/** Outline in points. undefined = not specified, null = none. `base` supplies what the element leaves out. */
export async function readStroke(ln: Element | undefined, ctx: DrawingContext, base?: Stroke | null, placeholder?: Rgba | null): Promise<Stroke | null | undefined> {
  if (!ln) return base;
  const fill = await readFill(ln, ctx, placeholder);
  if (fill === null) return null;
  const color = fill && "color" in fill ? fill.color : fill && "gradient" in fill ? [...fill.gradient.stops].sort((a, b) => Math.abs(a.at - 0.5) - Math.abs(b.at - 0.5))[0].color : base?.color;
  if (!color) return undefined;
  const width = attr(ln, "w");
  const dash = attr(kid(ln, "prstDash"), "val");
  const cap = attr(ln, "cap");
  const end = (name: string) => {
    const type = attr(kid(ln, name), "type");
    return type && type !== "none" ? type : undefined;
  };
  return {
    color, width: width !== null ? emu(width) : (base?.width ?? 0.75), dash: dash ? DASHES[dash] : base?.dash,
    cap: cap === "rnd" ? 1 : cap === "sq" ? 2 : 0, head: end("headEnd") ?? base?.head, tail: end("tailEnd") ?? base?.tail,
  };
}

// ---------------------------------------------------------------------------
// Shape outlines
// ---------------------------------------------------------------------------

type Point = [number, number];
interface Outline {
  segments: PathSegment[];
  /** false = outline only (brackets, lines). */
  fill?: boolean;
  stroke?: boolean;
  /** Lightens (>0) or darkens (<0) the shape's fill, for 3-D looking presets. */
  tone?: number;
}

const poly = (points: Point[], close = true): PathSegment[] => [...points.map(([x, y], i): PathSegment => [i === 0 ? "M" : "L", x, y]), ...(close ? ([["Z"]] as PathSegment[]) : [])];

/** Elliptical arc as curves. Angles in degrees, clockwise on the page. */
function arc(cx: number, cy: number, rx: number, ry: number, start: number, sweep: number, move: "M" | "L" | null = "M"): PathSegment[] {
  const out: PathSegment[] = [];
  const steps = Math.max(1, Math.ceil(Math.abs(sweep) / 90));
  const step = ((sweep / steps) * Math.PI) / 180;
  const k = (4 / 3) * Math.tan(step / 4);
  let a = (start * Math.PI) / 180;
  if (move) out.push([move, cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  for (let i = 0; i < steps; i++) {
    const b = a + step;
    out.push(["C", cx + rx * (Math.cos(a) - k * Math.sin(a)), cy + ry * (Math.sin(a) + k * Math.cos(a)), cx + rx * (Math.cos(b) + k * Math.sin(b)), cy + ry * (Math.sin(b) - k * Math.cos(b)), cx + rx * Math.cos(b), cy + ry * Math.sin(b)]);
    a = b;
  }
  return out;
}

const ellipse = (x: number, y: number, w: number, h: number): PathSegment[] => [...arc(x + w / 2, y + h / 2, w / 2, h / 2, 0, 360), ["Z"]];

/** Rectangle with a radius (positive) or a cut corner (negative) per corner: tl, tr, br, bl. */
function corners(w: number, h: number, [tl, tr, br, bl]: number[]): PathSegment[] {
  const s: PathSegment[] = [["M", Math.abs(tl), 0], ["L", w - Math.abs(tr), 0]];
  if (tr > 0) s.push(...arc(w - tr, tr, tr, tr, -90, 90, null));
  else if (tr < 0) s.push(["L", w, -tr]);
  s.push(["L", w, h - Math.abs(br)]);
  if (br > 0) s.push(...arc(w - br, h - br, br, br, 0, 90, null));
  else if (br < 0) s.push(["L", w + br, h]);
  s.push(["L", Math.abs(bl), h]);
  if (bl > 0) s.push(...arc(bl, h - bl, bl, bl, 90, 90, null));
  else if (bl < 0) s.push(["L", 0, h + bl]);
  s.push(["L", 0, Math.abs(tl)]);
  if (tl > 0) s.push(...arc(tl, tl, tl, tl, 180, 90, null));
  s.push(["Z"]);
  return s;
}

function star(w: number, h: number, points: number, inner: number, turn = -90): PathSegment[] {
  return poly(Array.from({ length: points * 2 }, (_, i): Point => {
    const a = ((turn + (i * 180) / points) * Math.PI) / 180;
    const r = i % 2 ? inner : 1;
    return [w / 2 + (w / 2) * r * Math.cos(a), h / 2 + (h / 2) * r * Math.sin(a)];
  }));
}

function callout(w: number, h: number, body: PathSegment[], tip: Point): Outline[] {
  const [tx, ty] = tip;
  if (tx >= 0 && tx <= w && ty >= 0 && ty <= h) return [{ segments: body }];
  // The pointer starts from the side nearest the tip.
  const vertical = Math.abs(ty - h / 2) / h >= Math.abs(tx - w / 2) / w;
  const base: Point[] = vertical
    ? [[w * (tx < w / 2 ? 0.17 : 0.58), ty < 0 ? 1 : h - 1], [w * (tx < w / 2 ? 0.42 : 0.83), ty < 0 ? 1 : h - 1]]
    : [[tx < 0 ? 1 : w - 1, h * (ty < h / 2 ? 0.17 : 0.58)], [tx < 0 ? 1 : w - 1, h * (ty < h / 2 ? 0.42 : 0.83)]];
  return [{ segments: body }, { segments: poly([base[0], tip, base[1]], false) }];
}

/** Outlines of a preset shape at w x h points. `adj` holds the shape's own handles (thousandths of a percent). */
function presetOutlines(name: string, w: number, h: number, adj: (index: number, fallback: number) => number): Outline[] {
  const m = Math.min(w, h);
  const one = (segments: PathSegment[], extra: Partial<Outline> = {}): Outline[] => [{ segments, ...extra }];
  const line = (segments: PathSegment[]): Outline[] => [{ segments, fill: false }];
  const a = (i: number, d: number) => adj(i, d) / 100000;
  switch (name) {
    case "line": case "straightConnector1": return line([["M", 0, 0], ["L", w, h]]);
    case "lineInv": return line([["M", 0, h], ["L", w, 0]]);
    case "bentConnector2": return line([["M", 0, 0], ["L", w, 0], ["L", w, h]]);
    case "bentConnector3": { const x = w * a(1, 50000); return line([["M", 0, 0], ["L", x, 0], ["L", x, h], ["L", w, h]]); }
    case "bentConnector4": { const x = w * a(1, 50000); const y = h * a(2, 50000); return line([["M", 0, 0], ["L", x, 0], ["L", x, y], ["L", w, y], ["L", w, h]]); }
    case "bentConnector5": { const x = w * a(1, 50000); const y = h * a(2, 50000); const z = w * a(3, 50000); return line([["M", 0, 0], ["L", x, 0], ["L", x, y], ["L", z, y], ["L", z, h], ["L", w, h]]); }
    case "curvedConnector2": return line([["M", 0, 0], ["C", w / 2, 0, w, h / 2, w, h]]);
    case "curvedConnector3": case "curvedConnector4": case "curvedConnector5": { const x = w * a(1, 50000); return line([["M", 0, 0], ["C", x / 2, 0, x, h / 4, x, h / 2], ["C", x, (h * 3) / 4, (x + w) / 2, h, w, h]]); }
    case "ellipse": case "flowChartConnector": return one(ellipse(0, 0, w, h));
    case "roundRect": { const r = m * Math.min(0.5, a(0, 16667)); return one(corners(w, h, [r, r, r, r])); }
    case "flowChartAlternateProcess": { const r = m / 6; return one(corners(w, h, [r, r, r, r])); }
    case "flowChartTerminator": { const r = m / 2; return one(corners(w, h, [r, r, r, r])); }
    case "round1Rect": return one(corners(w, h, [0, m * a(0, 16667), 0, 0]));
    case "round2SameRect": { const [t, b] = [m * a(1, 16667), m * a(2, 0)]; return one(corners(w, h, [t, t, b, b])); }
    case "round2DiagRect": { const [p, q] = [m * a(1, 16667), m * a(2, 0)]; return one(corners(w, h, [p, q, p, q])); }
    case "snip1Rect": case "flowChartPunchedCard": return one(corners(w, h, name === "snip1Rect" ? [0, -m * a(0, 16667), 0, 0] : [-m / 5, 0, 0, 0]));
    case "snip2SameRect": { const [t, b] = [-m * a(1, 16667), -m * a(2, 0)]; return one(corners(w, h, [t, t, b, b])); }
    case "snip2DiagRect": { const [p, q] = [-m * a(1, 0), -m * a(2, 16667)]; return one(corners(w, h, [p, q, p, q])); }
    case "snipRoundRect": return one(corners(w, h, [m * a(1, 16667), -m * a(2, 16667), 0, 0]));
    case "plaque": { const r = m * a(0, 16667); return one([["M", r, 0], ["L", w - r, 0], ...arc(w, 0, r, r, 180, -90, null), ["L", w, h - r], ...arc(w, h, r, r, 270, -90, null), ["L", r, h], ...arc(0, h, r, r, 0, -90, null), ["L", 0, r], ...arc(0, 0, r, r, 90, -90, null), ["Z"]]); }
    case "triangle": case "flowChartExtract": return one(poly([[w * (name === "triangle" ? a(0, 50000) : 0.5), 0], [w, h], [0, h]]));
    case "flowChartMerge": return one(poly([[0, 0], [w, 0], [w / 2, h]]));
    case "rtTriangle": return one(poly([[0, 0], [w, h], [0, h]]));
    case "diamond": case "flowChartDecision": case "flowChartSort": return one(poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]));
    case "parallelogram": { const x = m * a(0, 25000); return one(poly([[x, 0], [w, 0], [w - x, h], [0, h]])); }
    case "flowChartInputOutput": return one(poly([[w / 5, 0], [w, 0], [(w * 4) / 5, h], [0, h]]));
    case "trapezoid": { const x = m * a(0, 25000); return one(poly([[x, 0], [w - x, 0], [w, h], [0, h]])); }
    case "flowChartManualOperation": return one(poly([[0, 0], [w, 0], [(w * 4) / 5, h], [w / 5, h]]));
    case "flowChartManualInput": return one(poly([[0, h / 5], [w, 0], [w, h], [0, h]]));
    case "pentagon": return one(star(w, h, 5, 1).length ? poly([[w / 2, 0], [w, h * 0.382], [w * 0.809, h], [w * 0.191, h], [0, h * 0.382]]) : []);
    case "hexagon": case "flowChartPreparation": { const x = name === "hexagon" ? m * a(0, 25000) : w / 5; return one(poly([[x, 0], [w - x, 0], [w, h / 2], [w - x, h], [x, h], [0, h / 2]])); }
    case "heptagon": return one(poly([[w / 2, 0], [w * 0.901, h * 0.198], [w, h * 0.643], [w * 0.723, h], [w * 0.277, h], [0, h * 0.643], [w * 0.099, h * 0.198]]));
    case "octagon": { const c = -m * a(0, 29289); return one(corners(w, h, [c, c, c, c])); }
    case "decagon": case "dodecagon": { const n = name === "decagon" ? 10 : 12; return one(poly(Array.from({ length: n }, (_, i): Point => { const t = ((i + 0.5) / n) * Math.PI * 2; return [w / 2 + (w / 2) * Math.cos(t), h / 2 + (h / 2) * Math.sin(t)]; }))); }
    case "plus": case "mathPlus": { const d = name === "plus" ? m * a(0, 25000) : 0; const [x, y] = name === "plus" ? [d, d] : [w * 0.38, h * 0.38]; return one(poly([[x, 0], [w - x, 0], [w - x, y], [w, y], [w, h - y], [w - x, h - y], [w - x, h], [x, h], [x, h - y], [0, h - y], [0, y], [x, y]])); }
    case "mathMinus": return one(poly([[w * 0.13, h * 0.38], [w * 0.87, h * 0.38], [w * 0.87, h * 0.62], [w * 0.13, h * 0.62]]));
    case "mathEqual": return [0.2, 0.56].map((y) => ({ segments: poly([[w * 0.13, h * y], [w * 0.87, h * y], [w * 0.87, h * (y + 0.24)], [w * 0.13, h * (y + 0.24)]]) }));
    case "star4": return one(star(w, h, 4, a(0, 12500) * 2));
    case "star5": return one(star(w, h, 5, a(0, 19098) * 2));
    case "star6": return one(star(w, h, 6, a(0, 28868) * 2));
    case "star7": return one(star(w, h, 7, a(0, 34601) * 2));
    case "star8": case "star10": case "star12": case "star16": case "star24": case "star32": return one(star(w, h, Number(name.slice(4)), a(0, 37500) * 2));
    case "irregularSeal1": case "irregularSeal2": return one(star(w, h, 11, 0.62, -80));
    case "rightArrow": case "notchedRightArrow": case "stripedRightArrow": case "leftArrow": case "upArrow": case "downArrow": {
      const upright = name === "upArrow" || name === "downArrow";
      const [L, T] = upright ? [h, w] : [w, h];
      const half = (T * Math.min(1, a(1, 50000))) / 2;
      const headLength = Math.min(L, m * a(2, 50000));
      const notch = name === "notchedRightArrow" ? (headLength * half) / (T / 2) : 0;
      let points: Point[] = [[0, T / 2 - half], [L - headLength, T / 2 - half], [L - headLength, 0], [L, T / 2], [L - headLength, T], [L - headLength, T / 2 + half], [0, T / 2 + half], ...(notch ? ([[notch, T / 2]] as Point[]) : [])];
      if (name === "leftArrow" || name === "upArrow") points = points.map(([x, y]) => [L - x, y]);
      return one(poly(upright ? points.map(([x, y]) => [y, x]) : points));
    }
    case "leftRightArrow": case "upDownArrow": {
      const upright = name === "upDownArrow";
      const [L, T] = upright ? [h, w] : [w, h];
      const half = (T * a(1, 50000)) / 2;
      const d = Math.min(L / 2, m * a(2, 50000));
      const points: Point[] = [[0, T / 2], [d, 0], [d, T / 2 - half], [L - d, T / 2 - half], [L - d, 0], [L, T / 2], [L - d, T], [L - d, T / 2 + half], [d, T / 2 + half], [d, T]];
      return one(poly(upright ? points.map(([x, y]) => [y, x]) : points));
    }
    case "bentArrow": { const t = m * 0.25; return one(poly([[0, h], [0, t * 0.5], [w - t, t * 0.5], [w - t, 0], [w, t], [w - t, t * 2], [w - t, t * 1.5], [t, t * 1.5], [t, h]])); }
    case "homePlate": case "flowChartOffpageConnector": {
      if (name !== "homePlate") return one(poly([[0, 0], [w, 0], [w, h * 0.8], [w / 2, h], [0, h * 0.8]]));
      const x = w - Math.min(w, m * a(0, 50000));
      return one(poly([[0, 0], [x, 0], [w, h / 2], [x, h], [0, h]]));
    }
    case "chevron": { const d = Math.min(w, m * a(0, 50000)); return one(poly([[0, 0], [w - d, 0], [w, h / 2], [w - d, h], [0, h], [d, h / 2]])); }
    case "wedgeRectCallout": case "borderCallout1": case "wedgeRoundRectCallout": case "wedgeEllipseCallout": case "cloudCallout": {
      const tip: Point = [w / 2 + w * a(1, -20833), h / 2 + h * a(2, 62500)];
      const r = m * 0.16667;
      const body = name === "wedgeRoundRectCallout" ? corners(w, h, [r, r, r, r]) : name === "wedgeEllipseCallout" || name === "cloudCallout" ? ellipse(0, 0, w, h) : poly([[0, 0], [w, 0], [w, h], [0, h]]);
      return name === "borderCallout1" ? one(body) : callout(w, h, body, tip);
    }
    case "cloud": {
      const bumps: [number, number, number, number][] = [[0.22, 0.36, 0.2, 0.26], [0.45, 0.24, 0.2, 0.24], [0.7, 0.28, 0.2, 0.26], [0.84, 0.5, 0.16, 0.24], [0.7, 0.72, 0.2, 0.26], [0.45, 0.78, 0.2, 0.22], [0.2, 0.66, 0.18, 0.24]];
      return [...bumps.map(([x, y, rx, ry]) => ({ segments: ellipse(w * (x - rx), h * (y - ry), w * rx * 2, h * ry * 2) })), { segments: ellipse(w * 0.14, h * 0.2, w * 0.72, h * 0.6), stroke: false }];
    }
    case "heart": return one([["M", w / 2, h / 4], ["C", w * 0.7, -h / 3.4, w * 1.48, h / 4, w / 2, h], ["C", -w * 0.48, h / 4, w * 0.3, -h / 3.4, w / 2, h / 4], ["Z"]]);
    case "donut": case "flowChartSummingJunction": case "flowChartOr": {
      if (name !== "donut") {
        const k = name === "flowChartOr" ? 0.5 : 0.1464;
        return [{ segments: ellipse(0, 0, w, h) }, { segments: name === "flowChartOr" ? [["M", w / 2, 0], ["L", w / 2, h], ["M", 0, h / 2], ["L", w, h / 2]] : [["M", w * k, h * k], ["L", w * (1 - k), h * (1 - k)], ["M", w * (1 - k), h * k], ["L", w * k, h * (1 - k)]], fill: false }];
      }
      const d = m * a(0, 25000);
      return one([...ellipse(0, 0, w, h), ...ellipse(d, d, w - 2 * d, h - 2 * d)]);
    }
    case "noSmoking": { const d = m * a(0, 18750); return [{ segments: [...ellipse(0, 0, w, h), ...ellipse(d, d, w - 2 * d, h - 2 * d)] }, { segments: poly([[w * 0.2, h * 0.3], [w * 0.3, h * 0.2], [w * 0.8, h * 0.7], [w * 0.7, h * 0.8]]), stroke: false }]; }
    case "frame": { const d = m * a(0, 12500); return one([...poly([[0, 0], [w, 0], [w, h], [0, h]]), ...poly([[d, d], [d, h - d], [w - d, h - d], [w - d, d]])]); }
    case "halfFrame": { const [t, l] = [m * a(1, 33333), m * a(2, 33333)]; return one(poly([[0, 0], [w, 0], [w - (t * w) / h, t], [l, t], [l, h - (l * h) / w], [0, h]])); }
    case "corner": { const [t, l] = [m * a(1, 50000), m * a(2, 50000)]; return one(poly([[0, 0], [l, 0], [l, h - t], [w, h - t], [w, h], [0, h]])); }
    case "diagStripe": { const y = h * a(0, 50000); const x = w * a(0, 50000); return one(poly([[0, y], [x, 0], [w, 0], [0, h]])); }
    case "teardrop": return one([["M", 0, h / 2], ...arc(w / 2, h / 2, w / 2, h / 2, 180, 90, null), ["L", w, 0], ["L", w, h / 2], ...arc(w / 2, h / 2, w / 2, h / 2, 0, 180, null), ["Z"]]);
    case "pie": case "arc": case "chord": case "blockArc": case "pieWedge": {
      if (name === "pieWedge") return one([["M", w, h], ["L", 0, h], ...arc(w, h, w, h, 180, 90, null), ["Z"]]);
      const defaults: Record<string, [number, number]> = { pie: [0, 16200000], arc: [16200000, 0], chord: [2700000, 16200000], blockArc: [10800000, 0] };
      const start = adj(1, defaults[name][0]) / 60000;
      const sweep = (((adj(2, defaults[name][1]) / 60000 - start) % 360) + 360) % 360 || 360;
      const outer = arc(w / 2, h / 2, w / 2, h / 2, start, sweep);
      if (name === "arc") return line(outer);
      if (name === "chord") return one([...outer, ["Z"]]);
      if (name === "pie") return one([...outer, ["L", w / 2, h / 2], ["Z"]]);
      const d = m * a(3, 25000);
      return one([...outer, ...arc(w / 2, h / 2, w / 2 - d, h / 2 - d, start + sweep, -sweep, "L"), ["Z"]]);
    }
    case "can": case "flowChartMagneticDisk": {
      const r = name === "can" ? (m * a(0, 25000)) / 2 : h / 6;
      return [{ segments: [["M", 0, r], ...arc(w / 2, r, w / 2, r, 180, 180, null), ["L", w, h - r], ...arc(w / 2, h - r, w / 2, r, 0, 180, null), ["Z"]] }, { segments: ellipse(0, 0, w, r * 2), tone: 0.25 }];
    }
    case "cube": { const d = m * a(0, 25000); return [{ segments: poly([[0, d], [w - d, d], [w - d, h], [0, h]]) }, { segments: poly([[0, d], [d, 0], [w, 0], [w - d, d]]), tone: 0.2 }, { segments: poly([[w - d, d], [w, 0], [w, h - d], [w - d, h]]), tone: -0.2 }]; }
    case "bevel": { const d = m * a(0, 12500); return [{ segments: poly([[d, d], [w - d, d], [w - d, h - d], [d, h - d]]) }, { segments: poly([[0, 0], [w, 0], [w - d, d], [d, d]]), tone: 0.2 }, { segments: poly([[0, 0], [d, d], [d, h - d], [0, h]]), tone: 0.4 }, { segments: poly([[w, 0], [w, h], [w - d, h - d], [w - d, d]]), tone: -0.4 }, { segments: poly([[0, h], [d, h - d], [w - d, h - d], [w, h]]), tone: -0.2 }]; }
    case "foldedCorner": { const d = m * a(0, 16667); return [{ segments: poly([[0, 0], [w, 0], [w, h - d], [w - d, h], [0, h]]) }, { segments: poly([[w - d, h], [w - d * 0.8, h - d * 0.8], [w, h - d]]), tone: -0.2 }]; }
    case "leftBracket": case "rightBracket": {
      const r = Math.min(h / 2, m * a(0, 8333));
      const s: PathSegment[] = [["M", w, 0], ["C", w * 0.45, 0, 0, r * 0.45, 0, r], ["L", 0, h - r], ["C", 0, h - r * 0.45, w * 0.45, h, w, h]];
      return line(name === "leftBracket" ? s : mirror(s, w));
    }
    case "leftBrace": case "rightBrace": {
      const r = Math.min(h / 4, m * a(1, 8333));
      const y = h * a(2, 50000);
      const x = w / 2;
      const s: PathSegment[] = [["M", w, 0], ["C", w * 0.72, 0, x, r * 0.45, x, r], ["L", x, y - r], ["C", x, y - r * 0.45, w * 0.28, y, 0, y], ["C", w * 0.28, y, x, y + r * 0.45, x, y + r], ["L", x, h - r], ["C", x, h - r * 0.45, w * 0.72, h, w, h]];
      return line(name === "leftBrace" ? s : mirror(s, w));
    }
    case "bracketPair": case "bracePair": {
      const r = m * a(0, name === "bracketPair" ? 16667 : 8333);
      const s: PathSegment[] = [["M", r, 0], ["C", r * 0.45, 0, 0, r * 0.45, 0, r], ["L", 0, h - r], ["C", 0, h - r * 0.45, r * 0.45, h, r, h]];
      return line([...s, ...mirror(s, w)]);
    }
    case "flowChartPredefinedProcess": return [{ segments: poly([[0, 0], [w, 0], [w, h], [0, h]]) }, { segments: [["M", w / 8, 0], ["L", w / 8, h], ["M", (w * 7) / 8, 0], ["L", (w * 7) / 8, h]], fill: false }];
    case "flowChartInternalStorage": return [{ segments: poly([[0, 0], [w, 0], [w, h], [0, h]]) }, { segments: [["M", w / 8, 0], ["L", w / 8, h], ["M", 0, h / 8], ["L", w, h / 8]], fill: false }];
    case "flowChartDocument": return one([["M", 0, 0], ["L", w, 0], ["L", w, h * 0.8], ["C", w * 0.5, h * 0.8, w * 0.5, h * 1.1, 0, h * 0.93], ["Z"]]);
    case "wave": return one([["M", 0, h * 0.125], ["C", w / 3, -h * 0.29, (w * 2) / 3, h * 0.54, w, h * 0.125], ["L", w, h * 0.875], ["C", (w * 2) / 3, h * 1.29, w / 3, h * 0.46, 0, h * 0.875], ["Z"]]);
    case "flowChartDelay": return one([["M", 0, 0], ["L", w / 2, 0], ...arc(w / 2, h / 2, w / 2, h / 2, -90, 180, null), ["L", 0, h], ["Z"]]);
    case "flowChartOnlineStorage": return one([["M", w / 6, 0], ["L", w, 0], ["C", w * 0.86, h * 0.25, w * 0.86, h * 0.75, w, h], ["L", w / 6, h], ["C", -w * 0.055, h * 0.75, -w * 0.055, h * 0.25, w / 6, 0], ["Z"]]);
    case "flowChartDisplay": return one([["M", 0, h / 2], ["L", w / 6, 0], ["L", (w * 5) / 6, 0], ["C", w * 1.055, h * 0.25, w * 1.055, h * 0.75, (w * 5) / 6, h], ["L", w / 6, h], ["Z"]]);
    case "flowChartCollate": return one(poly([[0, 0], [w, 0], [0, h], [w, h]]));
    case "lightningBolt": return one(poly([[w * 0.39, 0], [w * 0.6, h * 0.28], [w * 0.51, h * 0.32], [w * 0.77, h * 0.56], [w * 0.68, h * 0.6], [w, h], [w * 0.46, h * 0.68], [w * 0.57, h * 0.63], [w * 0.23, h * 0.45], [w * 0.35, h * 0.39], [0, h * 0.18]]));
    case "sun": {
      const inner = Math.min(0.46875, Math.max(0.125, a(0, 25000)));
      const g = 0.5 - inner;
      const [p, q] = [(0.5 - g * 0.9239) * 0.75, (0.5 - g * 0.3827) * 0.75];
      const [p2, q2, q3] = [p + 0.03662, q + 0.03662, q + 0.125];
      const ray = (...points: Point[]) => poly(points.map(([x, y]): Point => [x * w, y * h]));
      const [far, near] = [0.8535, 0.1464];
      return one([
        ...ray([1, 0.5], [1 - p, 1 - q3], [1 - p, q3]), ...ray([far, near], [1 - p2, q2], [1 - q2, p2]), ...ray([0.5, 0], [1 - q3, p], [q3, p]), ...ray([near, near], [q2, p2], [p2, q2]), ...ray([0, 0.5], [p, q3], [p, 1 - q3]),
        ...ray([near, far], [p2, 1 - q2], [q2, 1 - p2]), ...ray([0.5, 1], [q3, 1 - p], [1 - q3, 1 - p]), ...ray([far, far], [1 - q2, 1 - p2], [1 - p2, 1 - q2]), ...ellipse(w * inner, h * inner, w * (1 - 2 * inner), h * (1 - 2 * inner)),
      ]);
    }
    case "moon": return one([["M", w, 0], ["C", -w * 0.33, 0, -w * 0.33, h, w, h], ["C", w * 0.3, h * 0.75, w * 0.3, h * 0.25, w, 0], ["Z"]]);
    case "smileyFace": return [{ segments: ellipse(0, 0, w, h) }, { segments: ellipse(w * 0.28, h * 0.3, w * 0.1, h * 0.1), tone: -0.2 }, { segments: ellipse(w * 0.62, h * 0.3, w * 0.1, h * 0.1), tone: -0.2 }, { segments: [["M", w * 0.23, h * 0.7], ["C", w * 0.4, h * 0.87, w * 0.6, h * 0.87, w * 0.77, h * 0.7]], fill: false }];
    default: return one(poly([[0, 0], [w, 0], [w, h], [0, h]]));
  }
}

const mirror = (segments: PathSegment[], w: number): PathSegment[] =>
  segments.map((s) => (s[0] === "Z" ? s : (s.map((v, i) => (typeof v === "number" && i % 2 === 1 ? w - v : v)) as PathSegment)));

/** Freeform shapes: paths with coordinates that can be small formulas. */
function customOutlines(geometry: Element, w: number, h: number): Outline[] {
  const vars = new Map<string, number>(Object.entries({ w, h, l: 0, t: 0, r: w, b: h, hc: w / 2, vc: h / 2, ss: Math.min(w, h), ls: Math.max(w, h), cd2: 10800000, cd4: 5400000, cd8: 2700000, "3cd4": 16200000 }));
  for (const n of [2, 3, 4, 5, 6, 8, 10, 12, 16, 32]) {
    vars.set(`wd${n}`, w / n).set(`hd${n}`, h / n).set(`ssd${n}`, Math.min(w, h) / n);
  }
  const value = (token: string | null | undefined) => (token == null ? 0 : (vars.get(token) ?? (Number(token) || 0)));
  const rad = (v: number) => (v / 60000) * (Math.PI / 180);
  // Formulas are written for the shape's real size in EMU.
  for (const key of vars.keys()) if (!/cd/.test(key)) vars.set(key, vars.get(key)! * 12700);
  for (const guide of [...kids(kid(geometry, "avLst"), "gd"), ...kids(kid(geometry, "gdLst"), "gd")]) {
    const [op, ...args] = (attr(guide, "fmla") ?? "").trim().split(/\s+/);
    const [x, y, z] = args.map(value);
    const result: Record<string, () => number> = {
      val: () => x, "*/": () => (x * y) / (z || 1), "+-": () => x + y - z, "+/": () => (x + y) / (z || 1), "?:": () => (x > 0 ? y : z), abs: () => Math.abs(x), min: () => Math.min(x, y), max: () => Math.max(x, y),
      pin: () => (y < x ? x : y > z ? z : y), sqrt: () => Math.sqrt(x), mod: () => Math.hypot(x, y, z), sin: () => x * Math.sin(rad(y)), cos: () => x * Math.cos(rad(y)), tan: () => x * Math.tan(rad(y)),
      at2: () => (Math.atan2(y, x) * 180 * 60000) / Math.PI, cat2: () => x * Math.cos(Math.atan2(z, y)), sat2: () => x * Math.sin(Math.atan2(z, y)),
    };
    vars.set(attr(guide, "name") ?? "", result[op]?.() ?? 0);
  }
  return kids(kid(geometry, "pathLst"), "path").map((path) => {
    const pw = Number(attr(path, "w")) || w * 12700;
    const ph = Number(attr(path, "h")) || h * 12700;
    const point = (pt: Element | undefined): Point => [(value(attr(pt, "x")) / pw) * w, (value(attr(pt, "y")) / ph) * h];
    const segments: PathSegment[] = [];
    let at: Point = [0, 0];
    for (const cmd of path.children) {
      const pts = kids(cmd, "pt").map(point);
      if (cmd.localName === "moveTo") segments.push(["M", ...(at = pts[0])]);
      else if (cmd.localName === "lnTo") segments.push(["L", ...(at = pts[0])]);
      else if (cmd.localName === "cubicBezTo" && pts.length === 3) {
        segments.push(["C", ...pts[0], ...pts[1], ...pts[2]]);
        at = pts[2];
      } else if (cmd.localName === "quadBezTo" && pts.length === 2) {
        const [q, e] = pts;
        segments.push(["C", at[0] + (2 / 3) * (q[0] - at[0]), at[1] + (2 / 3) * (q[1] - at[1]), e[0] + (2 / 3) * (q[0] - e[0]), e[1] + (2 / 3) * (q[1] - e[1]), ...e]);
        at = e;
      } else if (cmd.localName === "arcTo") {
        const rx = (value(attr(cmd, "wR")) / pw) * w;
        const ry = (value(attr(cmd, "hR")) / ph) * h;
        const start = value(attr(cmd, "stAng")) / 60000;
        const sweep = value(attr(cmd, "swAng")) / 60000;
        const s = (start * Math.PI) / 180;
        const curve = arc(at[0] - rx * Math.cos(s), at[1] - ry * Math.sin(s), rx, ry, start, sweep, null);
        segments.push(...curve);
        const last = curve[curve.length - 1];
        if (last?.[0] === "C") at = [last[5], last[6]];
      } else if (cmd.localName === "close") segments.push(["Z"]);
    }
    return { segments, fill: attr(path, "fill") !== "none", stroke: !/^(0|false)$/.test(attr(path, "stroke") ?? "1") };
  });
}

/** Arrow head at `tip`, pointing away from `from`. */
function arrowHead(tip: Point, from: Point, stroke: Stroke, type: string): VectorPath {
  const angle = Math.atan2(tip[1] - from[1], tip[0] - from[0]);
  const size = Math.max(4, stroke.width * 3);
  const at = (d: number, side: number): Point => [tip[0] - d * Math.cos(angle) - side * Math.sin(angle), tip[1] - d * Math.sin(angle) + side * Math.cos(angle)];
  if (type === "oval") return { segments: ellipse(tip[0] - size / 2, tip[1] - size / 2, size, size), fill: { color: stroke.color } };
  if (type === "arrow") return { segments: poly([at(size, size / 2), tip, at(size, -size / 2)], false), stroke: { color: stroke.color, width: stroke.width } };
  if (type === "diamond") return { segments: poly([at(-size / 2, 0), at(0, size / 2), at(size / 2, 0), at(0, -size / 2)]), fill: { color: stroke.color } };
  return { segments: poly([tip, at(size, size / 2), at(type === "stealth" ? size * 0.7 : size, 0), at(size, -size / 2)]), fill: { color: stroke.color } };
}

/** Builds the artwork of a shape from its spPr geometry. Sizes in points. */
export function shapeArtwork(spPr: Element | undefined, w: number, h: number, fill: Paint | null | undefined, stroke: Stroke | null | undefined, preset?: string): VectorShape | null {
  const custom = kid(spPr, "custGeom");
  const geometry = kid(spPr, "prstGeom");
  const name = preset ?? attr(geometry, "prst") ?? "rect";
  const width = Math.max(w, 0.01);
  const height = Math.max(h, 0.01);
  const adjustments = kids(kid(geometry, "avLst"), "gd").map((gd) => ({ name: attr(gd, "name") ?? "", value: Number((attr(gd, "fmla") ?? "").replace(/^val\s+/, "")) }));
  // Handles are called "adj" when there is one, "adj1", "adj2"... otherwise.
  const adj = (index: number, fallback: number) => adjustments.find((d) => d.name === (index === 0 ? "adj" : `adj${index}`))?.value ?? (index <= 1 && adjustments.length === 1 ? adjustments[0].value : fallback);
  const outlines = custom ? customOutlines(custom, width, height) : presetOutlines(name, width, height, adj);
  const paths: VectorPath[] = [];
  for (const outline of outlines) {
    let paint = outline.fill === false ? undefined : (fill ?? undefined);
    if (paint && "color" in paint && outline.tone) {
      const t = outline.tone;
      const c = paint.color;
      paint = { color: [...([c[0], c[1], c[2]].map((v) => (t > 0 ? v + (1 - v) * t : v * (1 + t))) as [number, number, number]), c[3]] };
    }
    const line = outline.stroke === false ? undefined : (stroke ?? undefined);
    if (!paint && !line) continue;
    paths.push({ segments: outline.segments, fill: paint, stroke: line });
    if (line && (line.head || line.tail) && outline.segments.length > 1 && outline.segments[outline.segments.length - 1][0] !== "Z") {
      const ends = outline.segments.map((s) => (s[0] === "Z" ? [0, 0] : s.slice(-2)) as Point);
      const n = ends.length;
      const control = (i: number): Point => { const s = outline.segments[i]; return s[0] === "C" ? [s[3], s[4]] : ends[i - 1]; };
      const second = outline.segments[1];
      if (line.tail) paths.push(arrowHead(ends[n - 1], control(n - 1), line, line.tail));
      if (line.head) paths.push(arrowHead(ends[0], second[0] === "C" ? [second[1], second[2]] : ends[1], line, line.head));
    }
  }
  return paths.length > 0 ? { width, height, paths } : null;
}

/** Room for text inside a shape: distance from each side of its box, in points. */
export function shapeTextArea(spPr: Element | undefined, w: number, h: number): { l: number; t: number; r: number; b: number } {
  const geometry = kid(spPr, "prstGeom");
  const name = attr(geometry, "prst") ?? "rect";
  const guides = kids(kid(geometry, "avLst"), "gd");
  const adj = (key: string, fallback: number) => {
    const found = guides.find((g) => attr(g, "name") === key);
    return found ? Number((attr(found, "fmla") ?? "").replace(/^val\s+/, "")) || 0 : fallback;
  };
  const small = Math.min(w, h);
  const all = (x: number, y = x) => ({ l: x, t: y, r: x, b: y });
  const part = (l: number, t: number, r: number, b: number) => ({ l: l * w, t: t * h, r: (1 - r) * w, b: (1 - b) * h });
  const curve = 0.29289;
  switch (name) {
    case "ellipse": case "flowChartConnector": case "wedgeEllipseCallout": case "donut": case "flowChartOr": case "flowChartSummingJunction":
      return all(w * 0.14645, h * 0.14645);
    case "roundRect": case "wedgeRoundRectCallout": return all(((small * Math.min(50000, adj(name === "roundRect" ? "adj" : "adj3", 16667))) / 100000) * curve);
    case "flowChartAlternateProcess": return all((small / 6) * curve);
    case "bracketPair": case "bracePair": case "plaque": return all(((small * adj("adj", name === "bracePair" ? 8333 : 16667)) / 100000) * curve);
    case "octagon": return all((small * adj("adj", 29289)) / 200000);
    case "bevel": case "frame": return all((small * adj(name === "frame" ? "adj1" : "adj", 12500)) / 100000);
    case "diamond": case "flowChartDecision": return all(w / 4, h / 4);
    case "triangle": case "flowChartExtract": { const x = (w * adj("adj", 50000)) / 200000; return { l: x, t: h / 2, r: w / 2 - x, b: 0 }; }
    case "flowChartMerge": return part(0.25, 0, 0.75, 0.5);
    case "rtTriangle": return part(1 / 12, 7 / 12, 7 / 12, 11 / 12);
    case "parallelogram": { const q = (1 + (5 * adj("adj", 25000)) / ((100000 * w) / small)) / 12; return all(w * q, h * q); }
    case "trapezoid": { const q = adj("adj", 25000) / ((50000 * w) / small) / 3; return { l: w * q, t: h * q, r: w * q, b: 0 }; }
    case "hexagon": {
      const half = (-50000 * w) / small / 2;
      const a = adj("adj", 25000);
      const over = a + half > 0;
      const q = ((over ? 4 : 2) - ((a + (over ? half : 0)) / half) * (over ? 3 : 2)) / 24;
      return all(w * q, h * q);
    }
    case "homePlate": return { l: 0, t: 0, r: (small * adj("adj", 50000)) / 200000, b: 0 };
    case "chevron": { const x = (small * adj("adj", 50000)) / 100000; return w > 2 * x ? { l: x, t: 0, r: x, b: 0 } : all(0); }
    case "rightArrow": case "leftArrow": case "upArrow": case "downArrow": case "leftRightArrow": case "upDownArrow": case "notchedRightArrow": {
      const upright = /^(up|down)/.test(name);
      const [length, across] = upright ? [h, w] : [w, h];
      const edge = (across * (1 - adj("adj1", 50000) / 100000)) / 2;
      const head = Math.min(length, (small * adj("adj2", 50000)) / 100000);
      const tip = head - (edge * head) / (across / 2);
      if (/^(leftRight|upDown)/.test(name)) return upright ? all(edge, tip) : all(tip, edge);
      if (name === "leftArrow") return { l: tip, t: edge, r: 0, b: edge };
      if (name === "upArrow") return { l: edge, t: tip, r: edge, b: 0 };
      if (name === "downArrow") return { l: edge, t: 0, r: edge, b: tip };
      return { l: 0, t: edge, r: tip, b: edge };
    }
    case "cloud": case "cloudCallout": return part(0.138, 0.151, 0.791, 0.8026);
    case "heart": return part(1 / 6, 0.25, 5 / 6, 2 / 3);
    case "star5": return part(0.309, 0.382, 0.691, 0.764);
    case "sun": return part(0.28, 0.28, 0.72, 0.72);
    case "can": case "flowChartMagneticDisk": { const y = name === "can" ? (small * adj("adj", 25000)) / 200000 : h / 6; return { l: 0, t: 2 * y, r: 0, b: y }; }
    case "cube": { const y = (small * adj("adj", 25000)) / 100000; return { l: 0, t: y, r: y, b: 0 }; }
    case "plus": case "mathPlus": { const x = (small * adj("adj", 25000)) / 100000; return w > h ? all(0, x) : all(x, 0); }
    case "foldedCorner": return { l: 0, t: 0, r: 0, b: (small * adj("adj", 16667)) / 100000 };
    case "round1Rect": case "round2SameRect": case "round2DiagRect": case "snip1Rect": case "snip2SameRect": case "snip2DiagRect": return all((small * adj("adj1", adj("adj", 16667))) / 100000 * curve);
    case "flowChartTerminator": return part(0.0471, 0.1464, 0.9529, 0.8536);
    case "flowChartInputOutput": case "flowChartManualOperation": return part(0.2, 0, 0.8, 1);
    case "flowChartPreparation": return part(0.2, 0, 0.8, 1);
    case "flowChartPredefinedProcess": return part(0.125, 0, 0.875, 1);
    case "flowChartDocument": return part(0, 0, 1, 0.802);
    case "flowChartManualInput": return part(0, 0.2, 1, 1);
    default: return all(0);
  }
}
