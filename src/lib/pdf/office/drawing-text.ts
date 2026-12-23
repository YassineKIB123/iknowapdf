import type { Rgba } from "./display-list";
import { fontStack, naturalLineHeight } from "./fonts";
import { el, px } from "./layout-host";
import { attr, cssColor, emu, formatNumber, fromSymbolFont, isSymbolFont, kid, kids, readColor } from "./ooxml";
import type { ColorScheme, OfficePackage, Theme } from "./ooxml";

/** DrawingML text (a:p, a:r): PowerPoint text, SmartArt, chart labels and Excel text boxes. */

export interface TextContext {
  pkg: OfficePackage;
  part: string;
  scheme: ColorScheme;
  theme: Theme;
}

export interface TextOptions {
  /** Elements with lvl1pPr..lvl9pPr, weakest first (master, layout, shape). */
  styles: (Element | undefined)[];
  /** Colour and font from the shape's style. */
  color?: Rgba | null;
  font?: string;
  slideNumber?: number;
  /** Shrink applied by "fit text to shape". */
  scale?: number;
  spacingCut?: number;
  /** Size in points when no style sets one. */
  size?: number;
}

interface Level {
  pPr: Element[];
  rPr: Element[];
}

const has = (list: Element[], name: string): string | null => {
  for (let i = list.length - 1; i >= 0; i--) {
    const v = attr(list[i], name);
    if (v !== null) return v;
  }
  return null;
};
/** Closest child with one of these names, strongest source first. */
const pick = (list: Element[], ...names: string[]): Element | undefined => {
  for (let i = list.length - 1; i >= 0; i--) {
    const found = kids(list[i]).find((c) => names.includes(c.localName));
    if (found) return found;
  }
  return undefined;
};

/** Theme font references: +mj-lt (headings), +mn-lt (body). */
export const themeFont = (name: string | null | undefined, theme: Theme): string | undefined => (!name ? undefined : /^\+mj/.test(name) ? theme.major : /^\+mn/.test(name) ? theme.minor : name);

export async function renderTextBody(doc: Document, body: Element, ctx: TextContext, options: TextOptions): Promise<HTMLElement> {
  const out = el(doc, "div", { width: "100%", flex: "none", display: "flow-root", whiteSpace: "pre-wrap", overflowWrap: "break-word" });
  const scale = options.scale ?? 1;
  const styles = [...options.styles, kid(body, "lstStyle")].filter((s): s is Element => s !== undefined);
  const counters = new Map<number, { format: string; n: number }>();
  let previousAfter = 0;
  const rels = await ctx.pkg.rels(ctx.part);

  for (const [index, p] of kids(body, "p").entries()) {
    const own = kid(p, "pPr");
    const depth = Number(attr(own, "lvl") ?? 0);
    const level: Level = { pPr: [], rPr: [] };
    for (const style of styles) {
      const pPr = kid(style, `lvl${depth + 1}pPr`) ?? kid(style, "defPPr");
      if (!pPr) continue;
      level.pPr.push(pPr);
      const def = kid(pPr, "defRPr");
      if (def) level.rPr.push(def);
    }
    if (own) level.pPr.push(own);

    const runStyle = (rPr: Element | undefined) => {
      const chain = rPr ? [...level.rPr, rPr] : level.rPr;
      const size = (Number(has(chain, "sz") ?? (options.size ?? 18) * 100) / 100) * scale;
      const latin = themeFont(attr(pick(chain, "latin"), "typeface"), ctx.theme);
      const symbol = attr(kid(rPr, "sym"), "typeface");
      const fill = pick(chain, "solidFill", "gradFill", "noFill");
      const explicit = rPr && kids(rPr).some((c) => /Fill$/.test(c.localName));
      let color: Rgba | null = null;
      if (options.color && !explicit) color = options.color;
      else if (fill?.localName === "gradFill") color = readColor(kid(fill, "gsLst", "gs"), ctx.scheme);
      else if (fill?.localName === "solidFill") color = readColor(fill, ctx.scheme);
      // Hollow letters: the outline's colour is the closest look.
      else if (fill?.localName === "noFill") color = readColor(kid(pick(chain, "ln"), "solidFill"), ctx.scheme) ?? [0, 0, 0, 0];
      const link = attr(kid(rPr, "hlinkClick"), "id");
      const href = link ? rels.get(link) : undefined;
      return {
        size, font: (options.font && !kid(rPr, "latin") ? options.font : latin) ?? ctx.theme.minor, symbol, color, href: href?.external ? href.target : href?.type === "slide" ? `#${href.target}` : undefined, linked: link !== null,
        bold: /^(1|true)$/.test(has(chain, "b") ?? ""), italic: /^(1|true)$/.test(has(chain, "i") ?? ""), underline: has(chain, "u"), strike: has(chain, "strike"),
        caps: has(chain, "cap"), spacing: Number(has(chain, "spc") ?? 0) / 100, baseline: Number(has(chain, "baseline") ?? 0) / 100000, highlight: readColor(kid(rPr, "highlight"), ctx.scheme),
      };
    };

    const firstRun = kids(p).find((c) => /^(r|fld)$/.test(c.localName));
    const lead = runStyle(firstRun ? kid(firstRun, "rPr") : kid(p, "endParaRPr"));
    const spacing = (name: string, fallback: number, of: number) => {
      const e = pick(level.pPr, name);
      const pct = attr(kid(e, "spcPct"), "val");
      const pts = attr(kid(e, "spcPts"), "val");
      return pct !== null ? { multiple: (parseFloat(pct) / (/%$/.test(pct) ? 100 : 100000)) * of } : pts !== null ? { points: (Number(pts) / 100) * scale } : { multiple: fallback };
    };
    const line = spacing("lnSpc", 1, 1);
    const cut = options.spacingCut ?? 0;
    const multiple = Math.max(0.5, (line.multiple ?? 1) - cut);
    const lineHeight = (font: string, size: number) => (line.points ? px(line.points) : String(Math.round(naturalLineHeight(font) * multiple * 1000) / 1000 || size));
    const space = (name: string) => {
      const s = spacing(name, 0, lead.size * 1.2);
      return s.points ?? s.multiple ?? 0;
    };
    const marL = emu(has(level.pPr, "marL"));
    const marR = emu(has(level.pPr, "marR"));
    const indent = emu(has(level.pPr, "indent"));
    const rtl = /^(1|true)$/.test(has(level.pPr, "rtl") ?? "");
    const align = has(level.pPr, "algn") ?? "l";
    const before = index === 0 ? 0 : space("spcBef");
    const block = el(doc, "div", {
      position: "relative", fontFamily: fontStack(lead.font), fontSize: px(lead.size), lineHeight: lineHeight(lead.font, lead.size), marginTop: px(before + previousAfter), marginInlineStart: px(marL), marginInlineEnd: px(marR), textIndent: px(Math.max(indent, -marL)),
      textAlign: align === "ctr" ? "center" : align === "r" ? (rtl ? "start" : "end") : align === "just" || align === "dist" ? "justify" : rtl && align === "l" ? "end" : "start",
    });
    if (rtl) block.dir = "rtl";
    // Extra line spacing goes above the text; CSS splits it above and below.
    const natural = naturalLineHeight(lead.font) * lead.size;
    const extra = line.points ? line.points - natural : (multiple - 1) * natural;
    if (Math.abs(extra) > 0.05) block.style.top = px(extra / 2);
    block.dataset.p = "loose";
    previousAfter = space("spcAft");

    // --- bullet ---
    const hasText = kids(p).some((c) => /^(r|fld)$/.test(c.localName) && kid(c, "t")?.textContent);
    const bullet = pick(level.pPr, "buNone", "buChar", "buAutoNum", "buBlip");
    if (bullet?.localName !== "buAutoNum") counters.delete(depth);
    for (const key of [...counters.keys()]) if (key > depth) counters.delete(key);
    if (hasText && bullet && bullet.localName !== "buNone") {
      const buFont = attr(pick(level.pPr, "buFont", "buFontTx"), "typeface");
      const pct = attr(pick(level.pPr, "buSzPct", "buSzTx", "buSzPts"), "val");
      let text = "\u2022";
      if (bullet.localName === "buAutoNum") {
        const type = attr(bullet, "type") ?? "arabicPeriod";
        const last = counters.get(depth);
        const n = last && last.format === type ? last.n + 1 : Number(attr(bullet, "startAt") ?? 1);
        counters.set(depth, { format: type, n });
        const format = /^alphaLc/.test(type) ? "lowerLetter" : /^alphaUc/.test(type) ? "upperLetter" : /^romanLc/.test(type) ? "lowerRoman" : /^romanUc/.test(type) ? "upperRoman" : "decimal";
        const value = formatNumber(n, format);
        text = /ParenBoth$/.test(type) ? `(${value})` : /ParenR$/.test(type) ? `${value})` : /Period$/.test(type) ? `${value}.` : value;
      } else if (bullet.localName === "buChar") text = fromSymbolFont(attr(bullet, "char") ?? "\u2022", buFont ?? undefined);
      const own = pick(level.pPr, "buClr");
      const color = own ? readColor(own, ctx.scheme) : lead.color;
      const size = pct && Number(pct) > 1000 ? (lead.size * Number(pct)) / 100000 : lead.size;
      const width = indent < 0 ? Math.min(-indent, marL || -indent) : 0;
      const mark = el(doc, "span", { display: "inline-block", minWidth: px(width), textIndent: "0", fontSize: px(size), lineHeight: "1", fontFamily: fontStack(buFont && !isSymbolFont(buFont) ? themeFont(buFont, ctx.theme) : lead.font), color: color ? cssColor(color) : "", whiteSpace: "pre" }, width ? text : `${text} `);
      if (bullet.localName === "buAutoNum" && lead.bold) mark.style.fontWeight = "700";
      block.append(mark);
    }

    // --- runs ---
    for (const node of p.children) {
      if (node.localName === "br") {
        block.append(el(doc, "br"));
        continue;
      }
      if (node.localName !== "r" && node.localName !== "fld") continue;
      const style = runStyle(kid(node, "rPr"));
      let text = kid(node, "t")?.textContent ?? "";
      if (node.localName === "fld" && /slidenum/i.test(attr(node, "type") ?? "") && options.slideNumber !== undefined) text = String(options.slideNumber);
      if (!text) continue;
      // The symbol font only covers symbol codes; ordinary letters keep the text font.
      if (style.symbol && isSymbolFont(style.symbol)) text = text.replace(/[\uf000-\uf0ff]+/g, (s) => fromSymbolFont(s, style.symbol!));
      else text = fromSymbolFont(text, style.font);
      if (style.caps === "all") text = text.toUpperCase();
      const small = style.baseline !== 0;
      const span = el(doc, "span", {
        fontFamily: fontStack(style.font), fontSize: px(small ? style.size * 0.66 : style.size), lineHeight: small ? "0" : lineHeight(style.font, style.size), fontWeight: style.bold ? "700" : "", fontStyle: style.italic ? "italic" : "",
        color: style.linked && !kid(kid(node, "rPr"), "solidFill") ? `#${ctx.scheme("hlink") ?? "0563C1"}` : style.color ? cssColor(style.color) : "", letterSpacing: style.spacing ? px(style.spacing) : "", verticalAlign: small ? px(style.baseline * style.size) : "",
        backgroundColor: style.highlight ? cssColor(style.highlight) : "",
      });
      const lines = [style.linked || (style.underline && style.underline !== "none") ? "underline" : "", style.strike && style.strike !== "noStrike" ? "line-through" : ""].filter(Boolean);
      if (lines.length) span.style.textDecorationLine = lines.join(" ");
      if (style.href) span.dataset.href = style.href;
      if (style.caps === "small") for (const part of text.match(/\p{Ll}+|[^\p{Ll}]+/gu) ?? []) span.append(/\p{Ll}/u.test(part) ? el(doc, "span", { fontSize: "0.8em" }, part.toUpperCase()) : part);
      else text.split("\t").forEach((part, i) => {
        if (i > 0) {
          const tab = el(doc, "span", { display: "inline-block", width: "0", textIndent: "0" }, "\u200b");
          tab.dataset.slideTab = [...kids(pick(level.pPr, "tabLst"), "tab").map((t) => emu(attr(t, "pos"))), `d${emu(has(level.pPr, "defTabSz")) || 72}`].join(",");
          span.append(tab);
        }
        // PowerPoint keeps a vertical tab for a line break inside a paragraph.
        part.split(/[\v\n]/).forEach((piece, j) => span.append(...(j > 0 ? [el(doc, "br")] : []), piece));
      });
      block.append(span);
    }
    // An empty paragraph, or a line break at the end, still takes up a line.
    if (!block.textContent?.replace(/\u200b/g, "") || block.lastElementChild?.tagName === "BR") block.append("\u200b");
    out.append(block);
  }
  return out;
}

/** Sizes tab gaps once the text is laid out. Call after fonts are ready. */
export function placeSlideTabs(root: ParentNode, unit: number) {
  for (const tab of root.querySelectorAll<HTMLElement>("[data-slide-tab]")) {
    const block = tab.closest<HTMLElement>("[data-p]");
    if (!block) continue;
    const stops = tab.dataset.slideTab!.split(",");
    const step = Number(stops.pop()!.slice(1));
    const margin = parseFloat(block.style.marginInlineStart) || 0;
    const x = (tab.getBoundingClientRect().left - block.getBoundingClientRect().left + margin) / unit;
    const stop = stops.map(Number).sort((a, b) => a - b).find((s) => s > x + 0.5) ?? (Math.floor(x / step + 0.01) + 1) * step;
    tab.style.width = px(stop - x);
  }
}
