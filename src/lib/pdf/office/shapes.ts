import { attachVector } from "./display-list";
import type { Paint, Rgba, VectorShape } from "./display-list";
import { picturePaint, pictureUrl, readFill, readStroke, shapeArtwork, shapeTextArea } from "./drawing";
import type { DrawingContext, Stroke } from "./drawing";
import { renderTextBody } from "./drawing-text";
import { el, PX, px } from "./layout-host";
import type { LayoutHost } from "./layout-host";
import { attr, emu, kid, kids, readColor } from "./ooxml";

/** Shapes, pictures and groups of PowerPoint, Excel and SmartArt drawings as positioned elements. Sizes in points. */

const isTrue = (v: string | null) => /^(1|true)$/.test(v ?? "");

/** Mirroring applied by the groups around a shape. */
export interface Flip {
  x: boolean;
  y: boolean;
}
export const NO_FLIP: Flip = { x: false, y: false };

/** Empty box for a shape. Its artwork can be mirrored; text added to the box is not. */
export function shapeBox(doc: Document, w: number, h: number, xfrm: Element | undefined, art: (w: number, h: number) => VectorShape | null): HTMLElement {
  // Lines have no width or height; keep the box big enough to measure.
  const [bw, bh] = [Math.max(w, 0.25), Math.max(h, 0.25)];
  const box = el(doc, "div", { width: px(bw), height: px(bh), position: "relative" });
  const rot = Number(attr(xfrm, "rot")) / 60000;
  if (rot) box.dataset.rot = String(rot);
  const vector = art(bw, bh);
  if (!vector) return box;
  const [fx, fy] = [isTrue(attr(xfrm, "flipH")), isTrue(attr(xfrm, "flipV"))];
  if (!fx && !fy) attachVector(box, vector);
  else {
    const layer = el(doc, "div", { position: "absolute", left: "0", top: "0", width: px(bw), height: px(bh) });
    if (fx) layer.dataset.flipX = "1";
    if (fy) layer.dataset.flipY = "1";
    attachVector(layer, vector);
    box.append(layer);
  }
  return box;
}

/** Keeps text readable in mirrored shapes: turned upside down by a vertical flip, never mirrored. */
export function straighten(text: HTMLElement, xfrm: Element | undefined, around: Flip) {
  const turned = around.y !== isTrue(attr(xfrm, "flipV"));
  if (around.x !== turned) text.dataset.flipX = "1";
  if (around.y !== turned) text.dataset.flipY = "1";
}

/** A shape and the placeholders it takes missing settings from. */
export interface ShapeSource {
  sp: Element;
  ctx: DrawingContext;
}

export interface ShapeOptions {
  /** Text styles, weakest first. */
  styles: (Element | undefined)[];
  /** Text size in points when nothing sets one. */
  textSize?: number;
  slideNumber?: number;
  /** For shapes filled "with the slide background". */
  background?: Paint | null;
  flip: Flip;
  /** Separate text rectangle (SmartArt). */
  textFrame?: Element;
}

export async function renderShape(host: LayoutHost, sources: ShapeSource[], w: number, h: number, options: ShapeOptions): Promise<HTMLElement> {
  const { sp, ctx } = sources[0];
  const style = kid(sp, "style");
  const refColor = (name: string) => readColor(kid(style, name), ctx.scheme);

  // A shape's own style number beats what its placeholder sets directly.
  let fill: Paint | null | undefined = isTrue(attr(sp, "useBgFill")) ? options.background : undefined;
  for (const s of sources) {
    if (fill !== undefined) break;
    fill = await readFill(kid(s.sp, "spPr"), s.ctx);
    const ref = kid(s.sp, "style", "fillRef");
    if (fill !== undefined || !ref) continue;
    const n = Number(attr(ref, "idx") ?? 0);
    fill = n > 0 ? ((await readFill(n > 1000 ? s.ctx.theme.backgrounds[n - 1001] : s.ctx.theme.fills[n - 1], s.ctx, readColor(ref, s.ctx.scheme))) ?? null) : null;
  }
  let stroke: Stroke | null | undefined = null;
  for (const s of [...sources].reverse()) {
    const ref = kid(s.sp, "style", "lnRef");
    const n = Number(attr(ref, "idx") ?? 0);
    if (ref) stroke = n > 0 ? await readStroke(s.ctx.theme.lines[n - 1], s.ctx, null, readColor(ref, s.ctx.scheme)) : null;
    stroke = await readStroke(kid(s.sp, "spPr", "ln"), s.ctx, stroke);
  }

  const geometry = sources.map((s) => kid(s.sp, "spPr")).find((p) => kid(p, "prstGeom") || kid(p, "custGeom"));
  const xfrm = kid(sp, "spPr", "xfrm") ?? sources.map((s) => kid(s.sp, "spPr", "xfrm")).find(Boolean);
  const box = shapeBox(host.document, w, h, xfrm, (bw, bh) => shapeArtwork(geometry, bw, bh, fill, stroke));

  const body = kid(sp, "txBody");
  if (body && kids(body, "p").some((p) => kids(p).some((c) => /^(r|fld|br)$/.test(c.localName)))) {
    const area = shapeTextArea(geometry, w, h);
    const placed = options.textFrame ? frameArea(options.textFrame, kid(sp, "spPr", "xfrm")) : null;
    const text = await renderTextBox(host, body, ctx, placed?.w ?? w - area.l - area.r, placed?.h ?? h - area.t - area.b, {
      ...options, bodies: sources.map((s) => kid(s.sp, "txBody", "bodyPr")), color: refColor("fontRef"), font: ({ major: ctx.theme.major, minor: ctx.theme.minor } as Record<string, string>)[attr(kid(style, "fontRef"), "idx") ?? ""],
    });
    Object.assign(text.style, { position: "absolute", left: px(placed?.x ?? area.l), top: px(placed?.y ?? area.t) });
    const holder = el(host.document, "div", { position: "absolute", left: "0", top: "0", width: px(Math.max(w, 0.25)), height: px(Math.max(h, 0.25)) }, text);
    straighten(holder, xfrm, options.flip);
    box.append(holder);
  }
  return box;
}

function frameArea(frame: Element, xfrm: Element | undefined) {
  const get = (e: Element | undefined, child: string, name: string) => emu(attr(kid(e, child), name));
  return { x: get(frame, "off", "x") - get(xfrm, "off", "x"), y: get(frame, "off", "y") - get(xfrm, "off", "y"), w: get(frame, "ext", "cx"), h: get(frame, "ext", "cy") };
}

export interface TextBoxOptions extends Omit<ShapeOptions, "flip"> {
  /** bodyPr elements, strongest first. */
  bodies?: (Element | undefined)[];
  color?: Rgba | null;
  font?: string;
}

/** Text placed inside a w x h box with its margins, direction and vertical position. */
export async function renderTextBox(host: LayoutHost, body: Element, ctx: DrawingContext, w: number, h: number, options: TextBoxOptions): Promise<HTMLElement> {
  const doc = host.document;
  const bodies = options.bodies ?? [kid(body, "bodyPr")];
  const get = (name: string) => bodies.map((b) => attr(b, name)).find((v) => v !== null) ?? null;
  const inset = (name: string, fallback: number) => (get(name) !== null ? emu(get(name)) : fallback);
  const [l, t, r, b] = [inset("lIns", 7.2), inset("tIns", 3.6), inset("rIns", 7.2), inset("bIns", 3.6)];
  const vertical = get("vert") ?? "horz";
  const turned = /^(vert|vert270|eaVert|mongolianVert)$/.test(vertical);
  const [bw, bh] = turned ? [h, w] : [w, h];
  const anchor = get("anchor") ?? "t";
  const free = get("wrap") === "none";
  const fit = bodies.map((e) => kids(e).find((c) => /Autofit$/.test(c.localName))).find(Boolean);
  const scale = fit?.localName === "normAutofit" ? Number((attr(fit, "fontScale") ?? "100000").replace("%", "000")) / 100000 : 1;
  const cut = fit?.localName === "normAutofit" ? Number((attr(fit, "lnSpcReduction") ?? "0").replace("%", "000")) / 100000 : 0;

  const inner = await renderTextBody(doc, body, ctx, { styles: options.styles, color: options.color, font: options.font, slideNumber: options.slideNumber, scale, spacingCut: cut, size: options.textSize });
  const first = inner.firstElementChild as HTMLElement | null;
  const centred = isTrue(get("anchorCtr"));
  if (free || centred) {
    Object.assign(inner.style, free ? { width: "max-content", whiteSpace: "pre" } : { width: "fit-content" });
  }
  const columns = Number(get("numCol") ?? 1);
  if (columns > 1) Object.assign(inner.style, { columnCount: String(columns), columnGap: px(inset("spcCol", 0)), height: "100%", columnFill: "auto" });
  const side = first?.style.textAlign === "center" ? "center" : first?.style.textAlign === "end" ? "flex-end" : "flex-start";
  const area = el(
    doc,
    "div",
    {
      position: "absolute", left: px((w - bw) / 2), top: px((h - bh) / 2), width: px(Math.max(bw, 0.25)), height: px(Math.max(bh, 0.25)), padding: [t, r, b, l].map(px).join(" "), display: "flex", flexDirection: "column",
      justifyContent: anchor === "ctr" ? "center" : anchor === "b" ? "flex-end" : "flex-start", alignItems: centred ? "center" : free ? side : "stretch",
    },
    inner
  );
  const rotation = (vertical === "vert270" ? 270 : turned ? 90 : 0) + Number(get("rot") ?? 0) / 60000;
  if (rotation) area.dataset.rot = String(rotation);
  if (fit?.localName === "normAutofit" && columns === 1) area.dataset.shrink = "";
  return el(doc, "div", { width: px(w), height: px(h) }, area);
}

/** Text set to "shrink on overflow" gets smaller until it fits. Call once fonts are ready. */
export function shrinkTexts(root: ParentNode) {
  for (const area of root.querySelectorAll<HTMLElement>("[data-shrink]")) {
    const inner = area.firstElementChild as HTMLElement;
    const pad = parseFloat(area.style.paddingTop) + parseFloat(area.style.paddingBottom);
    const room = Math.max(area.offsetHeight - pad, 8 * PX);
    let total = 1;
    // Small overflows are only a difference between fonts and look better left alone.
    for (let i = 0; i < 12 && total > 0.3 && inner.offsetHeight > room * 1.02; i++) {
      const step = Math.max(0.85, Math.min(0.97, Math.sqrt(room / inner.offsetHeight)));
      total *= step;
      for (const node of [inner, ...inner.querySelectorAll<HTMLElement>("*")]) {
        for (const key of ["fontSize", "marginTop", "lineHeight", "top", "letterSpacing"] as const) {
          const value = node.style[key];
          if (/px$/.test(value)) node.style[key] = `${parseFloat(value) * step}px`;
        }
      }
    }
  }
}

/** Picture (pic) with its crop, outline and frame shape. */
export async function renderPicture(host: LayoutHost, sources: ShapeSource[], w: number, h: number): Promise<HTMLElement | null> {
  const { sp, ctx } = sources[0];
  const blipFill = kid(sp, "blipFill");
  const url = await pictureUrl(ctx, kid(blipFill, "blip"));
  const fill = url && blipFill ? picturePaint(blipFill, url) : null;
  let stroke: Stroke | null | undefined = null;
  for (const s of [...sources].reverse()) stroke = await readStroke(kid(s.sp, "spPr", "ln"), s.ctx, stroke);
  if (!fill && !stroke) return null;
  const geometry = sources.map((s) => kid(s.sp, "spPr")).find((p) => kid(p, "prstGeom") || kid(p, "custGeom"));
  const box = shapeBox(host.document, w, h, sources.map((s) => kid(s.sp, "spPr", "xfrm")).find(Boolean), (bw, bh) => shapeArtwork(geometry, bw, bh, fill, stroke));
  const back = await readFill(kid(sp, "spPr"), ctx);
  if (back && fill) {
    const under = shapeBox(host.document, w, h, undefined, (bw, bh) => shapeArtwork(geometry, bw, bh, back, null));
    Object.assign(under.style, { position: "absolute", left: "0", top: "0", zIndex: "-1" });
    const holder = el(host.document, "div", { width: px(w), height: px(h), position: "relative" }, under, box);
    if (box.dataset.rot) holder.dataset.rot = box.dataset.rot;
    delete box.dataset.rot;
    return holder;
  }
  return box;
}

export interface Placement {
  x: number;
  y: number;
  w: number;
  h: number;
}
export const placement = (xfrm: Element | undefined): Placement | null =>
  xfrm && kid(xfrm, "ext") ? { x: emu(attr(kid(xfrm, "off"), "x")), y: emu(attr(kid(xfrm, "off"), "y")), w: emu(attr(kid(xfrm, "ext"), "cx")), h: emu(attr(kid(xfrm, "ext"), "cy")) } : null;

export const place = (element: HTMLElement, at: Placement) => Object.assign(element.style, { position: "absolute", left: px(at.x), top: px(at.y) });

/** Draws one child of a shape tree; returns null for things that aren't drawn. */
export type NodeRenderer = (node: Element, scale: (p: Placement) => Placement, flip: Flip, ctx: DrawingContext) => Promise<void>;

/** Group: children use the group's own coordinate system. `draw` adds each child to the returned element. */
export async function renderGroup(host: LayoutHost, group: Element, ctx: DrawingContext, at: Placement, flip: Flip, draw: (node: Element, parent: HTMLElement, scale: (p: Placement) => Placement, flip: Flip, ctx: DrawingContext) => Promise<void>): Promise<HTMLElement> {
  const props = kid(group, "grpSpPr");
  const xfrm = kid(props, "xfrm");
  const [ox, oy] = [emu(attr(kid(xfrm, "chOff"), "x")), emu(attr(kid(xfrm, "chOff"), "y"))];
  const chW = emu(attr(kid(xfrm, "chExt"), "cx")) || at.w || 1;
  const chH = emu(attr(kid(xfrm, "chExt"), "cy")) || at.h || 1;
  const scale = (p: Placement): Placement => ({ x: ((p.x - ox) / chW) * at.w, y: ((p.y - oy) / chH) * at.h, w: (p.w / chW) * at.w, h: (p.h / chH) * at.h });
  const box = el(host.document, "div", { width: px(at.w), height: px(at.h), position: "relative" });
  const rot = Number(attr(xfrm, "rot")) / 60000;
  if (rot) box.dataset.rot = String(rot);
  const own = { x: isTrue(attr(xfrm, "flipH")), y: isTrue(attr(xfrm, "flipV")) };
  if (own.x) box.dataset.flipX = "1";
  if (own.y) box.dataset.flipY = "1";
  const fill = await readFill(props, ctx);
  const inside = fill === undefined ? ctx : { ...ctx, groupFill: fill };
  for (const node of drawable(group)) await draw(node, box, scale, { x: flip.x !== own.x, y: flip.y !== own.y }, inside);
  return box;
}

/** Children that can be drawn, with newer-format content replaced by its fallback picture when there is one. */
export function drawable(tree: Element): Element[] {
  return kids(tree).flatMap((node) => {
    if (node.localName !== "AlternateContent") return [node];
    const usable = (e: Element | undefined) => (e ? drawable(e).filter((c) => /^(sp|pic|grpSp|graphicFrame|cxnSp)$/.test(c.localName)) : []);
    // Charts only have a "not supported" text as fallback; everything else has a picture.
    const fallback = usable(kid(node, "Fallback"));
    return fallback.length > 0 ? fallback : kids(node, "Choice").flatMap(usable);
  });
}
