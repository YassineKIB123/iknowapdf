import { attachVector } from "./display-list";
import type { Paint } from "./display-list";
import { readFill, shapeArtwork } from "./drawing";
import type { DrawingContext } from "./drawing";
import { placeSlideTabs } from "./drawing-text";
import { turnCells } from "./drawing-table";
import { declareFonts } from "./fonts";
import { drawTree } from "./graphics";
import type { TreeOptions } from "./graphics";
import { createLayoutHost, el, imagesReady, PX, px } from "./layout-host";
import type { LayoutHost } from "./layout-host";
import { attr, cssColor, emu, find, findAll, hexToRgba, kid, kids, OfficePackage, readColor, readTheme } from "./ooxml";
import type { ColorScheme } from "./ooxml";
import { writePdf } from "./pdf-writer";
import type { FixedPage } from "./pdf-writer";
import { shrinkTexts } from "./shapes";
import type { ShapeSource } from "./shapes";

/** Turns PowerPoint slides into PDF pages: one page per slide, text stays text. */

interface Level {
  ctx: DrawingContext;
  tree: Element | undefined;
  root: Element | undefined;
}

const TITLE = /^(title|ctrTitle)$/;
/** Master placeholder that a slide or layout placeholder belongs to. */
const masterType = (type: string) => (TITLE.test(type) ? "title" : /^(dt|ftr|sldNum)$/.test(type) ? type : "body");
const holder = (sp: Element) => kid(kids(sp).find((c) => /^nv\w+Pr$/.test(c.localName)), "nvPr", "ph");
const typeOf = (ph: Element | undefined) => attr(ph, "type") ?? "obj";

function schemeFrom(map: Element | undefined, colors: Record<string, string>): ColorScheme {
  const names: Record<string, string> = { bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2" };
  for (const a of map?.attributes ?? []) names[a.localName] = a.value;
  return (name) => colors[names[name] ?? name];
}

class SlideRenderer {
  private parts = new Map<string, Promise<Element | undefined>>();

  constructor(private readonly pkg: OfficePackage, private readonly host: LayoutHost) {}

  private root(part: string | undefined) {
    if (!part) return Promise.resolve(undefined);
    let pending = this.parts.get(part);
    if (!pending) this.parts.set(part, (pending = this.pkg.xml(part).then((d) => d?.documentElement ?? undefined)));
    return pending;
  }

  async convert(title: string): Promise<{ bytes: Uint8Array; hidden: number }> {
    const main = (await this.pkg.related("", "officeDocument")) ?? "ppt/presentation.xml";
    const presentation = await this.root(main);
    const size = kid(presentation, "sldSz");
    const width = emu(attr(size, "cx")) || 720;
    const height = emu(attr(size, "cy")) || 540;
    const rels = await this.pkg.rels(main);
    const slides = kids(kid(presentation, "sldIdLst"), "sldId").map((s) => rels.get([...s.attributes].find((a) => a.localName === "id" && a.prefix)?.value ?? "")?.target).filter((t): t is string => Boolean(t) && this.pkg.has(t!));
    if (slides.length === 0) throw new Error("This PowerPoint file has no slides.");
    const roots = await Promise.all(slides.map((s) => this.root(s)));
    const isHidden = roots.map((r) => /^(0|false)$/.test(attr(r, "show") ?? "1"));
    const hidden = isHidden.every(Boolean) ? 0 : isHidden.filter(Boolean).length;
    const tableStyles = await this.pkg.xml((await this.pkg.related(main, "tableStyles")) ?? "ppt/tableStyles.xml");
    const firstNumber = Number(attr(presentation, "firstSlideNum") ?? 1);

    declareFonts(new Map());
    const pages: FixedPage[] = [];
    for (const [i, part] of slides.entries()) {
      if (hidden > 0 && isHidden[i]) continue;
      const root = await this.slide(part, width, height, { styles: [kid(presentation, "defaultTextStyle")], tableStyles, slideNumber: firstNumber + i });
      root.dataset.anchor = part;
      this.host.root.append(root);
      pages.push({ kind: "fixed", width, height, root });
    }
    await imagesReady(this.host.document);
    await this.host.fonts.prepare(this.host.root);
    placeSlideTabs(this.host.root, PX);
    turnCells(this.host.root);
    shrinkTexts(this.host.root);
    const props = await this.pkg.xml("docProps/core.xml");
    const named = find(props, "title")?.textContent?.trim();
    return { bytes: await writePdf(this.host, pages, { title: named && !/^powerpoint presentation$/i.test(named) ? named : title }), hidden };
  }

  private async slide(part: string, width: number, height: number, options: TreeOptions): Promise<HTMLElement> {
    const slide = await this.root(part);
    const layoutPart = await this.pkg.related(part, "slideLayout");
    const layout = await this.root(layoutPart);
    const masterPart = layoutPart && (await this.pkg.related(layoutPart, "slideMaster"));
    const master = await this.root(masterPart);
    const themePart = masterPart && (await this.pkg.related(masterPart, "theme"));
    const theme = readTheme(await this.pkg.xml(themePart));
    const override = (e: Element | undefined) => kid(e, "clrMapOvr", "overrideClrMapping");
    const scheme = schemeFrom(override(slide) ?? override(layout) ?? kid(master, "clrMap"), theme.colors);
    const level = (root: Element | undefined, from: string | undefined): Level => ({ root, tree: kid(root, "cSld", "spTree"), ctx: { pkg: this.pkg, part: from ?? part, scheme, theme } });
    const levels = { slide: level(slide, part), layout: level(layout, layoutPart), master: level(master, masterPart || undefined) };

    const page = el(this.host.document, "div", { position: "relative", width: px(width), height: px(height), overflow: "hidden", color: cssColor(hexToRgba(scheme("tx1") ?? "000000")) });
    page.dataset.clip = "";

    let background: Paint | null | undefined;
    for (const { root, ctx } of [levels.slide, levels.layout, levels.master]) {
      const bg = kid(root, "cSld", "bg");
      if (!bg) continue;
      const ref = kid(bg, "bgRef");
      const n = Number(attr(ref, "idx") ?? 0);
      background = ref ? (n > 0 ? await readFill(n > 1000 ? theme.backgrounds[n - 1001] : theme.fills[n - 1], { ...ctx, part: themePart || ctx.part }, readColor(ref, scheme)) : null) : await readFill(kid(bg, "bgPr"), ctx);
      break;
    }
    const art = background && shapeArtwork(undefined, width, height, background, null, "rect");
    if (art) {
      const layer = el(this.host.document, "div", { position: "absolute", left: "0", top: "0", width: px(width), height: px(height) });
      attachVector(layer, art);
      page.append(layer);
    }

    const shows = (root: Element | undefined) => !/^(0|false)$/.test(attr(root, "showMasterSp") ?? "1");
    const plain = (node: Element) => !holder(node);
    const common: TreeOptions = { ...options, background };
    if (levels.master.tree && shows(slide) && shows(layout)) await drawTree(this.host, levels.master.tree, levels.master.ctx, page, common, plain);
    if (levels.layout.tree && shows(slide)) await drawTree(this.host, levels.layout.tree, levels.layout.ctx, page, common, plain);

    const placeholders = (l: Level) => (l.tree ? findAll(l.tree, "ph").map((ph) => ({ ph, sp: ph.parentElement!.parentElement!.parentElement! })) : []);
    const inLayout = placeholders(levels.layout);
    const inMaster = placeholders(levels.master);
    const texts = kid(master, "txStyles");
    const resolve: TreeOptions["resolve"] = (sp, ctx) => {
      const ph = holder(sp);
      if (!ph) return null;
      const type = typeOf(ph);
      const index = attr(ph, "idx");
      const fromLayout = (index !== null ? inLayout.find((p) => attr(p.ph, "idx") === index) : undefined) ?? inLayout.find((p) => (attr(p.ph, "type") ?? "obj") === type) ?? (TITLE.test(type) ? inLayout.find((p) => TITLE.test(typeOf(p.ph))) : undefined);
      const kind = masterType(fromLayout && type === "obj" ? typeOf(fromLayout.ph) : type);
      const fromMaster = inMaster.find((p) => masterType(typeOf(p.ph)) === kind);
      const sources: ShapeSource[] = [{ sp, ctx }];
      if (fromLayout) sources.push({ sp: fromLayout.sp, ctx: levels.layout.ctx });
      if (fromMaster) sources.push({ sp: fromMaster.sp, ctx: levels.master.ctx });
      const list = (p: { sp: Element } | undefined) => kid(p?.sp, "txBody", "lstStyle");
      return { sources, styles: [...options.styles, kid(texts, kind === "title" ? "titleStyle" : kind === "body" ? "bodyStyle" : "otherStyle"), list(fromMaster), list(fromLayout)] };
    };
    if (levels.slide.tree) {
      await drawTree(this.host, levels.slide.tree, levels.slide.ctx, page, {
        ...common, resolve,
        placed: (node, element) => {
          const ph = holder(node);
          if (ph && TITLE.test(typeOf(ph)) && element.textContent?.replace(/\u200b/g, "").trim()) element.dataset.heading = "1";
        },
      });
    }
    return page;
  }
}

export async function slidesToPdf(file: File): Promise<{ bytes: Uint8Array; skippedImages: number; hiddenSlides: number }> {
  const pkg = await OfficePackage.open(file, { name: "PowerPoint", modern: "pptx", old: "ppt" });
  const host = await createLayoutHost();
  try {
    const { bytes, hidden } = await new SlideRenderer(pkg, host).convert(file.name.replace(/\.[^.]+$/, ""));
    return { bytes, skippedImages: pkg.skippedImages.size, hiddenSlides: hidden };
  } finally {
    host.dispose();
    pkg.dispose();
  }
}
