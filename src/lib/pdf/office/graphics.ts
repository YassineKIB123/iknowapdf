import type { Paint } from "./display-list";
import type { DrawingContext } from "./drawing";
import { renderTable } from "./drawing-table";
import { el, px } from "./layout-host";
import type { LayoutHost } from "./layout-host";
import { attr, find, findAll, kid, kids } from "./ooxml";
import { drawable, NO_FLIP, place, placement, renderGroup, renderPicture, renderShape } from "./shapes";
import type { Flip, Placement, ShapeSource } from "./shapes";

/** Shape trees (slides, SmartArt, sheet drawings) and the objects inside them: tables, charts, SmartArt, embedded files. */

export interface TreeOptions {
  /** Text styles for shapes, weakest first. */
  styles: (Element | undefined)[];
  textSize?: number;
  slideNumber?: number;
  background?: Paint | null;
  tableStyles?: Document | null;
  /** Charts are white with a border unless the file says otherwise (Word and Excel). */
  framedCharts?: boolean;
  /** Placeholder settings for a slide shape. */
  resolve?: (sp: Element, ctx: DrawingContext) => { sources: ShapeSource[]; styles: (Element | undefined)[] } | null;
  /** Called for every element placed. */
  placed?: (node: Element, element: HTMLElement) => void;
}

/** Draws the children of a shape tree into `parent`. */
export async function drawTree(host: LayoutHost, tree: Element, ctx: DrawingContext, parent: HTMLElement, options: TreeOptions, only: (node: Element) => boolean = () => true): Promise<void> {
  for (const node of drawable(tree)) if (only(node)) await drawNode(host, node, ctx, parent, (p) => p, NO_FLIP, options);
}

export async function drawNode(host: LayoutHost, node: Element, ctx: DrawingContext, parent: HTMLElement, scale: (p: Placement) => Placement, flip: Flip, options: TreeOptions): Promise<void> {
  const nv = kids(node).find((c) => /^nv\w+Pr$/.test(c.localName));
  const info = kid(nv, "cNvPr");
  if (/^(1|true)$/.test(attr(info, "hidden") ?? "")) return;
  let element: HTMLElement | null = null;
  let at: Placement | null = null;
  switch (node.localName) {
    case "sp": case "cxnSp": case "pic": {
      const found = options.resolve?.(node, ctx) ?? { sources: [{ sp: node, ctx }], styles: options.styles };
      const xfrm = found.sources.map((s) => kid(s.sp, "spPr", "xfrm")).find((x) => kid(x, "ext"));
      const own = placement(xfrm);
      if (!own) return;
      at = scale(own);
      element = node.localName === "pic" ? await renderPicture(host, found.sources, at.w, at.h) : await renderShape(host, found.sources, at.w, at.h, { styles: found.styles, textSize: options.textSize, slideNumber: options.slideNumber, background: options.background, flip, textFrame: kid(node, "txXfrm") });
      break;
    }
    case "grpSp": {
      const own = placement(kid(node, "grpSpPr", "xfrm"));
      if (!own) return;
      at = scale(own);
      element = await renderGroup(host, node, ctx, at, flip, (child, box, inner, turned, inside) => drawNode(host, child, inside, box, inner, turned, options));
      break;
    }
    case "graphicFrame": {
      const own = placement(kid(node, "xfrm")) ?? placement(options.resolve?.(node, ctx)?.sources.map((s) => kid(s.sp, "spPr", "xfrm")).find(Boolean));
      const data = kid(node, "graphic", "graphicData");
      if (!own || !data) return;
      at = scale(own);
      element = await renderGraphicData(host, ctx, data, at.w, at.h, options);
      break;
    }
  }
  if (!element || !at) return;
  const link = attr(kid(info, "hlinkClick"), "id");
  const rel = link ? (await ctx.pkg.rels(ctx.part)).get(link) : undefined;
  if (rel?.external) element.dataset.href = rel.target;
  else if (rel?.type === "slide") element.dataset.href = `#${rel.target}`;
  place(element, at);
  parent.append(element);
  options.placed?.(node, element);
}

/** Tables, charts, SmartArt and other objects inside a graphicData element, at w x h points. */
export async function renderGraphicData(host: LayoutHost, ctx: DrawingContext, data: Element, w: number, h: number, options: TreeOptions = { styles: [] }): Promise<HTMLElement | null> {
  const table = kid(data, "tbl");
  if (table) return renderTable(host, table, ctx, w, options);
  const rels = await ctx.pkg.rels(ctx.part);

  const chart = kids(data).find((c) => c.localName === "chart");
  if (chart) {
    const part = rels.get(attr(chart, "id") ?? "")?.target;
    const { renderChart } = await import("./charts");
    return part ? renderChart(host, ctx, part, w, h, options.framedCharts) : null;
  }

  const diagram = kid(data, "relIds");
  if (diagram) {
    // Office stores the finished drawing next to the SmartArt data.
    const model = await ctx.pkg.xml(rels.get(attr(diagram, "dm") ?? "")?.target);
    const id = attr(find(model, "dataModelExt"), "relId");
    const part = (id ? rels.get(id)?.target : undefined) ?? [...rels.values()].find((r) => r.type === "diagramDrawing")?.target;
    const tree = find(await ctx.pkg.xml(part), "spTree");
    const box = el(host.document, "div", { width: px(w), height: px(h), position: "relative" });
    if (tree && part) {
      await drawTree(host, tree, { ...ctx, part }, box, { ...options, resolve: undefined, placed: undefined });
      return box;
    }
    return model ? diagramText(host, model, ctx, w, h) : null;
  }

  // Embedded files are shown as their preview picture.
  const picture = find(data, "pic");
  if (picture) return renderPicture(host, [{ sp: picture, ctx }], w, h);
  const shapeId = attr(find(data, "oleObj"), "spid");
  if (shapeId) {
    const part = [...rels.values()].find((r) => r.type === "vmlDrawing")?.target;
    const shape = findAll(await ctx.pkg.xml(part), "shape").find((s) => s.getAttribute("id") === shapeId || attr(s, "spid") === shapeId);
    const target = part && (await ctx.pkg.rels(part)).get(attr(find(shape, "imagedata"), "relid") ?? "")?.target;
    const url = target ? await ctx.pkg.image(target) : null;
    if (!url) return null;
    const img = el(host.document, "img", { width: px(w), height: px(h), display: "block" }) as HTMLImageElement;
    img.src = url;
    return img;
  }
  return null;
}

/** SmartArt saved without its drawing: the texts in a simple grid of boxes. */
async function diagramText(host: LayoutHost, model: Document, ctx: DrawingContext, w: number, h: number): Promise<HTMLElement | null> {
  const texts = findAll(model, "pt").filter((p) => /^(node|)$/.test(attr(p, "type") ?? "")).map((p) => findAll(kid(p, "t"), "p").map((t) => findAll(t, "t").map((r) => r.textContent).join("")).join(" ").trim()).filter(Boolean);
  if (texts.length === 0) return null;
  const columns = Math.max(1, Math.min(texts.length, Math.round(Math.sqrt((texts.length * w) / h / 2))));
  const size = Math.max(7, Math.min(18, Math.sqrt((w * h) / texts.length) / 7));
  return el(
    host.document,
    "div",
    { width: px(w), height: px(h), display: "grid", gridTemplateColumns: `repeat(${columns}, 1fr)`, gap: px(8), alignContent: "center", fontSize: px(size) },
    ...texts.map((t) => el(host.document, "div", { backgroundColor: `#${ctx.scheme("accent1") ?? "4472C4"}`, color: "#fff", padding: px(6), display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center", borderRadius: px(4) }, el(host.document, "span", null, t)))
  );
}
