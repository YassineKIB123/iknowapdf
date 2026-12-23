import type { DocumentFonts, FontFile } from "./fonts";
import type { LayoutHost } from "./layout-host";

/**
 * Reads a laid-out DOM tree into drawing commands. Positions are layout pixels relative to the
 * element passed to `readElement`; the writer scales them to points.
 */

export type Rgba = [number, number, number, number];

export interface GradientStop {
  at: number;
  color: Rgba;
}
/** Picture used as a fill. */
export interface ImagePaint {
  image: string;
  /** Where the whole picture goes, as fractions of the shape's box: left, top, right, bottom. */
  area?: [number, number, number, number];
  /** Repeat at this scale instead of stretching, starting at an offset in points. */
  tile?: { sx: number; sy: number; x: number; y: number };
  opacity?: number;
}
export type Paint = { color: Rgba } | { gradient: { type: "linear" | "radial"; angle: number; stops: GradientStop[]; /** Middle of a radial gradient, as fractions of the box. */ center?: [number, number] } } | ImagePaint;

export type PathSegment = ["M" | "L", number, number] | ["C", number, number, number, number, number, number] | ["Z"];

export interface VectorPath {
  segments: PathSegment[];
  fill?: Paint;
  stroke?: { color: Rgba; width: number; dash?: number[]; cap?: 0 | 1 | 2 };
}

/** Vector artwork attached to an element: drawn to fill the element's box. */
export interface VectorShape {
  width: number;
  height: number;
  paths: VectorPath[];
}

const vectors = new WeakMap<Element, VectorShape>();
export const attachVector = (element: Element, shape: VectorShape) => vectors.set(element, shape);

export interface Glyph {
  id: number;
  advanceWidth: number;
}
export interface GlyphRun {
  glyphs: Glyph[];
  positions: { xAdvance: number; yAdvance: number; xOffset: number; yOffset: number }[];
}

interface Extent {
  /** Vertical range that decides which page the item belongs to. */
  top: number;
  bottom: number;
}

export interface TextPiece {
  x: number;
  run: GlyphRun;
}
export type DrawItem = Extent &
  (
    | { kind: "text"; face: FontFile; size: number; color: Rgba; baseline: number; spacing: number; slant: boolean; pieces: TextPiece[]; /** Color operator to use instead of `color`. */ paint?: string }
    | { kind: "picture-text"; text: string; font: string; size: number; color: Rgba; baseline: number; x: number; width: number; rtl: boolean }
    | { kind: "rect"; x: number; y: number; width: number; height: number; color: Rgba; radius: number }
    | { kind: "line"; x1: number; y1: number; x2: number; y2: number; width: number; color: Rgba; style: string }
    | { kind: "image"; x: number; y: number; width: number; height: number; src: string; opacity: number }
    | { kind: "vector"; x: number; y: number; width: number; height: number; shape: VectorShape }
    | { kind: "link"; x: number; y: number; width: number; height: number; href: string }
    | { kind: "group"; rotate: number; flipX: boolean; flipY: boolean; cx: number; cy: number; clip?: [number, number, number, number]; items: DrawItem[] }
  );

export interface TableHead extends Extent {
  /** Items of the repeated header rows. */
  items: DrawItem[];
  headTop: number;
  headBottom: number;
}

export interface DisplayList {
  items: DrawItem[];
  width: number;
  height: number;
  /** Ranges a page break must not cut through. */
  keep: [number, number][];
  /** Positions where a new page must start. */
  breaks: number[];
  /** Positions where a new column must start. */
  columnBreaks: number[];
  heads: TableHead[];
  /** Footnote references: note id and where its line is. */
  notes: { id: string; at: number }[];
  /** Named targets for internal links, and bookmarks. */
  anchors: { name: string; at: number }[];
  headings: { text: string; level: number; at: number }[];
  /** Objects positioned relative to the page instead of the text. */
  pageObjects: { element: HTMLElement; at: number }[];
}

const RTL_LETTER = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
const MARK = /\p{M}/u;
const MIRROR: Record<string, string> = { "(": ")", ")": "(", "[": "]", "]": "[", "{": "}", "}": "{", "<": ">", ">": "<", "\u00ab": "\u00bb", "\u00bb": "\u00ab" };

export function parseColor(css: string): Rgba | null {
  const m = css.match(/^rgba?\(([^)]+)\)$/);
  if (!m) return null;
  const [r, g, b, a] = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  const alpha = a === undefined ? 1 : a;
  return alpha <= 0 ? null : [r / 255, g / 255, b / 255, alpha];
}

const layoutCache = new WeakMap<FontFile, Map<string, GlyphRun>>();

/** Shapes text with the same font file and features the browser used. */
export function shape(face: FontFile, text: string, ligatures = true, kerning = true): GlyphRun {
  let runs = layoutCache.get(face);
  if (!runs) layoutCache.set(face, (runs = new Map()));
  const key = (ligatures ? "l" : "-") + (kerning ? "k" : "-") + text;
  let run = runs.get(key);
  if (!run) {
    const result = ligatures && kerning ? face.font.layout(text) : face.font.layout(text, { ...(ligatures ? {} : { liga: false, clig: false }), ...(kerning ? {} : { kern: false }) });
    run = { glyphs: result.glyphs, positions: result.positions };
    if (runs.size > 20000) runs.clear();
    runs.set(key, run);
  }
  return run;
}

/** Lines in reading order. Tight line spacing makes neighbours overlap a little: they meet halfway. */
function separateLines(lines: Map<number, Extent>): Extent[] {
  const result: Extent[] = [];
  for (const line of [...lines.values()].sort((a, b) => a.top + a.bottom - b.top - b.bottom)) {
    const last = result[result.length - 1];
    const overlap = last ? last.bottom - line.top : 0;
    if (last && overlap > 0.45 * Math.min(last.bottom - last.top, line.bottom - line.top)) {
      // Superscripts and mixed sizes sit on the same line.
      last.top = Math.min(last.top, line.top);
      last.bottom = Math.max(last.bottom, line.bottom);
    } else if (last && overlap > 0) {
      const middle = line.top + overlap / 2;
      last.bottom = middle;
      result.push({ top: middle, bottom: line.bottom });
    } else result.push({ ...line });
  }
  return result;
}

interface TextContext {
  underline: boolean;
  strike: boolean;
  underlineColor: string | null;
  underlineStyle: string;
  link: string | null;
}

export function readElement(host: LayoutHost, root: HTMLElement): DisplayList {
  const view = host.document.defaultView!;
  const fonts: DocumentFonts = host.fonts;
  const origin = root.getBoundingClientRect();
  const list: DisplayList = {
    items: [], width: origin.width, height: origin.height, keep: [], breaks: [], columnBreaks: [], heads: [], notes: [], anchors: [], headings: [], pageObjects: [],
  };
  const behind: DrawItem[] = [];
  const ascents = new Map<string, number>();
  const range = host.document.createRange();

  const box = (r: DOMRect) => ({ x: r.left - origin.left, y: r.top - origin.top, width: r.width, height: r.height });

  /** Text of one node, grouped by line, font and direction. */
  const readText = (node: Text, cs: CSSStyleDeclaration, ctx: TextContext, out: DrawItem[], lines: Map<number, Extent>) => {
    const text = node.data;
    if (!text.trim()) return;
    const color = parseColor(cs.color);
    const size = parseFloat(cs.fontSize);
    if (!color || !size) return;
    const bold = Number(cs.fontWeight) >= 600;
    const italic = cs.fontStyle !== "normal";
    const families = cs.fontFamily.split(",").map((f) => f.replace(/["']/g, "").trim());
    const faces = families.map((f) => fonts.face(f, bold, italic)).filter((f): f is FontFile => f !== null);
    const primary = faces[0];
    if (!primary) return;
    const spacing = parseFloat(cs.letterSpacing) || 0;
    const rtlContext = cs.direction === "rtl";
    const ascentKey = `${primary.key}|${size}`;
    let ascent = ascents.get(ascentKey);
    if (ascent === undefined) ascents.set(ascentKey, (ascent = Math.round((primary.font.hhea.ascent / primary.font.unitsPerEm) * size)));
    const caps = cs.textTransform === "uppercase";
    // Browsers switch ligatures off when letters are spaced out.
    const ligatures = spacing === 0 && cs.fontVariantLigatures !== "none";
    const kerning = cs.fontKerning !== "none";

    const faceOf = (char: string): FontFile | null => faces.find((f) => f.font.hasGlyphForCodePoint(char.codePointAt(0)!)) ?? null;

    let current: (DrawItem & { kind: "text" }) | null = null;
    let decorated: { top: number; left: number; right: number; baseline: number } | null = null;
    const flushDecoration = () => {
      if (!decorated || (!ctx.underline && !ctx.strike)) return;
      const c = (ctx.underlineColor && parseColor(ctx.underlineColor)) || color;
      const width = Math.max(1.5, size * 0.055);
      const draw = (y: number, tint: Rgba) =>
        out.push({ kind: "line", x1: decorated!.left, x2: decorated!.right, y1: y, y2: y, width: ctx.underlineStyle === "double" ? width * 3 : width, color: tint, style: ctx.underlineStyle, top: decorated!.baseline, bottom: decorated!.baseline });
      if (ctx.underline) draw(decorated.baseline + size * 0.12, c);
      if (ctx.strike) draw(decorated.baseline - size * 0.27, color);
      decorated = null;
    };

    const place = (from: number, to: number) => {
      const slice = text.slice(from, to);
      range.setStart(node, from);
      range.setEnd(node, to);
      const rects = [...range.getClientRects()].filter((r) => r.width > 0 || r.height > 0);
      if (rects.length === 0) return;
      if (rects.length > 1 && to - from > 1 && rects.some((r) => Math.abs(r.top - rects[0].top) > size / 3)) {
        // A long word broken across lines: find where each line starts.
        let start = from;
        let top: number | null = null;
        for (let i = from; i < to; i++) {
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const r = range.getClientRects()[0];
          if (!r) continue;
          if (top !== null && Math.abs(r.top - top) > size / 3) {
            place(start, i);
            start = i;
          }
          top = r.top;
        }
        if (start > from) place(start, to);
        else if (to - from > 1) for (let i = from; i < to; i++) place(i, i + 1);
        return;
      }
      const left = Math.min(...rects.map((r) => r.left)) - origin.left;
      const right = Math.max(...rects.map((r) => r.right)) - origin.left;
      const top = rects[0].top - origin.top;
      const baseline = top + ascent!;
      const extent = { top, bottom: top + rects[0].height };
      const lineKey = Math.round(baseline / 4);
      const line = lines.get(lineKey);
      lines.set(lineKey, line ? { top: Math.min(line.top, extent.top), bottom: Math.max(line.bottom, extent.bottom) } : { ...extent });

      if (decorated && Math.abs(decorated.top - top) > 1) flushDecoration();
      decorated = decorated ? { ...decorated, left: Math.min(decorated.left, left), right: Math.max(decorated.right, right) } : { top, left, right, baseline };

      let shown = caps ? slice.toUpperCase() : slice;
      // Soft hyphens only show where a line was broken at one.
      if (shown.includes("\u00ad")) shown = shown.replace(/\u00ad/g, "") + (slice.endsWith("\u00ad") && /\S/.test(text[to] ?? "") ? "-" : "");
      shown = shown.replace(/[\u200b\u2060\ufeff]/g, "");
      if (!shown) return;
      const rtl = RTL_LETTER.test(shown);
      const face = faceOf([...shown].find((c) => !MARK.test(c)) ?? shown);
      if (!face) {
        current = null;
        out.push({ kind: "picture-text", text: shown, font: `${cs.fontStyle} ${cs.fontWeight} ${size}px sans-serif`, size, color, baseline, x: left, width: right - left, rtl, ...extent });
        return;
      }
      const glyphText = !rtl && rtlContext && shown.length === 1 && MIRROR[shown] ? MIRROR[shown] : shown;
      const run = shape(face, glyphText, ligatures, kerning);
      const piece = { x: left, run };
      const last = current?.pieces[current.pieces.length - 1];
      if (!rtl && current && last && current.face === face && Math.abs(current.baseline - baseline) < 0.5 && left > last.x) current.pieces.push(piece);
      else {
        current = { kind: "text", face, size, color, baseline, spacing, slant: italic && !face.italic, pieces: [piece], ...extent };
        out.push(current);
      }
      if (rtl) current = null;
    };

    const mixed = rtlContext || RTL_LETTER.test(text);
    // Words, split again wherever the script or the font changes.
    for (const match of text.matchAll(/\S+/g)) {
      const word = match[0];
      const base = match.index;
      if (mixed && word.length > 1 && !RTL_LETTER.test(word) && /[^\p{L}]/u.test(word)) {
        // Numbers and punctuation inside right-to-left text can be reordered ("12%" shows as "%12"): follow the browser.
        let from = 0;
        let end: number | null = null;
        for (let i = 0; i < word.length; i++) {
          range.setStart(node, base + i);
          range.setEnd(node, base + i + 1);
          const r = range.getBoundingClientRect();
          if (end !== null && Math.abs(r.left - end) > size * 0.12) {
            place(base + from, base + i);
            current = null;
            from = i;
          }
          end = r.right;
        }
        place(base + from, base + word.length);
        continue;
      }
      let start = 0;
      let kind: string | null = null;
      let i = 0;
      for (const char of word) {
        if (!MARK.test(char) && char !== "\u200d" && char !== "\u200c") {
          const isRtl = RTL_LETTER.test(char);
          const next = `${isRtl}|${faceOf(char)?.key ?? "none"}|${rtlContext && !isRtl && MIRROR[char] ? i : ""}`;
          if (kind !== null && next !== kind) {
            place(base + start, base + i);
            start = i;
          }
          kind = next;
        }
        i += char.length;
      }
      place(base + start, base + word.length);
    }
    flushDecoration();
  };

  const readBox = (element: HTMLElement, cs: CSSStyleDeclaration, out: DrawItem[]) => {
    const rects = cs.display === "inline" ? [...element.getClientRects()] : [element.getBoundingClientRect()];
    const background = parseColor(cs.backgroundColor);
    const collapsed = cs.borderCollapse === "collapse" && /^table-cell$/.test(cs.display);
    for (const r of rects) {
      const b = box(r);
      if (b.width <= 0 && b.height <= 0) continue;
      const extent = { top: b.y, bottom: b.y + b.height };
      if (background) out.push({ kind: "rect", ...b, color: background, radius: parseFloat(cs.borderTopLeftRadius) || 0, ...extent });
      const side = (name: "Top" | "Right" | "Bottom" | "Left") => {
        const width = parseFloat(cs[`border${name}Width`]);
        const style = cs[`border${name}Style`];
        const color = parseColor(cs[`border${name}Color`]);
        return width > 0 && style !== "none" && style !== "hidden" && color ? { width, style, color } : null;
      };
      const sides = { Top: side("Top"), Right: side("Right"), Bottom: side("Bottom"), Left: side("Left") };
      const inset = (w: number) => (collapsed ? 0 : w / 2);
      const { Top, Right, Bottom, Left } = sides;
      // Collapsed borders sit on the cell edge and are shared; the corners need half a width more.
      const reach = (w?: { width: number } | null) => (collapsed && w ? w.width / 2 : 0);
      if (Top) out.push({ kind: "line", x1: b.x - reach(Left), x2: b.x + b.width + reach(Right), y1: b.y + inset(Top.width), y2: b.y + inset(Top.width), width: Top.width, color: Top.color, style: Top.style, ...extent });
      if (Bottom) out.push({ kind: "line", x1: b.x - reach(Left), x2: b.x + b.width + reach(Right), y1: b.y + b.height - inset(Bottom.width), y2: b.y + b.height - inset(Bottom.width), width: Bottom.width, color: Bottom.color, style: Bottom.style, ...extent });
      if (Left) out.push({ kind: "line", x1: b.x + inset(Left.width), x2: b.x + inset(Left.width), y1: b.y, y2: b.y + b.height, width: Left.width, color: Left.color, style: Left.style, ...extent });
      if (Right) out.push({ kind: "line", x1: b.x + b.width - inset(Right.width), x2: b.x + b.width - inset(Right.width), y1: b.y, y2: b.y + b.height, width: Right.width, color: Right.color, style: Right.style, ...extent });
    }
  };

  let floating = false;
  const walk = (element: HTMLElement, ctx: TextContext, out: DrawItem[], lines: Map<number, Extent>) => {
    const cs = view.getComputedStyle(element);
    if (cs.display === "none" || cs.visibility === "hidden") return;
    const data = element.dataset;
    if (data.pageObject !== undefined) {
      list.pageObjects.push({ element, at: element.parentElement!.getBoundingClientRect().top - origin.top + 1 });
      return;
    }
    const rect = element.getBoundingClientRect();
    const area = box(rect);
    if (data.floating !== undefined && !floating) {
      // Belongs to the page of the paragraph it is anchored to, wherever it is drawn.
      const anchor = element.parentElement!.getBoundingClientRect().top - origin.top + 1;
      const group: DrawItem = { kind: "group", rotate: 0, flipX: false, flipY: false, cx: 0, cy: 0, items: [], top: anchor, bottom: anchor };
      (cs.zIndex.startsWith("-") ? behind : out).push(group);
      const kept = list.keep.length;
      floating = true;
      walk(element, ctx, group.items, new Map());
      floating = false;
      list.keep.length = kept;
      return;
    }
    if (data.break !== undefined) (data.break === "column" ? list.columnBreaks : list.breaks).push(area.y - (Number(data.lead) || 0));
    if (data.anchor !== undefined) for (const name of data.anchor.split("\n")) list.anchors.push({ name, at: area.y });
    if (data.note !== undefined) list.notes.push({ id: data.note, at: area.y });
    if (data.heading !== undefined) list.headings.push({ text: (element.textContent ?? "").trim(), level: Number(data.heading), at: area.y });

    let target = cs.zIndex.startsWith("-") && !floating ? behind : out;
    const rotate = Number(data.rot) || 0;
    const clip = data.clip !== undefined;
    if (rotate || data.flipX || data.flipY || clip) {
      const group: DrawItem = {
        kind: "group", rotate, flipX: data.flipX !== undefined, flipY: data.flipY !== undefined, cx: area.x + area.width / 2, cy: area.y + area.height / 2,
        clip: clip ? [area.x, area.y, area.width, area.height] : undefined, items: [], top: area.y, bottom: area.y + area.height,
      };
      target.push(group);
      target = group.items;
    }

    const paragraph = data.p !== undefined;
    const ownLines = paragraph ? new Map<number, Extent>() : lines;

    if (element.tagName === "IMG") {
      const img = element as HTMLImageElement;
      if (img.naturalWidth > 0 && area.width > 0 && area.height > 0) {
        target.push({ kind: "image", ...area, src: img.src, opacity: Number(cs.opacity) || 1, top: area.y, bottom: area.y + area.height });
        list.keep.push([area.y, area.y + area.height]);
      }
      return;
    }
    readBox(element, cs, target);
    const vector = vectors.get(element);
    if (vector) target.push({ kind: "vector", ...area, shape: vector, top: area.y, bottom: area.y + area.height });

    const decoration = cs.textDecorationLine;
    const inner: TextContext = {
      underline: ctx.underline || decoration.includes("underline"),
      strike: ctx.strike || decoration.includes("line-through"),
      underlineColor: decoration.includes("underline") ? cs.textDecorationColor : ctx.underlineColor,
      underlineStyle: decoration !== "none" ? cs.textDecorationStyle : ctx.underlineStyle,
      link: data.href ?? ctx.link,
    };
    if (data.href) {
      for (const r of element.getClientRects()) {
        const b = box(r);
        target.push({ kind: "link", ...b, href: data.href, top: b.y, bottom: b.y + b.height });
      }
    }

    let head: TableHead | null = null;
    const kept = list.keep.length;
    for (const child of element.childNodes) {
      if (child.nodeType === 3) readText(child as Text, cs, inner, target, ownLines);
      else if (child.nodeType === 1) {
        const node = child as HTMLElement;
        if (node.tagName === "THEAD") {
          const items: DrawItem[] = [];
          walk(node, inner, items, ownLines);
          target.push(...items);
          const h = box(node.getBoundingClientRect());
          head = { items, headTop: h.y, headBottom: h.y + h.height, top: area.y, bottom: area.y + area.height };
          list.heads.push(head);
        } else walk(node, inner, target, ownLines);
      }
    }

    if (element.tagName === "TD" && list.keep.length > kept) {
      // A row can continue on the next page, but not with its borders alone.
      const inside = list.keep.slice(kept);
      const first = inside.reduce((a, b) => (b[0] < a[0] ? b : a));
      const last = inside.reduce((a, b) => (b[1] > a[1] ? b : a));
      list.keep.push([area.y, first[1]], [last[0], area.y + area.height]);
    }

    if (paragraph) {
      const sorted = separateLines(ownLines);
      sorted.forEach((l) => list.keep.push([l.top, l.bottom]));
      // No single first or last line on its own page.
      if (data.p !== "loose" && sorted.length > 1) {
        list.keep.push([sorted[0].top, sorted[1].bottom], [sorted[sorted.length - 2].top, sorted[sorted.length - 1].bottom]);
      }
    }
    if (data.keep !== undefined || (element.tagName === "TR" && data.split === undefined && area.height < 1600)) list.keep.push([area.y, area.y + area.height]);
    if (data.keepNext !== undefined) {
      const next = element.nextElementSibling?.getBoundingClientRect();
      if (next) list.keep.push([area.y, next.top - origin.top + Math.min(next.height, 150)]);
    }
  };

  const looseLines = new Map<number, Extent>();
  for (const child of root.childNodes) {
    if (child.nodeType === 1) walk(child as HTMLElement, { underline: false, strike: false, underlineColor: null, underlineStyle: "solid", link: null }, list.items, looseLines);
  }
  for (const l of separateLines(looseLines)) list.keep.push([l.top, l.bottom]);
  list.items.unshift(...behind);
  list.breaks.sort((a, b) => a - b);
  list.columnBreaks.sort((a, b) => a - b);
  return list;
}
