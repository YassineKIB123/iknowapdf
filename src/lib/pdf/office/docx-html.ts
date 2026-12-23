/* eslint react-hooks/rules-of-hooks: "off" -- no React here, and this rule never finishes on the paragraph code */
import { attachVector } from "./display-list";
import type { Paint, Rgba, VectorShape } from "./display-list";
import { WordStyles, themeName } from "./docx-styles";
import type { Border, Borders, CellProps, ParaProps, RunProps, TabStop } from "./docx-styles";
import { pictureUrl, readFill, readStroke, shapeArtwork, shapeTextArea } from "./drawing";
import type { DrawingContext } from "./drawing";
import { declareFonts, fontAscent, fontStack, naturalLineHeight } from "./fonts";
import { renderGraphicData } from "./graphics";
import { NO_FLIP, shapeBox, straighten } from "./shapes";
import type { Flip } from "./shapes";
import { createLayoutHost, el, imagesReady, px, PX } from "./layout-host";
import type { LayoutHost } from "./layout-host";
import { OfficePackage, attr, emu, find, findAll, formatNumber, fromSymbolFont, hexToRgba, isOn, isSymbolFont, kid, kids, readColor, readTheme, twips } from "./ooxml";
import type { Theme } from "./ooxml";
import { writePdf } from "./pdf-writer";
import type { FlowSection, PageBox, PageFurniture } from "./pdf-writer";

type Style = Partial<CSSStyleDeclaration>;

/** Where blocks are being added: the body, a table cell, a header, a text box. */
interface Flow {
  part: string;
  container: HTMLElement;
  /** Width available to text, in points. */
  width: number;
  page: PageBox;
  /** The block above: its space after, and line spacing still owed below its last line. */
  prev?: { after: number; lead: number; styleId: string; contextual: boolean; element: HTMLElement; boxKey: string; auto: boolean } | null;
  /** Formatting that comes from the table style. */
  table?: { run?: RunProps; para?: ParaProps };
  /** Text without a colour turns white on dark backgrounds. */
  dark?: boolean;
  /** Next block starts a new page or column. */
  breakBefore?: "page" | "column";
  /** First paragraph of the page being filled, as far as it is known before layout. */
  pageStart?: HTMLElement;
  /** Nothing visible has been placed on this page yet. */
  fresh?: boolean;
  /** Dropped capital waiting for the paragraph it belongs to. */
  dropCap?: { element: HTMLElement; size: number; font?: string; lines: number };
  /** Inside a text frame already. */
  framed?: boolean;
  noteLabel?: string;
  story: "body" | "furniture" | "note";
}

interface TabbedParagraph {
  element: HTMLElement;
  stops: TabStop[];
  left: number;
  hanging: boolean;
  width: number;
  rtl: boolean;
}

interface Field {
  instruction: string;
  showing: boolean;
  /** The result is replaced by a live value (page numbers). */
  replaced: boolean;
  href?: string;
}


class DocxRenderer {
  private styles!: WordStyles;
  private theme!: Theme;
  private pkg: OfficePackage;
  private host: LayoutHost;
  private doc: Document;
  private tabs: TabbedParagraph[] = [];
  private turned: { cell: HTMLElement; box: HTMLElement; angle: number; height: number }[] = [];
  private growing: { table: HTMLElement; limit: number }[] = [];
  /** Pictures placed on the page rather than in the text, moved to the top of their page once it is known. */
  private pageFloats: { content: HTMLElement; anchor: HTMLElement; start: HTMLElement; y: number; limit: number }[] = [];
  private defaultTab = 36;
  private modern = true;
  private evenOdd = false;
  /** Space between paragraphs is the sum of both settings instead of the larger one. */
  private addSpacing = false;
  /** The Normal style beats table styles for text size and alignment. */
  private tableStyleLoses = false;
  private fields: Field[] = [];
  private pendingAnchors: string[] = [];
  private footnotes = new Map<string, Element>();
  private endnotes = new Map<string, Element>();
  private footnoteCount = 0;
  private endnoteIds: string[] = [];
  private notes = new Map<string, HTMLElement>();
  private notesPart = { footnote: "", endnote: "" };
  private noteWidth = 0;
  private notePage!: PageBox;
  private lineGrid = 0;

  constructor(pkg: OfficePackage, host: LayoutHost) {
    this.pkg = pkg;
    this.host = host;
    this.doc = host.document;
  }

  private el = (tag: string, style?: Style | null, ...children: (Node | string | null | undefined | false)[]) => el(this.doc, tag, style, ...children);

  async convert(title: string): Promise<Uint8Array> {
    const main = (await this.pkg.related("", "officeDocument")) ?? "word/document.xml";
    const doc = await this.pkg.xml(main);
    const body = find(doc, "body");
    if (!body) throw new Error("This Word file has no readable text. It may be damaged.");
    const related = async (type: string) => this.pkg.xml(await this.pkg.related(main, type));
    const [themeDoc, stylesDoc, numbering, settings, footnotes, endnotes] = await Promise.all([related("theme"), related("styles"), related("numbering"), related("settings"), related("footnotes"), related("endnotes")]);
    this.theme = readTheme(themeDoc);
    const fonts = await related("fontTable");
    declareFonts(new Map(kids(fonts?.documentElement, "font").map((f) => [(attr(f, "name") ?? "").toLowerCase(), attr(kid(f, "family"), "val") ?? ""])));
    this.styles = new WordStyles(this.theme, stylesDoc, numbering);
    this.defaultTab = twips(attr(find(settings, "defaultTabStop"), "val")) || 36;
    this.evenOdd = isOn(find(settings, "evenAndOddHeaders"));
    const mode = findAll(settings, "compatSetting").find((c) => attr(c, "name") === "compatibilityMode");
    this.addSpacing = isOn(find(settings, "doNotUseHTMLParagraphAutoSpacing"));
    this.tableStyleLoses = findAll(settings, "compatSetting").some((c) => attr(c, "name") === "overrideTableStyleFontSizeAndJustification" && attr(c, "val") === "1");
    this.modern = Number(attr(mode, "val") ?? 12) >= 15;
    this.notesPart = { footnote: (await this.pkg.related(main, "footnotes")) ?? "", endnote: (await this.pkg.related(main, "endnotes")) ?? "" };
    for (const n of kids(footnotes?.documentElement, "footnote")) this.footnotes.set(attr(n, "id") ?? "", n);
    for (const n of kids(endnotes?.documentElement, "endnote")) this.endnotes.set(attr(n, "id") ?? "", n);

    // Split the body into sections: each ends with the paragraph that holds its settings.
    const sections: { nodes: Element[]; settings?: Element }[] = [{ nodes: [] }];
    for (const node of body.children) {
      const current = sections[sections.length - 1];
      if (node.localName === "sectPr") {
        current.settings = node;
        continue;
      }
      const ends = node.localName === "p" ? kid(node, "pPr", "sectPr") : undefined;
      // A paragraph that only carries the section break shows nothing.
      if (!ends || find(node, "r")) current.nodes.push(node);
      if (ends) {
        current.settings = ends;
        sections.push({ nodes: [] });
      }
    }
    if (sections.length > 1 && sections[sections.length - 1].nodes.length === 0) sections.pop();

    const parts: FlowSection[] = [];
    let furniture: { header: Record<string, string>; footer: Record<string, string> } = { header: {}, footer: {} };
    for (const [index, section] of sections.entries()) {
      const { settings: sect } = section;
      const size = kid(sect, "pgSz");
      const margins = kid(sect, "pgMar");
      const margin = (name: string, fallback: number) => (attr(margins, name) !== null ? twips(attr(margins, name)) : fallback);
      const gutter = margin("gutter", 0);
      const page: PageBox = {
        width: twips(attr(size, "w")) || 612, height: twips(attr(size, "h")) || 792,
        margin: { top: Math.abs(margin("top", 72)), right: Math.max(0, margin("right", 72)), bottom: Math.abs(margin("bottom", 72)), left: Math.max(0, margin("left", 72)) + gutter },
        headerAt: margin("header", 36), footerAt: margin("footer", 36),
      };
      const textWidth = page.width - page.margin.left - page.margin.right;
      const cols = kid(sect, "cols");
      const count = Number(attr(cols, "num") ?? kids(cols, "col").length) || 1;
      const gap = twips(attr(cols, "space") ?? attr(kid(cols, "col"), "space") ?? "720");
      const width = count > 1 ? (textWidth - gap * (count - 1)) / count : textWidth;
      const grid = kid(sect, "docGrid");
      this.lineGrid = /lines/i.test(attr(grid, "type") ?? "") ? twips(attr(grid, "linePitch")) : 0;
      this.noteWidth = width;
      this.notePage = page;
      this.notes = new Map();

      const container = this.el("div", { width: px(width), position: "relative", display: "flow-root" });
      this.host.root.append(container);
      const flow: Flow = { part: main, container, width, page, story: "body", fresh: true };
      await this.blocks(section.nodes, flow);
      if (index === sections.length - 1 && this.endnoteIds.length > 0) await this.endnoteList(flow);

      // Headers and footers carry over from the section before unless replaced.
      const refs = { header: { ...furniture.header }, footer: { ...furniture.footer } };
      const rels = await this.pkg.rels(main);
      for (const ref of kids(sect)) {
        const kind = ref.localName === "headerReference" ? "header" : ref.localName === "footerReference" ? "footer" : null;
        const target = rels.get(attr(ref, "id") ?? "")?.target;
        if (kind && target) refs[kind][attr(ref, "type") ?? "default"] = target;
      }
      furniture = refs;
      const titlePage = isOn(kid(sect, "titlePg"));
      const build = async (kind: "header" | "footer"): Promise<PageFurniture> => {
        const set: PageFurniture = {};
        for (const type of ["default", "first", "even"] as const) {
          const part = refs[kind][type];
          if (!part || (type === "first" && !titlePage) || (type === "even" && !this.evenOdd)) continue;
          const root = (await this.pkg.xml(part))?.documentElement;
          const box = this.el("div", { width: px(textWidth), position: "relative", display: "flow-root" });
          this.host.root.append(box);
          if (root) await this.blocks([...root.children], { part, container: box, width: textWidth, page, story: "furniture" });
          set[type] = box;
        }
        return set;
      };
      const header = await build("header");
      const footer = await build("footer");
      const borders = this.pageBorders(kid(sect, "pgBorders"), page);
      if (borders) {
        for (const type of ["default", "first", "even"] as const) {
          if (type !== "default" && !header[type]) continue;
          if (!header[type]) this.host.root.append((header[type] = this.el("div", { width: px(textWidth), position: "relative" })));
          header[type]!.append(borders.cloneNode(true));
        }
        if (titlePage && !header.first) this.host.root.append((header.first = this.el("div", { position: "relative" }, borders.cloneNode(true))));
      }

      const type = attr(kid(sect, "type"), "val") ?? "nextPage";
      const numbers = kid(sect, "pgNumType");
      const start = attr(numbers, "start");
      parts.push({
        kind: "flow", page, body: container, header, footer, titlePage, continuous: index > 0 && type === "continuous",
        columns: count > 1 ? { count, gap, line: /^(1|true|on)$/.test(attr(cols, "sep") ?? "") } : undefined,
        notes: this.notes, pageNumberStart: start !== null ? Number(start) : undefined,
        formatPageNumber: (n) => formatNumber(n, attr(numbers, "fmt")),
      });
    }

    await imagesReady(this.doc);
    await this.host.fonts.prepare(this.host.root);
    this.fitTables();
    this.placeTabs();
    this.turnCells();
    this.movePageFloats();
    const props = await this.pkg.xml("docProps/core.xml");
    return writePdf(this.host, parts, { title: find(props, "title")?.textContent?.trim() || title });
  }

  // -------------------------------------------------------------------------
  // Blocks
  // -------------------------------------------------------------------------

  private async blocks(nodes: Iterable<Element>, flow: Flow): Promise<void> {
    const list = [...nodes];
    for (let i = 0; i < list.length; i++) {
      const node = list[i];
      switch (node.localName) {
        case "p": {
          const frame = this.textFrame(node);
          if (!frame || flow.framed) {
            await this.paragraph(node, flow);
            break;
          }
          // Neighbours with the same settings share one frame.
          const same = [node];
          while (list[i + 1]?.localName === "p" && this.textFrame(list[i + 1])?.key === frame.key) same.push(list[++i]);
          await this.frame(same, frame.node, flow);
          break;
        }
        case "tbl": await this.table(node, flow); break;
        case "sdt": await this.blocks(kids(kid(node, "sdtContent")), flow); break;
        case "customXml": case "ins": case "moveTo": case "smartTag": await this.blocks(node.children, flow); break;
        case "bookmarkStart": this.pendingAnchors.push(attr(node, "name") ?? ""); break;
      }
    }
  }

  /** Old-style frame (w:framePr) that takes a paragraph out of the text. Dropped capitals are handled on their own. */
  private textFrame(p: Element): { node: Element; key: string } | null {
    const node = kid(p, "pPr", "framePr");
    if (!node || /^(drop|margin)$/.test(attr(node, "dropCap") ?? "")) return null;
    return { node, key: [...node.attributes].map((a) => a.name + a.value).sort().join("|") };
  }

  private async frame(paragraphs: Element[], frame: Element, flow: Flow): Promise<void> {
    const size = (name: string) => twips(attr(frame, name));
    const w = size("w");
    const box = this.el("div", { width: w ? px(w) : "max-content", maxWidth: px(flow.width), minHeight: size("h") ? px(size("h")) : "", textAlign: "start", display: "flow-root" });
    await this.blocks(paragraphs, { ...flow, container: box, width: w || flow.width, prev: null, breakBefore: undefined, fresh: undefined, dropCap: undefined, framed: true, story: flow.story === "body" ? "note" : flow.story });
    if (!box.hasChildNodes()) return;
    const { page } = flow;
    const m = page.margin;
    const alignX = attr(frame, "xAlign") ?? "";
    const alignY = attr(frame, "yAlign") ?? "";
    const end = (align: string) => /right|outside|bottom/.test(align);
    const host = this.el("div", { position: "relative" });
    const fromPage = attr(frame, "hAnchor") === "page";
    const vertical = attr(frame, "vAnchor") ?? "page";
    if (/^(page|margin)$/.test(vertical)) {
      const area = this.el("div", { position: "absolute", left: "0", top: "0", display: "flex", width: px(fromPage ? page.width : page.width - m.left - m.right), height: px(vertical === "page" ? page.height : page.height - m.top - m.bottom), justifyContent: alignX === "center" ? "center" : end(alignX) ? "flex-end" : "flex-start", alignItems: alignY === "center" ? "center" : end(alignY) ? "flex-end" : "flex-start" }, box);
      area.dataset.pageObject = "front";
      area.dataset.x = String((fromPage ? 0 : m.left) + (alignX ? 0 : size("x")));
      area.dataset.y = String((vertical === "page" ? 0 : m.top) + (alignY ? 0 : size("y")));
      host.append(area);
    } else {
      const gap = size("hSpace");
      const left = size("x") - (fromPage ? m.left : 0);
      const wide = alignX === "center" || (!w && !alignX) || (w || 0) > flow.width * 0.85 || /^(none|notBeside)$/.test(attr(frame, "wrap") ?? "");
      if (wide) Object.assign(box.style, { marginLeft: alignX === "center" || end(alignX) ? "auto" : px(alignX ? 0 : left), marginRight: alignX === "center" ? "auto" : "" });
      else if (end(alignX)) Object.assign(box.style, { cssFloat: "right", marginLeft: px(gap) });
      else Object.assign(box.style, { cssFloat: "left", marginLeft: px(alignX ? 0 : left), marginRight: px(gap) });
      box.style.marginTop = px(Math.max(0, size("y")));
      box.style.marginBottom = px(size("vSpace"));
      host.append(box);
    }
    flow.container.append(host);
  }

  private lineHeight(font: string | undefined, size: number, para: ParaProps): string {
    const natural = naturalLineHeight(font);
    const rule = para.lineRule ?? "auto";
    if (rule === "exact") return px(para.line ?? size * natural);
    if (rule === "atLeast") return px(Math.max(para.line ?? 0, size * natural));
    if (this.lineGrid && para.snapToGrid !== false) return px(Math.ceil((size * natural) / this.lineGrid - 0.05) * this.lineGrid * (para.line ?? 1));
    return String(Math.round(natural * (para.line ?? 1) * 10000) / 10000);
  }

  private paraCss(b: Border | null | undefined): string {
    return b ? `${px(b.width)} ${b.style} ${b.color}` : "none";
  }

  private async paragraph(p: Element, flow: Flow): Promise<void> {
    const pPr = kid(p, "pPr");
    const { styles } = this;
    const styleId = attr(kid(pPr, "pStyle"), "val") ?? styles.defaultParagraph;
    const style = styles.paragraph(styleId);
    const own = styles.para(pPr);
    let para = styles.mergePara(styles.defaults.para, flow.table?.para);
    para = styles.mergePara(para, style.para);
    const tableRun = flow.table?.run;
    let styleRun = style.run;
    if (flow.table && styleId === styles.defaultParagraph) {
      // Settings of the Normal style that only repeat the document defaults give way to the table style.
      const base = styles.defaults.run;
      if (tableRun?.size && (!this.tableStyleLoses || style.run.size === base.size)) styleRun = { ...styleRun, size: undefined };
      if (tableRun?.color && style.run.color === base.color) styleRun = { ...styleRun, color: undefined };
      if (flow.table.para?.align && !this.tableStyleLoses) para = { ...para, align: flow.table.para.align };
    }
    if (own.numId !== undefined && own.numId !== "0") para = styles.mergePara(para, styles.levelPara(own.numId, own.level ?? para.level ?? 0));
    else if (own.numId === "0") para = { ...para, left: styles.defaults.para.left ?? 0, first: 0 };
    para = styles.mergePara(para, own);
    const markProps = styles.run(kid(pPr, "rPr"));
    const mark = styles.resolveRun([tableRun, styleRun, styles.character(attr(kid(pPr, "rPr", "rStyle"), "val") ?? undefined)], markProps);
    const hasContent = findAll(p, "r").length > 0 || find(p, "oMath") !== undefined;
    if (mark.hidden && !hasContent) return;

    const rtl = para.rtl ?? false;
    const element = this.el("div", { position: "relative" });
    element.dataset.p = para.widow === false ? "loose" : "";
    if (rtl) element.dir = "rtl";
    const align = para.align ?? "left";
    element.style.textAlign = align === "center" ? "center" : align === "right" || align === "end" ? "end" : /both|distribute|kashida/i.test(align) ? "justify" : "start";

    // Dropped capitals are separate paragraphs that sit inside the next one.
    const frame = kid(pPr, "framePr");
    if (frame && attr(frame, "dropCap") && attr(frame, "dropCap") !== "none") {
      const cap = this.el("div", { float: rtl ? "right" : "left", marginInlineEnd: px(twips(attr(frame, "hSpace")) || 3) });
      await this.inlines(p, cap, { ...para, lineRule: "exact", line: mark.size ?? 11 }, styleRun, flow);
      const size = Math.max(...findAll(p, "sz").map((s) => Number(attr(s, "val")) / 2), 12);
      flow.dropCap = { element: cap, size, font: mark.font, lines: Number(attr(frame, "lines")) || 3 };
      return;
    }

    // --- list label ---
    const numbered = para.numId !== undefined && para.numId !== "0";
    const label = numbered ? styles.nextLabel(para.numId!, para.level ?? 0) : null;
    const target = element;
    const left = para.left ?? 0;
    const first = para.first ?? 0;
    const { dropCap } = flow;
    flow.dropCap = undefined;
    if (dropCap) element.append(dropCap.element);
    let tabCount = 0;
    if (label && label.text) {
      const run = styles.resolveRun([tableRun, styleRun], { ...markProps, underline: undefined, ...label.run });
      const text = fromSymbolFont(label.text, run.font);
      const span = this.runSpan(run, para, flow, isSymbolFont(run.font) ? "Arial" : undefined);
      span.append(/[\ue000-\uf8ff]/.test(text) ? "\u2022" : text);
      if (label.align === "right" || label.align === "center") {
        // The number ends (or is centred) at the indent, so digits line up.
        span.style.display = "inline-block";
        span.style.textIndent = "0";
        span.dataset.pull = label.align;
      }
      target.append(span);
      if (label.suffix === "tab") {
        target.append(this.tabSpan());
        tabCount++;
      } else if (label.suffix === "space") target.append(" ");
    }

    // --- content, split where the page breaks ---
    const pieces: HTMLElement[] = [element];
    const breaks: ("page" | "column" | null)[] = [flow.breakBefore ?? (para.pageBreakBefore && !flow.fresh ? "page" : null)];
    flow.breakBefore = undefined;
    let piece = element;
    const state: InlineState = {
      tabs: tabCount, minSize: Infinity, font: undefined, contents: /^toc \d|^table of (figures|contents)/i.test(styles.name(styleId)),
      newPage: (kind) => {
        piece = element.cloneNode(false) as HTMLElement;
        pieces.push(piece);
        breaks.push(kind);
        return piece;
      },
    };
    await this.inlines(p, element, para, styleRun, flow, state);

    // A break at the very end moves the next block, not an empty line.
    if (pieces.length > 1 && !pieces[pieces.length - 1].hasChildNodes()) {
      flow.breakBefore = breaks.pop() ?? undefined;
      pieces.pop();
      if (pieces.length === 1 && !element.hasChildNodes() && !para.borders) {
        this.placeAnchors(flow);
        if (breaks[0]) flow.breakBefore = breaks[0];
        return;
      }
    }

    const size = Number.isFinite(state.minSize) ? state.minSize : (mark.size ?? 11);
    const font = state.font ?? mark.font;
    const multiple = (para.lineRule ?? "auto") === "auto" && !this.lineGrid ? (para.line ?? 1) : 1;
    // Word puts the extra line spacing below the text; CSS splits it above and below.
    const shift = multiple > 1 ? ((multiple - 1) * size * naturalLineHeight(font)) / 2 : 0;

    if (dropCap) {
      // The letter stands on the baseline of the last line it spans.
      const line = parseFloat(this.lineHeight(font, size, para)) * (/px$/.test(this.lineHeight(font, size, para)) ? 1 / PX : size);
      const natural = size * naturalLineHeight(font);
      const baseline = (dropCap.lines - 1) * line + (line - natural) / 2 + size * fontAscent(font);
      const box = 2 * (baseline - dropCap.size * fontAscent(dropCap.font)) + dropCap.size * naturalLineHeight(dropCap.font);
      Object.assign(dropCap.element.style, { height: px(dropCap.lines * line - 1), lineHeight: px(Math.max(0, box)), textIndent: "0" });
    }

    const { prev } = flow;
    const contextual = Boolean(para.contextual && prev && prev.styleId === styleId);
    let before = para.autoBefore ? (prev ? 14 : 0) : (para.before ?? 0);
    const after = para.autoAfter ? 14 : (para.after ?? 0);
    if (contextual) before = 0;
    let gap = prev ? prev.after : 0;
    const lead = prev?.lead ?? 0;
    if (prev?.contextual && prev.styleId === styleId) gap = 0;
    const ownBefore = before;
    if (!this.addSpacing || (para.autoBefore && prev?.auto)) before = Math.max(0, before - gap);

    const borders = para.borders ?? {};
    const sides = { top: borders.top, bottom: borders.bottom, left: borders.left, right: borders.right };
    const boxed = Object.values(sides).some(Boolean);
    const shade = para.shade ?? undefined;
    const boxKey = boxed || shade ? JSON.stringify([sides, shade, left, para.right]) : "";
    const dark = shade ? isDark(shade) : flow.dark;

    const broken = breaks.findLastIndex(Boolean);
    if (broken >= 0 || !flow.pageStart) flow.pageStart = pieces[Math.max(0, broken)];
    pieces.forEach((node, i) => {
      const s = node.style;
      s.fontFamily = fontStack(font);
      s.fontSize = px(size);
      s.lineHeight = this.lineHeight(font, size, para);
      if (dark) s.color = "#fff";
      // Borders and shading start where a hanging first line starts.
      const hang = boxed || shade ? Math.max(0, -first) : 0;
      const start = left - hang - (sides[rtl ? "right" : "left"]?.space ?? 0) - (sides[rtl ? "right" : "left"]?.width ?? 0);
      const end = (para.right ?? 0) - (sides[rtl ? "left" : "right"]?.space ?? 0) - (sides[rtl ? "left" : "right"]?.width ?? 0);
      s.marginInlineStart = px(start);
      s.marginInlineEnd = px(end);
      if (first && i === 0) s.textIndent = px(first);
      const newPage = i === 0 && breaks[0] && para.pageBreakBefore;
      if (i === 0) s.marginTop = px(gap + (newPage ? ownBefore : before) + lead - shift);
      if (newPage) node.dataset.lead = String((ownBefore - shift) * PX);
      if (shade) s.backgroundColor = shade;
      if (hang) s.paddingInlineStart = px(hang);
      if (boxed) {
        s.borderLeft = this.paraCss(sides.left);
        s.borderRight = this.paraCss(sides.right);
        s.borderTop = this.paraCss(sides.top);
        s.borderBottom = this.paraCss(sides.bottom);
        s.paddingLeft = px((sides.left?.space ?? 0) + (rtl ? 0 : hang));
        s.paddingRight = px((sides.right?.space ?? 0) + (rtl ? hang : 0));
        s.paddingTop = px(sides.top?.space ?? 0);
        s.paddingBottom = px(sides.bottom?.space ?? 0);
      }
      // Lines that hold nothing visible still take their height.
      if (!node.textContent && !node.querySelector("img, [data-object]")) node.append(this.el("span", null, "\u200b"));
      const kind = breaks[i];
      if (kind) node.dataset.break = kind === "column" ? "column" : "";
      flow.container.append(node);
    });
    // Neighbours with the same border or background form one box.
    if (boxKey && prev?.boxKey === boxKey && !breaks[0]) {
      const space = gap + before + lead - shift;
      element.style.marginTop = "0";
      element.style.borderTop = this.paraCss(borders.between);
      element.style.paddingTop = px(Math.max(0, borders.between ? borders.between.space : 0));
      prev.element.style.borderBottom = "none";
      prev.element.style.paddingBottom = px(Math.max(0, space));
    }

    if (para.keepNext) pieces[pieces.length - 1].dataset.keepNext = "";
    if (para.keepLines) pieces.forEach((n) => (n.dataset.keep = ""));
    const heading = para.outline ?? (/^heading (\d)/i.test(styles.name(styleId)) ? Number(RegExp.$1) - 1 : undefined);
    if (heading !== undefined && heading < 9 && flow.story === "body" && element.textContent?.trim()) {
      element.dataset.heading = String(heading + 1);
    }
    if (this.pendingAnchors.length > 0) {
      element.dataset.anchor = this.pendingAnchors.join("\n");
      this.pendingAnchors = [];
    }
    if (state.tabs > 0 || element.querySelector("[data-pull]")) {
      for (const node of pieces) this.tabs.push({ element: node, stops: para.tabs?.filter((t) => t.type !== "clear") ?? [], left, hanging: first < 0, width: flow.width, rtl });
    }
    if (element.textContent?.trim() || element.querySelector("img, [data-object]")) flow.fresh = false;
    if (breaks.some(Boolean)) flow.fresh = false;
    flow.prev = { after, lead: shift, styleId, contextual: para.contextual ?? false, element: pieces[pieces.length - 1], boxKey, auto: para.autoAfter ?? false };
    flow.container.style.paddingBottom = px(Math.max(0, after + shift));
  }

  private placeAnchors(flow: Flow) {
    if (this.pendingAnchors.length === 0) return;
    const mark = this.el("div");
    mark.dataset.anchor = this.pendingAnchors.join("\n");
    this.pendingAnchors = [];
    flow.container.append(mark);
  }

  // -------------------------------------------------------------------------
  // Text
  // -------------------------------------------------------------------------

  private runSpan(run: RunProps, para: ParaProps, flow: Flow, font?: string): HTMLElement {
    const complex = run.rtl;
    const size = (complex ? run.csSize : undefined) ?? run.size ?? 11;
    const family = font ?? (complex ? (run.csFont ?? run.font) : run.font);
    const small = run.vert === "superscript" || run.vert === "subscript";
    const style: Style = { fontFamily: fontStack(family), fontSize: px(small ? size * 0.65 : size) };
    if (complex ? run.csBold : run.bold) style.fontWeight = "700";
    if (complex ? run.csItalic : run.italic) style.fontStyle = "italic";
    if (run.color && run.color !== "auto") style.color = run.color;
    else if (run.shade && run.shade !== "none" && isDark(run.shade)) style.color = "#fff";
    const lines: string[] = [];
    if (run.underline && run.underline !== "none") lines.push("underline");
    if (run.strike) lines.push("line-through");
    if (lines.length > 0) {
      style.textDecorationLine = lines.join(" ");
      style.textDecorationStyle = !run.underline ? "solid" : /double/i.test(run.underline) ? "double" : /dash/i.test(run.underline) ? "dashed" : /dot/i.test(run.underline) ? "dotted" : "solid";
      if (run.underlineColor) style.textDecorationColor = run.underlineColor;
    }
    const background = run.highlight && run.highlight !== "none" ? run.highlight : run.shade && run.shade !== "none" ? run.shade : undefined;
    if (background) style.backgroundColor = background;
    if (run.border) style.border = this.paraCss(run.border);
    const spacing = (run.spacing ?? 0) + (run.scale && run.scale !== 1 ? (run.scale - 1) * size * 0.5 : 0);
    if (spacing) style.letterSpacing = px(spacing);
    if (small) {
      style.verticalAlign = px(run.vert === "superscript" ? size * 0.34 : -size * 0.14);
      style.lineHeight = "0";
    } else {
      if ((para.lineRule ?? "auto") !== "exact") style.lineHeight = this.lineHeight(family, size, para);
      if (run.raise) style.verticalAlign = px(run.raise);
    }
    // Word only tightens letter pairs when the file asks for it.
    if (run.kern && size >= run.kern) style.fontKerning = "normal";
    void flow;
    return this.el("span", style);
  }

  private tabSpan(stop?: { at: string; leader?: string }): HTMLElement {
    const span = this.el("span", { display: "inline-block", width: "0", textIndent: "0", textAlign: "end", whiteSpace: "pre", verticalAlign: "baseline" }, "\u200b");
    span.dataset.tab = stop?.at ?? "";
    if (stop?.leader) span.dataset.leader = stop.leader;
    return span;
  }

  private async inlines(parent: Element, target: HTMLElement, para: ParaProps, styleRun: RunProps, flow: Flow, state?: InlineState): Promise<void> {
    const s: InlineState = state ?? { tabs: 0, minSize: Infinity, font: undefined, newPage: () => target };
    s.target ??= target;
    for (const node of parent.children) {
      switch (node.localName) {
        case "r": await this.run(node, para, styleRun, flow, s); break;
        case "hyperlink": {
          const rel = attr(node, "id") ? (await this.pkg.rels(flow.part)).get(attr(node, "id")!) : undefined;
          const anchor = attr(node, "anchor");
          const outer = s.href;
          s.href = rel ? rel.target + (anchor ? `#${anchor}` : "") : anchor ? `#${anchor}` : undefined;
          await this.inlines(node, target, para, styleRun, flow, s);
          s.href = outer;
          break;
        }
        case "fldSimple": {
          const instruction = attr(node, "instr") ?? "";
          const live = pageField(instruction);
          if (live) {
            const run = kid(node, "r");
            this.liveField(live, run, para, styleRun, flow, s);
          } else await this.inlines(node, target, para, styleRun, flow, s);
          break;
        }
        case "sdt": await this.inlines(kid(node, "sdtContent") ?? node, target, para, styleRun, flow, s); break;
        case "ins": case "moveTo": case "smartTag": case "customXml": case "dir": case "bdo": await this.inlines(node, target, para, styleRun, flow, s); break;
        case "bookmarkStart": this.pendingAnchors.push(attr(node, "name") ?? ""); break;
        case "oMathPara": case "oMath": {
          const size = styleRun.size ?? this.styles.defaults.run.size ?? 11;
          const holder = this.el("span", { fontFamily: fontStack("Cambria"), fontSize: px(size), lineHeight: "1.2", ...(node.localName === "oMathPara" ? { display: "block", textAlign: "center", textIndent: "0" } : {}) });
          holder.append(...findMath(node).map((m) => this.math(m)));
          s.target!.append(holder);
          break;
        }
      }
    }
  }

  private liveField(name: string, run: Element | undefined, para: ParaProps, styleRun: RunProps, flow: Flow, s: InlineState) {
    const props = this.styles.resolveRun([flow.table?.run, styleRun, this.styles.character(attr(kid(run, "rPr", "rStyle"), "val") ?? undefined)], this.styles.run(kid(run, "rPr")));
    const span = this.runSpan(props, para, flow);
    span.dataset.field = name;
    span.textContent = "1";
    s.minSize = Math.min(s.minSize, props.size ?? 11);
    s.font ??= props.font;
    s.target!.append(span);
  }

  private async run(r: Element, para: ParaProps, styleRun: RunProps, flow: Flow, s: InlineState): Promise<void> {
    const rPr = kid(r, "rPr");
    const character = attr(kid(rPr, "rStyle"), "val") ?? undefined;
    // Word shows links in a table of contents without the blue underline.
    const plain = s.contents && /^hyperlink$/i.test(this.styles.name(character));
    const run = this.styles.resolveRun([flow.table?.run, styleRun, plain ? undefined : this.styles.character(character)], this.styles.run(rPr));
    if (run.hidden) return;
    let span: HTMLElement | null = null;
    const open = () => {
      if (span) return span;
      span = this.runSpan(run, para, flow);
      const field = [...this.fields].reverse().find((f) => f.href);
      const href = s.href ?? field?.href;
      if (href) span.dataset.href = href;
      s.target!.append(span);
      return span;
    };
    const write = (text: string) => {
      if (!text) return;
      const size = (run.rtl ? run.csSize : undefined) ?? run.size ?? 11;
      s.minSize = Math.min(s.minSize, size);
      s.font ??= run.font;
      const shown = fromSymbolFont(text, run.font);
      const node = open();
      if (run.caps) node.append(shown.toUpperCase());
      else if (run.smallCaps) {
        for (const part of shown.match(/[\p{Ll}]+|[^\p{Ll}]+/gu) ?? []) node.append(/\p{Ll}/u.test(part) ? this.el("span", { fontSize: "0.8em" }, part.toUpperCase()) : part);
      } else node.append(shown);
    };

    for (const node of r.children) {
      const name = node.localName;
      if (name === "fldChar") {
        const type = attr(node, "fldCharType");
        if (type === "begin") {
          const field: Field = { instruction: "", showing: false, replaced: false };
          this.fields.push(field);
          const box = kid(node, "ffData", "checkBox");
          if (box) {
            write(isOn(kid(box, "checked") ?? kid(box, "default")) ? "\u2612" : "\u2610");
            field.replaced = true;
          }
        } else if (type === "separate") {
          const field = this.fields[this.fields.length - 1];
          if (field) {
            field.showing = true;
            const live = pageField(field.instruction);
            if (live && !field.replaced) {
              this.liveField(live, r, para, styleRun, flow, s);
              field.replaced = true;
            }
            const link = field.instruction.match(/^\s*HYPERLINK\s+(?:"([^"]*)")?\s*(?:\\l\s+"([^"]*)")?/i);
            if (link) field.href = link[2] ? `${link[1] ?? ""}#${link[2]}` : link[1];
          }
        } else if (type === "end") {
          const field = this.fields.pop();
          const live = field && !field.showing && !field.replaced && pageField(field.instruction);
          if (live) this.liveField(live, r, para, styleRun, flow, s);
        }
        continue;
      }
      if (name === "instrText") {
        const field = this.fields[this.fields.length - 1];
        if (field) field.instruction += node.textContent;
        continue;
      }
      if (this.fields.some((f) => !f.showing || f.replaced)) continue;
      switch (name) {
        case "t": write(node.textContent ?? ""); break;
        case "noBreakHyphen": write("\u2011"); break;
        case "softHyphen": write("\u00ad"); break;
        case "sym": write(fromSymbolFont(String.fromCodePoint(parseInt(attr(node, "char") ?? "2022", 16)), attr(node, "font") ?? "Symbol")); break;
        case "tab":
          open().append(this.tabSpan());
          s.tabs++;
          break;
        case "ptab":
          open().append(this.tabSpan({ at: attr(node, "alignment") ?? "left", leader: attr(node, "leader") ?? undefined }));
          s.tabs++;
          break;
        case "cr": open().append(this.el("br")); break;
        case "br": {
          const type = attr(node, "type");
          if ((type === "page" || type === "column") && flow.story === "body" && flow.container.closest("td") === null) {
            s.target = s.newPage(type);
            span = null;
          } else if (type !== "page" && type !== "column") {
            const br = this.el("br");
            open().append(br);
            if (attr(node, "clear") === "all" || attr(node, "clear") === "left") br.style.clear = "both";
            s.minSize = Math.min(s.minSize, run.size ?? 11);
          }
          break;
        }
        case "footnoteReference": case "endnoteReference": await this.noteReference(name.startsWith("foot") ? "footnote" : "endnote", node, run, para, flow, s); break;
        case "footnoteRef": case "endnoteRef": write(flow.noteLabel ?? ""); break;
        case "drawing": case "pict": case "object": case "AlternateContent": await this.object(node, para, flow, s); break;
        case "ruby": for (const base of findAll(kid(node, "rubyBase"), "t")) write(base.textContent ?? ""); break;
      }
    }
  }

  private async noteReference(kind: "footnote" | "endnote", node: Element, run: RunProps, para: ParaProps, flow: Flow, s: InlineState) {
    const id = attr(node, "id") ?? "";
    const source = this[kind === "footnote" ? "footnotes" : "endnotes"].get(id);
    let label: string;
    if (kind === "footnote") {
      label = String(++this.footnoteCount);
      if (source && flow.story === "body") {
        const box = this.el("div", { width: px(this.noteWidth), position: "relative", display: "flow-root" });
        this.host.root.append(box);
        // Notes are separate stories: keep the running fields and anchors of the body apart.
        const fields = this.fields;
        this.fields = [];
        await this.blocks(source.children, { part: this.notesPart.footnote, container: box, width: this.noteWidth, page: this.notePage, story: "note", noteLabel: label });
        this.fields = fields;
        this.notes.set(id, box);
      }
    } else {
      this.endnoteIds.push(id);
      label = formatNumber(this.endnoteIds.length, "lowerRoman");
    }
    const span = this.runSpan({ ...run, vert: run.vert ?? "superscript" }, para, flow);
    span.append(attr(node, "customMarkFollows") ? "" : label);
    if (kind === "footnote" && this.notes.has(id)) span.dataset.note = id;
    s.target!.append(span);
  }

  private async endnoteList(flow: Flow) {
    flow.container.append(this.el("div", { width: px(144), borderTop: `${px(0.5)} solid #000`, marginTop: px(12), marginBottom: px(4) }));
    flow.prev = null;
    for (const [i, id] of this.endnoteIds.entries()) {
      const source = this.endnotes.get(id);
      if (source) await this.blocks(source.children, { ...flow, part: this.notesPart.endnote, story: "note", noteLabel: formatNumber(i + 1, "lowerRoman"), prev: null });
    }
  }

  // -------------------------------------------------------------------------
  // Tables
  // -------------------------------------------------------------------------

  private async table(tbl: Element, flow: Flow): Promise<void> {
    const { styles } = this;
    const tblPr = kid(tbl, "tblPr");
    const chain = styles.tableChain(attr(kid(tblPr, "tblStyle"), "val") ?? undefined);
    const look = kid(tblPr, "tblLook");
    const mask = parseInt(attr(look, "val") ?? "04A0", 16);
    const flag = (name: string, bit: number) => (attr(look, name) !== null ? /^(1|true|on)$/.test(attr(look, name)!) : (mask & bit) !== 0);
    const on = { firstRow: flag("firstRow", 0x20), lastRow: flag("lastRow", 0x40), firstCol: flag("firstColumn", 0x80), lastCol: flag("lastColumn", 0x100), bandH: !flag("noHBand", 0x200), bandV: !flag("noVBand", 0x400) };
    const setting = (name: string) => {
      const direct = kid(tblPr, name);
      if (direct) return direct;
      for (let i = chain.length - 1; i >= 0; i--) {
        const found = kid(chain[i], "tblPr", name);
        if (found) return found;
      }
      return undefined;
    };
    const tableBorders: Borders = {};
    let padding: Required<NonNullable<CellProps["padding"]>> = { top: 0, bottom: 0, left: 5.4, right: 5.4 };
    for (const source of [...chain.map((c) => kid(c, "tblPr")), tblPr]) {
      Object.assign(tableBorders, styles.borders(kid(source, "tblBorders")));
      padding = { ...padding, ...styles.cell(source).padding };
    }
    const wholeRun = chain.map((c) => styles.run(kid(c, "rPr"))).reduce((a, b) => ({ ...a, ...b }), {} as RunProps);
    const wholePara = chain.map((c) => styles.para(kid(c, "pPr"))).reduce((a, b) => styles.mergePara(a, b), {} as ParaProps);
    const wholeCell = chain.map((c) => styles.cell(kid(c, "tcPr"))).reduce((a, b) => ({ ...a, shade: b.shade === undefined ? a.shade : b.shade, align: b.align ?? a.align }), {} as CellProps);
    interface Condition { cell: CellProps; run: RunProps; para: ParaProps }
    const conditions = new Map<string, Condition>();
    for (const c of chain)
      for (const cond of kids(c, "tblStylePr")) {
        const type = attr(cond, "type") ?? "";
        const next = { cell: styles.cell(kid(cond, "tcPr")), run: styles.run(kid(cond, "rPr")), para: styles.para(kid(cond, "pPr")) };
        const last = conditions.get(type);
        conditions.set(type, last ? { cell: { ...last.cell, ...clean(next.cell), borders: { ...last.cell.borders, ...next.cell.borders } }, run: { ...last.run, ...clean(next.run) }, para: styles.mergePara(last.para, next.para) } : next);
      }
    const bandRows = Number(attr(setting("tblStyleRowBandSize"), "val")) || 1;
    const bandCols = Number(attr(setting("tblStyleColBandSize"), "val")) || 1;

    // --- grid ---
    interface Cell { tc: Element; tcPr?: Element; col: number; span: number; rowSpan: number; hidden: boolean }
    const rows: { tr: Element; trPr?: Element; cells: Cell[]; before: number }[] = [];
    const rowNodes = function* walk(parent: Element): Generator<Element> {
      for (const n of parent.children) {
        if (n.localName === "tr") yield n;
        else if (/^(sdt|sdtContent|ins|customXml|moveTo)$/.test(n.localName)) yield* walk(n);
      }
    };
    const cellNodes = function* walk(parent: Element): Generator<Element> {
      for (const n of parent.children) {
        if (n.localName === "tc") yield n;
        else if (/^(sdt|sdtContent|ins|customXml)$/.test(n.localName)) yield* walk(n);
      }
    };
    for (const tr of rowNodes(tbl)) {
      const trPr = kid(tr, "trPr");
      if (kid(trPr, "del")) continue;
      const before = Number(attr(kid(trPr, "gridBefore"), "val")) || 0;
      let col = before;
      const cells: Cell[] = [];
      for (const tc of cellNodes(tr)) {
        const tcPr = kid(tc, "tcPr");
        const span = Math.max(1, Number(attr(kid(tcPr, "gridSpan"), "val")) || 1);
        const merge = kid(tcPr, "vMerge");
        cells.push({ tc, tcPr, col, span, rowSpan: 1, hidden: merge !== undefined && attr(merge, "val") !== "restart" });
        col += span;
      }
      rows.push({ tr, trPr, cells, before });
    }
    if (rows.length === 0) return;
    rows.forEach((row, r) => {
      for (const cell of row.cells) {
        if (cell.hidden) {
          // A continuation without a start is an ordinary cell.
          const above = rows.slice(0, r).reverse().find((x) => x.cells.some((c) => c.col === cell.col && !c.hidden));
          if (!above) cell.hidden = false;
          continue;
        }
        if (!kid(cell.tcPr, "vMerge")) continue;
        while (rows[r + cell.rowSpan]?.cells.some((c) => c.col === cell.col && c.hidden)) cell.rowSpan++;
      }
    });
    const columns = Math.max(...rows.map((r) => r.before + r.cells.reduce((n, c) => n + c.span, 0)));
    let grid = kids(kid(tbl, "tblGrid"), "gridCol").map((c) => twips(attr(c, "w")));
    const cellWidth = (c: Cell) => (/^(dxa|)$/.test(attr(kid(c.tcPr, "tcW"), "type") ?? "") ? twips(attr(kid(c.tcPr, "tcW"), "w")) : 0);
    if (grid.length < columns || grid.some((w) => w <= 0)) {
      const full = rows.find((r) => r.cells.length === columns && r.cells.every((c) => cellWidth(c) > 0));
      grid = full ? full.cells.map(cellWidth) : Array.from({ length: columns }, (_, i) => grid[i] || 0);
    }
    grid = grid.slice(0, Math.max(columns, 1));
    let total = grid.reduce((a, b) => a + b, 0);
    const preferred = setting("tblW");
    const type = attr(preferred, "type");
    const wanted = type === "pct" ? (flow.width * (parseFloat(attr(preferred, "w") ?? "0") / (/%/.test(attr(preferred, "w") ?? "") ? 100 : 5000))) : type === "dxa" ? twips(attr(preferred, "w")) : 0;
    if (wanted > 0 && total > 0 && type === "pct") {
      grid = grid.map((w) => (w * wanted) / total);
      total = wanted;
    } else if (total === 0 && wanted > 0) {
      grid = grid.map(() => wanted / columns);
      total = wanted;
    }
    const unknown = total === 0;

    // --- box ---
    const fixed = attr(setting("tblLayout"), "type") === "fixed";
    const rtl = isOn(setting("bidiVisual"));
    const table = this.el("table", { tableLayout: unknown ? "auto" : "fixed", fontKerning: "none", lineHeight: "normal" });
    if (!unknown) table.style.width = px(total);
    else table.style.maxWidth = px(flow.width);
    if (rtl) table.dir = "rtl";
    if (!unknown) table.append(this.el("colgroup", null, ...grid.map((w) => this.el("col", { width: px(w) }))));
    if (!unknown && !fixed) this.growing.push({ table, limit: flow.width });
    const jc = attr(setting("jc"), "val") ?? "left";
    const indent = twips(attr(setting("tblInd"), "w"));
    // Older Word versions line the text up with the margin, not the border.
    const offset = indent - (this.modern || flow.container.closest("td") ? 0 : padding.left);
    const wrapper = this.el("div", { display: "flow-root" });
    const box = this.el("div", { width: "fit-content" }, table);
    if (jc === "center") box.style.marginInline = `calc((100% - ${px(total)}) / 2)`;
    else if (jc === "right" || jc === "end") box.style.marginInlineStart = `calc(100% - ${px(total)})`;
    else box.style.marginInlineStart = px(offset);
    wrapper.append(box);
    const position = kid(tblPr, "tblpPr");
    const gap = (flow.prev?.after ?? 0) + (flow.prev?.lead ?? 0);
    if (gap) wrapper.style.marginTop = px(gap);
    if (position && !unknown && total < flow.width * 0.72 && flow.story === "body") {
      // Text runs beside narrow positioned tables.
      const x = twips(attr(position, "tblpX"));
      const right = attr(position, "tblpXSpec") === "right" || x > flow.width / 2;
      Object.assign(wrapper.style, { float: right ? "right" : "left", marginRight: px(right ? 0 : 9), marginLeft: px(right ? 9 : 0), marginBottom: px(6) });
      box.style.marginInline = "0";
      if (!right && !this.modern) wrapper.style.marginLeft = px(-padding.left);
    }
    if (flow.breakBefore) {
      wrapper.dataset.break = flow.breakBefore === "column" ? "column" : "";
      flow.breakBefore = undefined;
    }
    this.placeAnchors(flow);
    flow.container.append(wrapper);
    flow.fresh = false;

    // --- cells ---
    const heads = rows.findIndex((r) => !isOn(kid(r.trPr, "tblHeader")));
    const headRows = heads === -1 ? 0 : heads;
    const thead = headRows > 0 ? this.el("thead") : null;
    const tbody = this.el("tbody");
    if (thead) table.append(thead);
    table.append(tbody);
    const firstBand = on.firstRow && conditions.has("firstRow") ? 1 : 0;
    for (const [r, row] of rows.entries()) {
      const tr = this.el("tr");
      const height = kid(row.trPr, "trHeight");
      const rowHeight = twips(attr(height, "val"));
      const exact = attr(height, "hRule") === "exact" && rowHeight > 0;
      if (rowHeight > 0) tr.style.height = px(rowHeight);
      if (isOn(kid(row.trPr, "cantSplit"))) tr.dataset.keep = "";
      else tr.dataset.split = "";
      if (row.before > 0) {
        const pad = this.el("td");
        (pad as HTMLTableCellElement).colSpan = row.before;
        tr.append(pad);
      }
      const lastRow = r === rows.length - 1;
      for (const cell of row.cells) {
        if (cell.hidden) continue;
        const lastCol = cell.col + cell.span >= columns;
        // Table style parts that apply here, weakest first, with the area each covers.
        const active: { name: string; edges: Record<"top" | "bottom" | "left" | "right", boolean> }[] = [];
        const use = (name: string, when: boolean, edges: [boolean, boolean, boolean, boolean]) => {
          if (when && conditions.has(name)) active.push({ name, edges: { top: edges[0], bottom: edges[1], left: edges[2], right: edges[3] } });
        };
        const isFirstRow = on.firstRow && r === 0;
        const isLastRow = on.lastRow && lastRow && rows.length > 1;
        const isFirstCol = on.firstCol && cell.col === 0;
        const isLastCol = on.lastCol && lastCol && columns > 1;
        const endRow = r + cell.rowSpan - 1;
        const bandCol = cell.col - (on.firstCol && conditions.has("firstCol") ? 1 : 0);
        if (on.bandV && !isFirstCol && !isLastCol && bandCol >= 0) use(Math.floor(bandCol / bandCols) % 2 === 0 ? "band1Vert" : "band2Vert", true, [r === 0, endRow === rows.length - 1, bandCol % bandCols === 0, (bandCol + cell.span) % bandCols === 0]);
        const band = r - firstBand;
        if (on.bandH && !isFirstRow && !isLastRow && band >= 0) use(Math.floor(band / bandRows) % 2 === 0 ? "band1Horz" : "band2Horz", true, [band % bandRows === 0, (band + cell.rowSpan) % bandRows === 0, cell.col === 0, lastCol]);
        use("firstCol", isFirstCol, [r === 0, endRow === rows.length - 1, true, true]);
        use("lastCol", isLastCol, [r === 0, endRow === rows.length - 1, true, true]);
        use("firstRow", isFirstRow, [true, true, cell.col === 0, lastCol]);
        use("lastRow", isLastRow, [true, true, cell.col === 0, lastCol]);
        use("nwCell", isFirstRow && isFirstCol, [true, true, true, true]);
        use("neCell", isFirstRow && isLastCol, [true, true, true, true]);
        use("swCell", isLastRow && isFirstCol, [true, true, true, true]);
        use("seCell", isLastRow && isLastCol, [true, true, true, true]);

        const direct = styles.cell(cell.tcPr);
        const edge = (side: "top" | "bottom" | "left" | "right"): Border | null | undefined => {
          const own = direct.borders?.[side];
          if (own !== undefined) return own;
          const inner = side === "top" || side === "bottom" ? "insideH" : "insideV";
          for (let i = active.length - 1; i >= 0; i--) {
            const b = conditions.get(active[i].name)!.cell.borders;
            const found = active[i].edges[side] ? b?.[side] : b?.[inner];
            if (found !== undefined) return found;
          }
          const outer = side === "top" ? r === 0 : side === "bottom" ? endRow === rows.length - 1 : side === "left" ? cell.col === 0 : lastCol;
          return tableBorders[outer ? side : inner];
        };
        let shade = wholeCell.shade;
        let vAlign = wholeCell.align;
        let run = wholeRun;
        let para = wholePara;
        for (const { name } of active) {
          const c = conditions.get(name)!;
          if (c.cell.shade !== undefined) shade = c.cell.shade;
          vAlign = c.cell.align ?? vAlign;
          run = { ...run, ...clean(c.run) };
          para = styles.mergePara(para, c.para);
        }
        if (direct.shade !== undefined) shade = direct.shade;
        vAlign = direct.align ?? vAlign;
        const pad = { ...padding, ...direct.padding };
        const td = this.el("td", {
          paddingTop: px(pad.top), paddingBottom: px(pad.bottom), paddingLeft: px(rtl ? pad.right : pad.left), paddingRight: px(rtl ? pad.left : pad.right),
          verticalAlign: vAlign === "center" ? "middle" : vAlign === "bottom" ? "bottom" : "top",
        }) as HTMLTableCellElement;
        if (cell.span > 1) td.colSpan = cell.span;
        if (cell.rowSpan > 1) td.rowSpan = cell.rowSpan;
        if (shade) td.style.backgroundColor = shade;
        for (const side of ["top", "bottom", "left", "right"] as const) {
          const b = edge(side);
          const css = side === "left" && rtl ? "borderRight" : side === "right" && rtl ? "borderLeft" : (`border${side[0].toUpperCase()}${side.slice(1)}` as "borderTop");
          if (b) {
            td.style[css] = this.paraCss(b);
            // Shared borders take half their width from the cell; Word draws them over the margin.
            const padName = css.replace("border", "padding") as "paddingLeft";
            if (/Left|Right/.test(css)) td.style[padName] = px(Math.max(0, parseFloat(td.style[padName]) / PX - b.width / 2));
          }
        }
        tr.append(td);
        const width = Math.max(10, grid.slice(cell.col, cell.col + cell.span).reduce((a, b) => a + b, 0) - pad.left - pad.right) || flow.width / columns;
        let container: HTMLElement = td;
        const direction = attr(kid(cell.tcPr, "textDirection"), "val") ?? "";
        const turned = /^(btLr|tbRl|tbRlV)$/.test(direction);
        if (turned) {
          container = this.el("div", { position: "absolute", width: "max-content" });
          td.append(container);
          td.style.position = "relative";
          this.turned.push({ cell: td, box: container, angle: direction === "btLr" ? 270 : 90, height: rowHeight });
        } else if (exact) {
          container = this.el("div", { height: px(Math.max(1, rowHeight - pad.top - pad.bottom)), overflow: "hidden" });
          container.dataset.clip = "";
          td.append(container);
        }
        const inner = this.el("div", { display: "flow-root", overflowWrap: fixed || unknown ? "break-word" : "normal" });
        container.append(inner);
        await this.blocks(cell.tc.children, { ...flow, container: inner, width: turned ? 400 : width, prev: null, table: { run, para }, dark: shade ? isDark(shade) : flow.dark, breakBefore: undefined, fresh: undefined, dropCap: undefined });
      }
      (r < headRows && thead ? thead : tbody).append(tr);
    }
    flow.prev = { after: 0, lead: 0, styleId: "", contextual: false, element: wrapper, boxKey: "", auto: false };
    flow.container.style.paddingBottom = "0";
  }

  // -------------------------------------------------------------------------
  // Pictures, shapes and text boxes
  // -------------------------------------------------------------------------

  private scheme = (name: string) => this.theme.colors[themeName(name)];
  private drawingContext = (flow: Flow): DrawingContext => ({ pkg: this.pkg, part: flow.part, scheme: this.scheme, theme: this.theme });

  private async object(node: Element, para: ParaProps, flow: Flow, s: InlineState): Promise<void> {
    if (node.localName === "AlternateContent") {
      const choice = kids(node, "Choice").find((c) => find(c, "wsp") || find(c, "wgp") || find(c, "wpc") || find(c, "pic") || find(c, "chart"));
      const source = choice ?? kid(node, "Fallback");
      for (const child of kids(source)) await this.object(child, para, flow, s);
      return;
    }
    if (node.localName === "drawing") {
      const holder = kid(node, "inline") ?? kid(node, "anchor");
      if (!holder) return;
      const w = emu(attr(kid(holder, "extent"), "cx"));
      const h = emu(attr(kid(holder, "extent"), "cy"));
      const data = kid(holder, "graphic", "graphicData");
      if (!data || w <= 0 || h < 0) return;
      const content = await this.graphic(data, w, h, flow);
      if (!content) return;
      const link = attr(kid(holder, "docPr", "hlinkClick"), "id");
      const href = link ? (await this.pkg.rels(flow.part)).get(link)?.target : s.href;
      if (href) content.dataset.href = href;
      if (holder.localName === "inline") this.placeInline(content, w, h, flow, s);
      else this.placeAnchored(content, w, h, anchorOf(holder), para, flow, s);
      return;
    }
    // VML, from older files: pict and object.
    for (const shape of node.children) await this.vml(shape, para, flow, s);
  }

  private placeInline(content: HTMLElement, w: number, h: number, flow: Flow, s: InlineState) {
    // A picture wider than the column is shrunk, never cut off.
    const limitH = flow.page.height - flow.page.margin.top - flow.page.margin.bottom;
    const scale = Math.min(1, flow.width / w, flow.story === "body" ? limitH / Math.max(h, 1) : 1);
    if (scale < 0.999 && content.tagName === "IMG") Object.assign(content.style, { width: px(w * scale), height: px(h * scale) });
    Object.assign(content.style, { display: "inline-block", verticalAlign: "baseline", textIndent: "0" });
    if (content.style.position === "") content.style.position = "relative";
    content.dataset.object = "";
    s.target!.append(content);
    if (!Number.isFinite(s.minSize)) s.minSize = 1;
  }

  private placeAnchored(content: HTMLElement, w: number, h: number, a: Anchor, para: ParaProps, flow: Flow, s: InlineState) {
    content.dataset.object = "";
    const { page } = flow;
    const m = page.margin;
    const host = s.target!.closest<HTMLElement>("[data-p]") ?? s.target!;
    const pick = (align: string, start: number, size: number, item: number) => (align === "center" ? start + (size - item) / 2 : /right|outside|bottom/.test(align) ? start + size - item : start);

    // Horizontal position from the left edge of the text column.
    const areas: Record<string, [number, number]> = { page: [-m.left, page.width], margin: [0, page.width - m.left - m.right], leftMargin: [-m.left, m.left], insideMargin: [-m.left, m.left], rightMargin: [page.width - m.left - m.right, m.right], outsideMargin: [page.width - m.left - m.right, m.right] };
    const [areaX, areaW] = areas[a.fromX] ?? [0, flow.width];
    const x = a.alignX ? pick(a.alignX, areaX, areaW, w) : areaX + (a.percentX !== undefined ? a.percentX * areaW : a.x);

    const pageBased = /^(page|margin|topMargin|bottomMargin|insideMargin|outsideMargin)$/.test(a.fromY);
    const areasY: Record<string, [number, number]> = { page: [0, page.height], margin: [m.top, page.height - m.top - m.bottom], topMargin: [0, m.top], bottomMargin: [page.height - m.bottom, m.bottom] };
    const [areaY, areaH] = areasY[a.fromY] ?? [0, 0];
    const pageY = a.alignY ? pick(a.alignY, areaY, areaH, h) : areaY + (a.percentY !== undefined ? a.percentY * areaH : a.y);

    if (a.wrap === "none" || flow.story === "furniture" || (pageBased && flow.fresh && pageY + h <= m.top + 2)) {
      Object.assign(content.style, { position: "absolute", margin: "0", textIndent: "0", zIndex: a.behind ? "-1" : "" });
      if (pageBased) {
        content.dataset.pageObject = a.behind ? "behind" : "front";
        content.dataset.x = String(m.left + x);
        content.dataset.y = String(pageY);
        content.style.left = "0";
        content.style.top = "0";
        host.append(content);
        return;
      }
      content.dataset.floating = "";
      content.style.left = px(x - (para.left ?? 0));
      content.style.top = px(a.alignY ? 0 : a.y);
      host.append(content);
      return;
    }

    // Text flows around it: use a float in the paragraph.
    let y = pageBased ? (flow.fresh ? pageY - m.top : 0) : a.alignY ? 0 : a.y;
    y = Math.max(0, y);
    const limited = Math.min(1, flow.width / w);
    if (limited < 0.999 && content.tagName === "IMG") Object.assign(content.style, { width: px(w * limited), height: px(h * limited) });
    if (content.style.position === "" || content.style.position === "absolute") content.style.position = "relative";
    content.style.textIndent = "0";
    const left = Math.max(0, x);
    if (a.wrap === "topAndBottom" || w > flow.width * 0.85) {
      const block = this.el("div", { cssFloat: "left", clear: "both", width: "100%", textIndent: "0", paddingTop: px(y > h ? 0 : y), paddingBottom: px(a.distB) });
      content.style.display = "block";
      content.style.marginLeft = px(Math.min(left, Math.max(0, flow.width - w)));
      block.append(content);
      host.prepend(block);
      return;
    }
    const right = left + w / 2 > flow.width / 2;
    Object.assign(content.style, {
      cssFloat: right ? "right" : "left", marginTop: px(y + a.distT), marginBottom: px(a.distB),
      marginLeft: px(right ? Math.max(a.distL, 4) : left - (para.left ?? 0)), marginRight: px(right ? Math.max(0, flow.width - left - w) - (para.right ?? 0) : Math.max(a.distR, 4)),
    });
    // Text keeps running above a float that starts lower down.
    if (y > 4) content.style.shapeOutside = `inset(${px(y)} 0 0 0)`;
    host.prepend(content);
    if (pageBased && !flow.fresh && flow.pageStart) this.pageFloats.push({ content, anchor: host, start: flow.pageStart, y: Math.max(0, pageY - m.top), limit: page.height - m.top - m.bottom });
  }

  /** The object itself, w x h points, not placed yet. */
  private async graphic(data: Element, w: number, h: number, flow: Flow): Promise<HTMLElement | null> {
    const node = data.firstElementChild;
    if (!node) return null;
    if (node.localName === "pic") return this.picture(node, w, h, flow);
    if (node.localName === "wsp") return this.shape(node, w, h, flow);
    if (node.localName === "wgp" || node.localName === "wpc") return this.group(node, w, h, flow);
    return renderGraphicData(this.host, this.drawingContext(flow), data, w, h);
  }

  private turn(element: HTMLElement, xfrm: Element | undefined) {
    const rot = Number(attr(xfrm, "rot")) / 60000;
    if (rot) element.dataset.rot = String(rot);
    if (/^(1|true)$/.test(attr(xfrm, "flipH") ?? "")) element.dataset.flipX = "1";
    if (/^(1|true)$/.test(attr(xfrm, "flipV") ?? "")) element.dataset.flipY = "1";
  }

  private async picture(pic: Element, w: number, h: number, flow: Flow): Promise<HTMLElement | null> {
    const ctx = this.drawingContext(flow);
    const fill = kid(pic, "blipFill");
    const url = await pictureUrl(ctx, kid(fill, "blip"));
    if (!url) return null;
    const spPr = kid(pic, "spPr");
    const box = croppedPicture(this.doc, url, kid(fill, "srcRect"), w, h);
    const stroke = await readStroke(kid(spPr, "ln"), ctx);
    const xfrm = kid(spPr, "xfrm");
    if (!stroke && !attr(xfrm, "rot") && !attr(xfrm, "flipH") && !attr(xfrm, "flipV")) return box;
    const holder = this.el("div", { width: px(w), height: px(h), position: "relative" }, box);
    if (stroke) {
      const frame = this.el("div", { position: "absolute", inset: "0" });
      attachVector(frame, shapeArtwork(undefined, w, h, null, stroke, "rect")!);
      holder.append(frame);
    }
    this.turn(holder, xfrm);
    return holder;
  }

  private async shape(wsp: Element, w: number, h: number, flow: Flow, groupFill?: Paint | null, flip: Flip = NO_FLIP): Promise<HTMLElement> {
    const ctx = { ...this.drawingContext(flow), groupFill };
    const spPr = kid(wsp, "spPr");
    const style = kid(wsp, "style");
    const refColor = (name: string) => readColor(kid(style, name), this.scheme);
    const lineRef = Number(attr(kid(style, "lnRef"), "idx") ?? 0);
    const fillRef = Number(attr(kid(style, "fillRef"), "idx") ?? 0);
    let fill = await readFill(spPr, ctx);
    if (fill === undefined && fillRef > 0) fill = await readFill(this.theme.fills[fillRef - 1], ctx, refColor("fillRef"));
    const base = lineRef > 0 ? await readStroke(this.theme.lines[lineRef - 1], ctx, null, refColor("lnRef")) : null;
    const stroke = await readStroke(kid(spPr, "ln"), ctx, base);
    const xfrm = kid(spPr, "xfrm");
    const box = shapeBox(this.doc, w, h, xfrm, (bw, bh) => shapeArtwork(spPr, bw, bh, fill, stroke));
    const text = kid(wsp, "txbx", "txbxContent");
    if (text) {
      const room = shapeTextArea(spPr, w, h);
      const [tw, th] = [w - room.l - room.r, h - room.t - room.b];
      const inside = this.el("div", { position: "absolute", left: px(room.l), top: px(room.t), width: px(tw), height: px(th) });
      const layer = this.el("div", { position: "absolute", left: "0", top: "0", width: px(w), height: px(h) }, inside);
      box.append(layer);
      straighten(layer, xfrm, flip);
      await this.textBox(inside, text, kid(wsp, "bodyPr"), tw, th, flow, refColor("fontRef"), fill);
    }
    return box;
  }

  private async textBox(box: HTMLElement, content: Element, bodyPr: Element | undefined, w: number, h: number, flow: Flow, color?: Rgba | null, fill?: Paint | null) {
    const inset = (name: string, fallback: number) => (attr(bodyPr, name) !== null ? emu(attr(bodyPr, name)) : fallback);
    const [l, t, r, b] = [inset("lIns", 7.2), inset("tIns", 3.6), inset("rIns", 7.2), inset("bIns", 3.6)];
    const vertical = attr(bodyPr, "vert") ?? "horz";
    const turned = /^(vert|vert270|eaVert)$/.test(vertical);
    const [boxW, boxH] = turned ? [h, w] : [w, h];
    const anchor = attr(bodyPr, "anchor") ?? "t";
    const outer = this.el("div", {
      position: "absolute", left: px((w - boxW) / 2), top: px((h - boxH) / 2), width: px(boxW), height: px(boxH), display: "flex", flexDirection: "column",
      justifyContent: anchor === "ctr" ? "safe center" : anchor === "b" ? "safe flex-end" : "flex-start", padding: [t, r, b, l].map((v) => px(v)).join(" "), textAlign: "start", whiteSpace: "normal",
    });
    if (turned) outer.dataset.rot = vertical === "vert270" ? "270" : "90";
    if (color) outer.style.color = `rgb(${color.slice(0, 3).map((v) => Math.round(v * 255)).join(",")})`;
    const inner = this.el("div", { width: "100%", flex: "none", display: "flow-root" });
    outer.append(inner);
    box.append(outer);
    const dark = fill && "color" in fill && fill.color[3] > 0.5 ? luminance(fill.color) < 0.18 : false;
    const tabs = this.fields;
    this.fields = [];
    await this.blocks(content.children, { ...flow, container: inner, width: Math.max(4, boxW - l - r), prev: null, table: undefined, dark: dark && !color, breakBefore: undefined, fresh: undefined, dropCap: undefined, story: flow.story === "body" ? "note" : flow.story });
    this.fields = tabs;
  }

  private async group(node: Element, w: number, h: number, flow: Flow, parentFill?: Paint | null, around: Flip = NO_FLIP): Promise<HTMLElement> {
    const props = kid(node, "grpSpPr");
    const xfrm = kid(props, "xfrm");
    const chW = emu(attr(kid(xfrm, "chExt"), "cx")) || w;
    const chH = emu(attr(kid(xfrm, "chExt"), "cy")) || h;
    const [ox, oy] = [emu(attr(kid(xfrm, "chOff"), "x")), emu(attr(kid(xfrm, "chOff"), "y"))];
    const box = this.el("div", { width: px(w), height: px(h), position: "relative" });
    this.turn(box, xfrm);
    const fill = (await readFill(props, this.drawingContext(flow))) ?? parentFill;
    const flip = { x: around.x !== (box.dataset.flipX !== undefined), y: around.y !== (box.dataset.flipY !== undefined) };
    for (const child of node.children) {
      const inner = kid(child, child.localName === "grpSp" ? "grpSpPr" : "spPr", "xfrm") ?? kid(child, "xfrm");
      const cw = (emu(attr(kid(inner, "ext"), "cx")) / chW) * w;
      const ch = (emu(attr(kid(inner, "ext"), "cy")) / chH) * h;
      let element: HTMLElement | null = null;
      if (child.localName === "wsp") element = await this.shape(child, cw, ch, flow, fill, flip);
      else if (child.localName === "pic") element = await this.picture(child, cw, ch, flow);
      else if (child.localName === "grpSp" || child.localName === "wgp") element = await this.group(child, cw, ch, flow, fill, flip);
      else if (child.localName === "graphicFrame") {
        const data = kid(child, "graphic", "graphicData");
        element = data ? await renderGraphicData(this.host, this.drawingContext(flow), data, cw, ch) : null;
      }
      if (!element) continue;
      Object.assign(element.style, { position: "absolute", left: px(((emu(attr(kid(inner, "off"), "x")) - ox) / chW) * w), top: px(((emu(attr(kid(inner, "off"), "y")) - oy) / chH) * h) });
      box.append(element);
    }
    return box;
  }

  private async vml(shape: Element, para: ParaProps, flow: Flow, s: InlineState): Promise<void> {
    const css = vmlStyle(shape);
    const length = vmlLength;
    const rule = attr(shape, "hr") === "t";
    let w = length(css.width);
    const h = length(css.height) || (rule ? 1.5 : 0);
    if (rule && !w) w = flow.width;
    const content = await this.vmlShape(shape, w, h, flow);
    if (!content) return;
    if (css.position !== "absolute") {
      this.placeInline(content, w, h, flow, s);
      return;
    }
    const from = (value: string | undefined, fallback: string) => ({ "left-margin-area": "leftMargin", "right-margin-area": "rightMargin", "top-margin-area": "topMargin", "bottom-margin-area": "bottomMargin", text: fallback, char: "column", line: "paragraph" })[value ?? "text"] ?? value ?? fallback;
    const wrap = attr(kid(shape, "wrap"), "type");
    this.placeAnchored(content, w, h, {
      fromX: from(css["mso-position-horizontal-relative"], "column"), fromY: from(css["mso-position-vertical-relative"], "paragraph"),
      alignX: /^(left|center|right)$/.test(css["mso-position-horizontal"] ?? "") ? css["mso-position-horizontal"] : undefined,
      alignY: /^(top|center|bottom)$/.test(css["mso-position-vertical"] ?? "") ? css["mso-position-vertical"] : undefined,
      x: length(css["margin-left"] ?? css.left), y: length(css["margin-top"] ?? css.top), wrap: wrap === "topAndBottom" ? "topAndBottom" : wrap === "square" || wrap === "tight" || wrap === "through" ? "square" : "none",
      behind: parseFloat(css["z-index"] ?? "0") < 0, distT: 0, distB: 0, distL: 9, distR: 9,
    }, para, flow, s);
  }

  /** The old drawing format (VML): shape, text box, picture, word art or group at w x h points. */
  private async vmlShape(shape: Element, w: number, h: number, flow: Flow): Promise<HTMLElement | null> {
    if (!/^(shape|rect|roundrect|oval|line|group)$/.test(shape.localName)) return null;
    const css = vmlStyle(shape);
    const rule = attr(shape, "hr") === "t";
    if (w <= 0 || h <= 0 || css.visibility === "hidden") return null;
    const color = (value: string | null, fallback: string): Rgba | null => {
      const v = (value ?? fallback).trim();
      const hex = v.match(/#([0-9a-f]{6}|[0-9a-f]{3})/i)?.[1];
      if (hex) return hexToRgba(hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex);
      const probe = this.el("span", { color: v.split(" ")[0] });
      this.host.root.append(probe);
      const found = this.doc.defaultView!.getComputedStyle(probe).color.match(/[\d.]+/g)?.map(Number);
      probe.remove();
      return found ? [found[0] / 255, found[1] / 255, found[2] / 255, 1] : null;
    };
    const flagged = (name: string) => !/^(f|false|0)$/.test(attr(shape, name) ?? "t");
    const opacity = parseFloat(attr(kid(shape, "fill"), "opacity") ?? "1") / (/f$/.test(attr(kid(shape, "fill"), "opacity") ?? "") ? 65536 : 1);
    let content: HTMLElement;
    const image = kid(shape, "imagedata");
    const textPath = kid(shape, "textpath");
    if (image) {
      const rel = (await this.pkg.rels(flow.part)).get(attr(image, "id") ?? "");
      const url = rel && !rel.external ? await this.pkg.image(rel.target) : null;
      if (!url) return null;
      content = this.el("img", { width: px(w), height: px(h) });
      (content as HTMLImageElement).src = url;
      // Washed-out watermark pictures.
      if (attr(image, "gain") || attr(image, "blacklevel")) content.style.opacity = "0.35";
    } else if (textPath) {
      const text = attr(textPath, "string") ?? "";
      const family = (attr(textPath, "style") ?? "").match(/font-family:\s*"?([^";]+)/i)?.[1];
      const c = color(attr(shape, "fillcolor"), "silver") ?? [0.75, 0.75, 0.75, 1];
      content = this.el("div", { width: px(w), height: px(h), position: "relative" });
      const word = this.el("div", { position: "absolute", left: "0", top: "0", whiteSpace: "nowrap", fontFamily: fontStack(family), fontSize: px(100), lineHeight: "1", color: `rgba(${c.slice(0, 3).map((v) => Math.round(v * 255)).join(",")},${Number.isFinite(opacity) ? opacity : 0.5})` }, text);
      word.dataset.fit = `${w},${h}`;
      content.append(word);
    } else {
      content = this.el("div", { width: px(w), height: px(h), position: "relative" });
      const fill = flagged("filled") && shape.localName !== "line" ? color(attr(shape, "fillcolor"), rule ? "#a0a0a0" : "white") : null;
      const line = flagged("stroked") && !rule ? color(attr(shape, "strokecolor"), "black") : null;
      const preset = shape.localName === "oval" ? "ellipse" : shape.localName === "roundrect" ? "roundRect" : shape.localName === "line" ? "line" : "rect";
      if (fill && Number.isFinite(opacity)) fill[3] = Math.min(1, opacity);
      const art: VectorShape | null = shapeArtwork(undefined, w, h, fill ? { color: fill } : null, line ? { color: line, width: vmlLength(attr(shape, "strokeweight") ?? "0.75pt") } : null, preset);
      if (art && shape.localName !== "group" && !(shape.localName === "shape" && !attr(shape, "fillcolor") && !attr(shape, "strokecolor") && !kid(shape, "textbox"))) attachVector(content, art);
      const text = find(kid(shape, "textbox"), "txbxContent");
      if (text) await this.textBox(content, text, undefined, w, h, flow, null, fill ? { color: fill } : null);
      if (shape.localName === "group") {
        const size = (attr(shape, "coordsize") ?? "1000,1000").split(",").map(Number);
        const origin = (attr(shape, "coordorigin") ?? "0,0").split(",").map(Number);
        for (const child of shape.children) {
          const cs = vmlStyle(child);
          const part = await this.vmlShape(child, (parseFloat(cs.width) / size[0]) * w, (parseFloat(cs.height) / size[1]) * h, flow);
          if (!part) continue;
          Object.assign(part.style, { position: "absolute", left: px(((parseFloat(cs.left ?? "0") - origin[0]) / size[0]) * w), top: px(((parseFloat(cs.top ?? "0") - origin[1]) / size[1]) * h) });
          content.append(part);
        }
      }
    }
    const rotation = parseFloat(css.rotation ?? "0");
    if (rotation) content.dataset.rot = String(/fd$/.test(css.rotation) ? rotation / 65536 : rotation);
    return content;
  }

  private pageBorders(node: Element | undefined, page: PageBox): HTMLElement | null {
    const borders = this.styles.borders(node);
    if (!borders || !Object.values(borders).some(Boolean)) return null;
    const fromText = attr(node, "offsetFrom") !== "page";
    const space = (side: "top" | "bottom" | "left" | "right") => (fromText ? page.margin[side] - (borders[side]?.space ?? 1) - (borders[side]?.width ?? 0) : (borders[side]?.space ?? 24));
    const [t, r, b, l] = [space("top"), space("right"), space("bottom"), space("left")];
    const box = this.el("div", { position: "absolute", left: "0", top: "0", width: px(page.width - l - r), height: px(page.height - t - b), borderTop: this.paraCss(borders.top), borderBottom: this.paraCss(borders.bottom), borderLeft: this.paraCss(borders.left), borderRight: this.paraCss(borders.right) });
    Object.assign(box.dataset, { pageObject: "behind", x: String(l), y: String(t) });
    return box;
  }

  // -------------------------------------------------------------------------
  // Equations
  // -------------------------------------------------------------------------

  private math(node: Element): Node {
    const all = (e: Element | undefined) => kids(e).map((c) => this.math(c));
    const arg = (name: string) => all(kid(node, name));
    const prop = (name: string) => attr(kid(node, `${node.localName}Pr`, name), "val");
    const stack = (...rows: { nodes: Node[]; style?: Style }[]) =>
      this.el("span", { display: "inline-flex", flexDirection: "column", alignItems: "center", verticalAlign: "middle", textIndent: "0", padding: `0 ${px(1)}` }, ...rows.map((r) => this.el("span", { display: "block", ...r.style }, ...r.nodes)));
    const small: Style = { fontSize: "0.7em", lineHeight: "1.1" };
    switch (node.localName) {
      case "r": {
        const text = kids(node, "t").map((t) => t.textContent).join("");
        const upright = kid(node, "rPr", "nor") || attr(kid(node, "rPr", "sty"), "val") === "p";
        const span = this.el("span");
        for (const part of text.match(/\p{L}+|[^\p{L}]+/gu) ?? []) span.append(!upright && /\p{L}/u.test(part) ? this.el("span", { fontStyle: "italic" }, part) : /^[=+\u2212<>\u2264\u2265\u00b1\u2248\u2260\u2192\u00d7]$/.test(part.trim()) ? `\u2009${part.trim()}\u2009` : part);
        return span;
      }
      case "f": return stack({ nodes: arg("num"), style: prop("type") === "noBar" ? {} : { borderBottom: `${px(0.6)} solid`, alignSelf: "stretch", textAlign: "center", padding: `0 ${px(2)}` } }, { nodes: arg("den"), style: { padding: `0 ${px(2)}` } });
      case "sSup": return this.el("span", null, ...arg("e"), this.el("span", { ...small, verticalAlign: "0.55em", lineHeight: "0" }, ...arg("sup")));
      case "sSub": return this.el("span", null, ...arg("e"), this.el("span", { ...small, verticalAlign: "-0.3em", lineHeight: "0" }, ...arg("sub")));
      case "sSubSup": return this.el("span", null, ...arg("e"), stack({ nodes: arg("sup"), style: small }, { nodes: arg("sub"), style: small }));
      case "rad": return this.el("span", { whiteSpace: "nowrap" }, ...(isOn(kid(node, "radPr", "degHide")) ? [] : [this.el("span", { ...small, verticalAlign: "0.5em" }, ...arg("deg"))]), "\u221a", this.el("span", { display: "inline-block", borderTop: `${px(0.6)} solid`, padding: `0 ${px(1)}` }, ...arg("e")));
      case "nary": {
        const symbol = this.el("span", { fontSize: "1.5em", lineHeight: "1" }, prop("chr") ?? "\u222b");
        return this.el("span", null, stack({ nodes: arg("sup"), style: small }, { nodes: [symbol] }, { nodes: arg("sub"), style: small }), ...arg("e"));
      }
      case "d": {
        const parts = kids(node, "e").map(all);
        const separator = prop("sepChr") ?? "|";
        return this.el("span", null, prop("begChr") ?? "(", ...parts.flatMap((p, i) => (i > 0 ? [this.doc.createTextNode(separator), ...p] : p)), prop("endChr") ?? ")");
      }
      case "limLow": return stack({ nodes: arg("e") }, { nodes: arg("lim"), style: small });
      case "limUpp": return stack({ nodes: arg("lim"), style: small }, { nodes: arg("e") });
      case "acc": return stack({ nodes: [this.doc.createTextNode(prop("chr") ?? "\u02c6")], style: { lineHeight: "0.4" } }, { nodes: arg("e") });
      case "bar": return this.el("span", { display: "inline-block", borderTop: `${px(0.6)} solid` }, ...arg("e"));
      case "m": return this.el("span", { display: "inline-table", verticalAlign: "middle", textIndent: "0" }, ...kids(node, "mr").map((row) => this.el("span", { display: "table-row" }, ...kids(row, "e").map((e) => this.el("span", { display: "table-cell", padding: `0 ${px(3)}`, textAlign: "center" }, ...all(e))))));
      case "eqArr": return stack(...kids(node, "e").map((e) => ({ nodes: all(e) })));
      default: return this.el("span", null, .../Pr$/.test(node.localName) ? [] : all(node));
    }
  }

  // -------------------------------------------------------------------------
  // Measured after layout
  // -------------------------------------------------------------------------

  /** Widens columns whose longest word doesn't fit, like Word does, taking room from the page first and then from other columns. */
  private fitTables() {
    const children = (table: HTMLElement, selector: string) => [...table.querySelectorAll<HTMLElement>(`:scope > * > tr > td${selector}`)];
    const tight = this.growing.map(({ table }) => children(table, " > div").some((inner) => inner.scrollWidth > inner.clientWidth + 1));
    this.growing.forEach(({ table, limit }, index) => {
      if (tight[index]) {
        const cols = [...table.querySelectorAll<HTMLElement>(":scope > colgroup > col")];
        const widths = cols.map((c) => parseFloat(c.style.width));
        const total = widths.reduce((a, b) => a + b, 0);
        // Squeezed to nothing, an automatic table shows the least width each column needs.
        const { tableLayout, width } = table.style;
        Object.assign(table.style, { tableLayout: "auto", width: "1px" });
        cols.forEach((c) => (c.style.width = ""));
        // An indent alone doesn't widen the column of an empty cell.
        const empty = children(table, " > div").filter((inner) => !inner.textContent?.replace(/[\u200b\s]/g, "") && !inner.querySelector("img, table, [data-object]"));
        empty.forEach((inner) => (inner.style.display = "none"));
        const least = cols.map((c) => c.getBoundingClientRect().width);
        empty.forEach((inner) => (inner.style.display = ""));
        Object.assign(table.style, { tableLayout, width });
        const next = widths.map((w, i) => Math.max(w, least[i]));
        const over = next.reduce((a, b) => a + b, 0) - Math.max(total, limit * PX);
        const slack = next.map((w, i) => w - least[i]);
        const spare = slack.reduce((a, b) => a + b, 0);
        if (over > 0 && spare > 0) slack.forEach((s, i) => (next[i] -= s * Math.min(1, over / spare)));
        cols.forEach((c, i) => (c.style.width = `${next[i]}px`));
        table.style.width = `${next.reduce((a, b) => a + b, 0)}px`;
      }
      for (const inner of children(table, " > div")) inner.style.overflowWrap = "break-word";
    });
  }

  private movePageFloats() {
    const moves = this.pageFloats.filter(({ anchor, start, limit }) => anchor !== start && anchor.getBoundingClientRect().top - start.getBoundingClientRect().top < limit * PX);
    for (const { content, start, y } of moves) {
      content.style.marginTop = px(y);
      if (y > 4) content.style.shapeOutside = `inset(${px(y)} 0 0 0)`;
      start.prepend(content);
    }
  }

  /** Sizes the gap of every tab now that the text around it has a position. */
  private placeTabs() {
    for (const word of this.host.root.querySelectorAll<HTMLElement>("[data-fit]")) {
      // Watermark words are stretched to the size of their box.
      const [w, h] = word.dataset.fit!.split(",").map(Number);
      const natural = word.getBoundingClientRect().width / PX;
      const size = Math.min((100 * w) / Math.max(natural, 1), h * 1.1);
      word.style.fontSize = px(size);
      word.style.left = px((w - (natural * size) / 100) / 2);
      word.style.top = px((h - size) / 2);
    }
    for (const span of this.host.root.querySelectorAll<HTMLElement>("[data-pull]")) {
      const width = span.getBoundingClientRect().width;
      span.style.marginInlineStart = `${-(span.dataset.pull === "right" ? width : width / 2)}px`;
    }
    const range = this.doc.createRange();
    const waiting = this.tabs.map((t) => ({ ...t, spans: [...t.element.querySelectorAll<HTMLElement>("[data-tab]")].filter((s) => s.closest("[data-p]") === t.element) }));
    const rounds = waiting.reduce((max, t) => Math.max(max, t.spans.length), 0);
    for (let round = 0; round < rounds; round++) {
      // Read every position first, then write, so the browser lays out once per round.
      const widths = waiting.map((t) => {
        const span = t.spans[round];
        if (!span) return 0;
        const box = t.element.getBoundingClientRect();
        const at = span.getBoundingClientRect();
        const style = this.doc.defaultView!.getComputedStyle(t.element);
        const inset = parseFloat(style.paddingInlineStart) + parseFloat(style.borderInlineStartWidth);
        const x = (t.rtl ? box.right - at.right - inset : at.left - box.left - inset) / PX + t.left;
        const end = t.spans[round + 1];
        const following = () => {
          range.setStartAfter(span);
          if (end) range.setEndBefore(end);
          else range.setEndAfter(t.element.lastChild!);
          const rects = [...range.getClientRects()].filter((r) => r.width > 0 && Math.abs(r.bottom - at.bottom) < r.height + at.height);
          if (rects.length === 0) return { width: 0, decimal: 0 };
          const text = range.toString();
          const lead = Math.min(...rects.map((r) => r.left));
          const width = (Math.max(...rects.map((r) => r.right)) - lead) / PX;
          const point = text.search(/[.,](?=\d*\D*$)/);
          return { width, decimal: point >= 0 && text.length > 0 ? (width * point) / text.length : width };
        };
        const fixed = span.dataset.tab;
        if (fixed) {
          const target = fixed === "center" ? t.width / 2 : fixed === "right" ? t.width : 0;
          const text = following().width;
          return Math.max(0, target - x - (fixed === "center" ? text / 2 : fixed === "right" ? text : 0) - 0.1);
        }
        const stops = [...t.stops, ...(t.hanging ? [{ at: t.left, type: "left" }] : [])].filter((s) => s.type !== "bar").sort((a, b) => a.at - b.at) as TabStop[];
        for (const stop of stops) {
          if (stop.at <= x + 0.1) continue;
          let width = stop.at - x;
          if (/^(right|end)$/.test(stop.type)) width -= following().width;
          else if (stop.type === "center") width -= following().width / 2;
          else if (stop.type === "decimal") width -= following().decimal;
          if (width < 0) continue;
          if (stop.leader && stop.leader !== "none") span.dataset.leader = stop.leader;
          return Math.max(0, width - (/^(right|end)$/.test(stop.type) ? 0.1 : 0));
        }
        return Math.floor(x / this.defaultTab + 1.0001) * this.defaultTab - x;
      });
      waiting.forEach((t, i) => {
        const span = t.spans[round];
        if (!span) return;
        span.style.width = px(widths[i]);
        const char = { dot: ".", hyphen: "-", underscore: "_", heavy: "_", middleDot: "\u00b7" }[span.dataset.leader ?? ""];
        if (char) {
          const size = parseFloat(this.doc.defaultView!.getComputedStyle(span).fontSize) / PX;
          const wide = size * (char === "_" ? 0.5 : char === "-" ? 0.34 : 0.28);
          span.textContent = char.repeat(Math.max(0, Math.floor(widths[i] / wide)));
        }
      });
    }
  }

  /** Cells with vertical text: laid out normally, then turned around their centre. */
  private turnCells() {
    for (const { cell, box, angle, height } of this.turned) {
      const wide = box.getBoundingClientRect();
      if (!height) cell.style.height = `${wide.width + 8 * PX}px`;
      const area = cell.getBoundingClientRect();
      const length = Math.max(wide.width, area.height - 4 * PX);
      Object.assign(box.style, { width: `${length}px`, left: `${(area.width - length) / 2}px`, top: `${(area.height - wide.height) / 2}px` });
      box.dataset.rot = String(angle);
    }
  }
}

interface InlineState {
  tabs: number;
  minSize: number;
  font: string | undefined;
  /** Inside a table of contents. */
  contents?: boolean;
  target?: HTMLElement;
  href?: string;
  newPage: (kind: "page" | "column") => HTMLElement;
}

interface Anchor {
  fromX: string;
  fromY: string;
  alignX?: string;
  alignY?: string;
  x: number;
  y: number;
  percentX?: number;
  percentY?: number;
  wrap: "none" | "square" | "topAndBottom";
  behind: boolean;
  distT: number;
  distB: number;
  distL: number;
  distR: number;
}

function anchorOf(anchor: Element): Anchor {
  const h = kid(anchor, "positionH");
  const v = kid(anchor, "positionV");
  const percent = (e: Element | undefined) => {
    const p = e && kids(e).find((c) => /^pctPos/.test(c.localName));
    return p ? Number(p.textContent) / 100000 : undefined;
  };
  const wrap = [...anchor.children].find((c) => /^wrap/.test(c.localName))?.localName;
  return {
    fromX: attr(h, "relativeFrom") ?? "column", fromY: attr(v, "relativeFrom") ?? "paragraph", alignX: kid(h, "align")?.textContent ?? undefined, alignY: kid(v, "align")?.textContent ?? undefined,
    x: emu(kid(h, "posOffset")?.textContent), y: emu(kid(v, "posOffset")?.textContent), percentX: percent(h), percentY: percent(v),
    wrap: wrap === "wrapTopAndBottom" ? "topAndBottom" : wrap === "wrapNone" || !wrap ? "none" : "square", behind: /^(1|true)$/.test(attr(anchor, "behindDoc") ?? ""),
    distT: emu(attr(anchor, "distT")), distB: emu(attr(anchor, "distB")), distL: emu(attr(anchor, "distL")), distR: emu(attr(anchor, "distR")),
  };
}

/** Picture with its crop applied, w x h points. */
export function croppedPicture(doc: Document, url: string, crop: Element | undefined, w: number, h: number): HTMLElement {
  const img = el(doc, "img", { width: px(w), height: px(h), display: "block" }) as HTMLImageElement;
  img.src = url;
  const [l, t, r, b] = ["l", "t", "r", "b"].map((side) => Number(attr(crop, side) ?? 0) / 100000);
  if (!l && !t && !r && !b) return img;
  const fullW = w / Math.max(0.01, 1 - l - r);
  const fullH = h / Math.max(0.01, 1 - t - b);
  Object.assign(img.style, { position: "absolute", width: px(fullW), height: px(fullH), left: px(-l * fullW), top: px(-t * fullH) });
  const box = el(doc, "div", { position: "relative", overflow: "hidden", width: px(w), height: px(h) }, img);
  box.dataset.clip = "";
  return box;
}

const pageField = (instruction: string): string | null => {
  const name = instruction.trim().split(/\s+/)[0]?.toUpperCase();
  return name === "PAGE" ? "PAGE" : name === "NUMPAGES" || name === "SECTIONPAGES" ? "NUMPAGES" : null;
};
const findMath = (node: Element): Element[] => (node.localName === "oMath" ? kids(node) : findAll(node, "oMath").flatMap((m) => kids(m)));
const clean = <T extends object>(value: T): Partial<T> => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
const vmlStyle = (shape: Element) => Object.fromEntries((attr(shape, "style") ?? "").split(";").map((d) => d.split(":").map((v) => v.trim().toLowerCase())).filter((d) => d.length === 2)) as Record<string, string>;
const vmlLength = (value: string | undefined): number => {
  const n = parseFloat(value ?? "");
  if (!Number.isFinite(n)) return 0;
  return /in$/.test(value!) ? n * 72 : /cm$/.test(value!) ? n * 28.3465 : /mm$/.test(value!) ? n * 2.83465 : /px$/.test(value!) ? n * 0.75 : n;
};
const luminance = (c: Rgba) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
function isDark(css: string): boolean {
  const hex = css.match(/^#([0-9a-f]{6})$/i)?.[1];
  const rgba = hex ? hexToRgba(hex) : ((css.match(/[\d.]+/g) ?? ["255", "255", "255"]).slice(0, 3).map((v) => Number(v) / 255).concat(1) as Rgba);
  return luminance(rgba) < 0.25;
}

export async function wordFileToPdf(file: File): Promise<{ bytes: Uint8Array; skippedImages: number }> {
  const pkg = await OfficePackage.open(file, { name: "Word", modern: "docx", old: "doc" });
  const host = await createLayoutHost("body { font-kerning: none; font-variant-ligatures: none; white-space: pre-wrap; }");
  try {
    const bytes = await new DocxRenderer(pkg, host).convert(file.name.replace(/\.[^.]+$/, ""));
    return { bytes, skippedImages: pkg.skippedImages.size };
  } finally {
    host.dispose();
    pkg.dispose();
  }
}
