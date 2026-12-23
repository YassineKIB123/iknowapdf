import { attachVector } from "./display-list";
import type { Paint, PathSegment, Rgba, VectorPath } from "./display-list";
import { readFill, readStroke } from "./drawing";
import type { DrawingContext, Stroke } from "./drawing";
import { themeFont } from "./drawing-text";
import { fontStack, naturalLineHeight } from "./fonts";
import { el, PX, px } from "./layout-host";
import type { LayoutHost } from "./layout-host";
import { attr, cssColor, hexToRgba, isOn, kid, kids, tintColor } from "./ooxml";

/** Draws Office charts from their saved values: shapes as vectors, labels as real text. 3-D charts are drawn flat. */

interface TextStyle {
  size: number;
  bold: boolean;
  italic: boolean;
  color: Rgba;
  font: string;
}
interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Marker {
  symbol: string;
  size: number;
  fill: Paint | null;
  stroke: Stroke | null;
}
interface Series {
  node: Element;
  name: string;
  categories: (string | number)[];
  dates: boolean;
  x: (number | null)[];
  values: (number | null)[];
  sizes: number[];
  format: string;
  fill: Paint | null;
  stroke: Stroke | null;
  marker: Marker | null;
  smooth: boolean;
  points: Map<number, { fill?: Paint | null; stroke?: Stroke | null; explosion: number }>;
  explosion: number;
  labels: Element | undefined;
  color: Rgba;
}
interface Group {
  kind: string;
  node: Element;
  series: Series[];
  axes: Axis[];
  horizontal: boolean;
  stacked: boolean;
  percent: boolean;
}
interface Axis {
  id: string;
  node: Element;
  kind: string;
  hidden: boolean;
  position: string;
  reversed: boolean;
  text: TextStyle;
  crossId: string;
  min: number;
  max: number;
  step: number;
  log: number | null;
  labels: string[];
  format: string;
  /** Room taken outside the plot, in points. */
  room: number;
  rotate: number;
  every: number;
  title: { lines: string[]; style: TextStyle } | null;
}

const num = (e: Element | undefined, fallback: number) => {
  const v = attr(e, "val");
  return v === null || !Number.isFinite(Number(v)) ? fallback : Number(v);
};
const val = (e: Element | undefined) => attr(e, "val");

type Ssf = { format: (format: string, value: number) => string };
let ssf: Ssf | null = null;
const PLAIN = /^(General|0(\.0+)?%?|#,##0(\.0+)?)$/;

function general(v: number): string {
  if (v !== 0 && (Math.abs(v) >= 1e12 || Math.abs(v) < 1e-9)) return v.toExponential(2).replace("e", "E");
  return String(Number(v.toPrecision(10)));
}
/** Numbers the way Excel shows them. Unusual formats use the spreadsheet library. */
function formatValue(v: number, format: string): string {
  const code = format.split(";")[0].trim() || "General";
  if (!PLAIN.test(code)) {
    try {
      return ssf ? ssf.format(format, v).trim() : general(v);
    } catch {
      return general(v);
    }
  }
  if (code === "General") return general(v);
  const digits = code.match(/\.(0+)/)?.[1].length ?? 0;
  const shown = Math.abs(code.endsWith("%") ? v * 100 : v).toFixed(digits);
  const [whole, part] = shown.split(".");
  const grouped = code.startsWith("#") ? whole.replace(/\B(?=(\d{3})+$)/g, ",") : whole;
  return (v < 0 && Number(shown) !== 0 ? "-" : "") + grouped + (part ? `.${part}` : "") + (code.endsWith("%") ? "%" : "");
}

/** 1, 2 or 5 times a power of ten, at least `raw`. */
function niceStep(raw: number): number {
  const power = 10 ** Math.floor(Math.log10(raw));
  const f = raw / power;
  return (f <= 1.0001 ? 1 : f <= 2.0001 ? 2 : f <= 5.0001 ? 5 : 10) * power;
}

class ChartRenderer {
  private paths: VectorPath[] = [];
  private texts: HTMLElement[] = [];
  private widths = new Map<string, number>();
  private probe!: HTMLElement;
  private base!: TextStyle;
  private line: Rgba;

  constructor(private readonly host: LayoutHost, private readonly ctx: DrawingContext, private readonly root: Element, private readonly w: number, private readonly h: number) {
    this.line = tintColor(this.color("tx1"), 0.75);
  }

  private color = (name: string): Rgba => hexToRgba(this.ctx.scheme(name) ?? "000000");

  // --- text ---

  private async style(base: TextStyle, holder: Element | undefined, scale = 1): Promise<TextStyle> {
    const p = kid(holder, "p");
    const chain = [kid(p, "pPr", "defRPr"), kid(p, "r", "rPr")].filter((e): e is Element => e !== undefined);
    const style = { ...base, size: base.size * scale };
    for (const rPr of chain) {
      if (attr(rPr, "sz")) style.size = Number(attr(rPr, "sz")) / 100;
      if (attr(rPr, "b") !== null) style.bold = /^(1|true)$/.test(attr(rPr, "b")!);
      if (attr(rPr, "i") !== null) style.italic = /^(1|true)$/.test(attr(rPr, "i")!);
      const font = themeFont(attr(kid(rPr, "latin"), "typeface"), this.ctx.theme);
      if (font) style.font = font;
      const fill = await readFill(rPr, this.ctx);
      if (fill && "color" in fill) style.color = fill.color;
    }
    return style;
  }

  private css = (s: TextStyle): Partial<CSSStyleDeclaration> => ({ fontFamily: fontStack(s.font), fontSize: px(s.size), fontWeight: s.bold ? "700" : "400", fontStyle: s.italic ? "italic" : "normal", lineHeight: String(naturalLineHeight(s.font)), whiteSpace: "pre" });
  private height = (s: TextStyle) => s.size * naturalLineHeight(s.font);

  private width(text: string, s: TextStyle): number {
    const key = `${s.font}|${s.size}|${s.bold}|${s.italic}|${text}`;
    let width = this.widths.get(key);
    if (width === undefined) {
      const span = el(this.host.document, "span", { ...this.css(s), position: "absolute" }, text);
      this.probe.append(span);
      width = span.getBoundingClientRect().width / PX;
      span.remove();
      this.widths.set(key, width);
    }
    return width;
  }

  private wrap(text: string, s: TextStyle, room: number): string[] {
    const lines: string[] = [];
    for (const part of text.split(/\n/)) {
      let line = "";
      for (const word of part.split(/(?<=\s)/)) {
        if (line && this.width((line + word).trimEnd(), s) > room) {
          lines.push(line.trimEnd());
          line = word;
        } else line += word;
      }
      lines.push(line.trimEnd());
    }
    return lines;
  }

  /** Places lines of text; `ax` and `ay` say which part of the block sits at (x, y): 0 start, 0.5 middle, 1 end. */
  private write(lines: string[], s: TextStyle, x: number, y: number, ax: number, ay: number, rotate = 0): Area {
    const w = Math.max(...lines.map((l) => this.width(l, s)), 0.1);
    const h = lines.length * this.height(s);
    const area = { x: x - w * ax, y: y - h * ay, w, h };
    if (!lines.some((l) => l.trim())) return area;
    const block = el(this.host.document, "div", { ...this.css(s), position: "absolute", left: px(area.x), top: px(area.y), width: px(w + 0.5), height: px(h), color: cssColor(s.color), textAlign: ax === 0 ? "left" : ax === 1 ? "right" : "center" }, ...lines.map((l) => el(this.host.document, "div", null, l || "\u200b")));
    if (rotate) block.dataset.rot = String(rotate);
    this.texts.push(block);
    return area;
  }

  private rich(holder: Element | undefined): string[] {
    return kids(holder, "p").map((p) => kids(p).filter((r) => /^(r|fld)$/.test(r.localName)).map((r) => kid(r, "t")?.textContent ?? "").join(""));
  }

  // --- data ---

  private cache(ref: Element | undefined): { list: (string | null)[]; format: string; numeric: boolean } | null {
    const holder = kids(ref).find((c) => /^(strRef|numRef|multiLvlStrRef|strLit|numLit)$/.test(c.localName));
    if (!holder) return null;
    const data = /Lit$/.test(holder.localName) ? holder : kids(holder).find((c) => /Cache$/.test(c.localName));
    if (!data || (!kid(data, "pt") && !kid(data, "lvl"))) {
      const reference = kid(holder, "f")?.textContent;
      const found = reference ? this.ctx.cells?.(reference) : null;
      if (found) return found;
    }
    if (!data) return null;
    const read = (e: Element, size: number) => {
      const list: (string | null)[] = Array(size).fill(null);
      for (const pt of kids(e, "pt")) list[Number(attr(pt, "idx"))] = kid(pt, "v")?.textContent ?? null;
      return list;
    };
    const size = num(kid(data, "ptCount"), 0);
    if (data.localName === "multiLvlStrCache") {
      // The innermost level comes first; outer levels only name their first entry.
      const levels = kids(data, "lvl").map((l) => read(l, size));
      return { list: levels[0] ?? [], format: "General", numeric: false };
    }
    return { list: read(data, size), format: kid(data, "formatCode")?.textContent || "General", numeric: /^num/.test(data.localName) };
  }

  /** Default colours: the six accents, then darker and lighter versions of them. */
  private accent(i: number): Rgba {
    const c = this.color(`accent${(i % 6) + 1}`);
    const round = Math.floor(i / 6) % 5;
    const dark = [1, 0.6, 1, 0.8, 1][round];
    const light = [1, 1, 0.65, 1, 0.45][round];
    return tintColor([c[0] * dark, c[1] * dark, c[2] * dark, 1], light);
  }

  private async series(node: Element, order: number, kind: string, single: boolean): Promise<Series> {
    const cat = this.cache(kid(node, "cat"));
    const xs = this.cache(kid(node, "xVal"));
    const values = this.cache(kid(node, "val") ?? kid(node, "yVal"));
    const numbers = (c: typeof values) => (c?.list ?? []).map((v) => (v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v)));
    const spPr = kid(node, "spPr");
    const lined = /^(line|scatter|radar)/.test(kind);
    const color = this.accent(num(kid(node, "idx"), order));
    const given = await readFill(spPr, this.ctx);
    const ln = kid(spPr, "ln");
    const stroke = lined ? await readStroke(ln, this.ctx, { color, width: 2.25, cap: 1 }) : await readStroke(ln, this.ctx, null);
    const shown = lined ? (stroke?.color ?? color) : given && "color" in given ? given.color : color;

    let marker: Marker | null = null;
    if (lined) {
      const m = kid(node, "marker");
      const symbol = val(kid(m, "symbol")) ?? "auto";
      const parent = kid(node.parentElement, "marker");
      const wanted = kind === "scatterChart" ? symbol !== "none" && val(kid(node.parentElement, "scatterStyle")) !== "none" : kind === "radarChart" ? val(kid(node.parentElement, "radarStyle")) === "marker" && symbol !== "none" : m ? symbol !== "none" : isOn(parent);
      if (wanted) {
        const fill = await readFill(kid(m, "spPr"), this.ctx);
        const edge = await readStroke(kid(m, "spPr", "ln"), this.ctx, { color: shown, width: 0.75 });
        marker = { symbol: symbol === "auto" ? ["diamond", "square", "triangle", "x", "star", "circle"][order % 6] : symbol, size: num(kid(m, "size"), 5), fill: fill === undefined ? { color: shown } : fill, stroke: edge ?? null };
      }
    }

    const points: Series["points"] = new Map();
    if (single) {
      // "Vary colours by point": one colour per slice or column.
      for (let i = 0; i < (values?.list.length ?? 0); i++) points.set(i, { fill: { color: this.accent(i) }, explosion: 0 });
    }
    for (const dPt of kids(node, "dPt")) {
      const i = num(kid(dPt, "idx"), 0);
      const own = kid(dPt, "spPr");
      const old = points.get(i);
      points.set(i, { fill: (await readFill(own, this.ctx)) ?? old?.fill, stroke: kid(own, "ln") ? await readStroke(kid(own, "ln"), this.ctx, stroke) : undefined, explosion: num(kid(dPt, "explosion"), num(kid(node, "explosion"), 0)) });
    }
    const name = this.cache(kid(node, "tx"))?.list[0] ?? kid(node, "tx", "v")?.textContent ?? `Series${order + 1}`;
    return {
      node, name, dates: Boolean(cat?.numeric), categories: (cat?.list ?? xs?.list ?? []).map((v, i) => (v === null ? "" : cat?.numeric ? (Number.isFinite(Number(v)) ? formatValue(Number(v), cat.format) : v) : v) ?? String(i + 1)),
      x: numbers(xs?.numeric ? xs : null), values: numbers(values), sizes: numbers(this.cache(kid(node, "bubbleSize"))).map((v) => v ?? 0), format: values?.format ?? "General",
      fill: given === undefined ? { color } : given, stroke: stroke && stroke.width > 0 ? stroke : null, marker, smooth: isOn(kid(node, "smooth")), points, explosion: num(kid(node, "explosion"), 0), labels: kid(node, "dLbls"), color: shown,
    };
  }

  private manual(layout: Element | undefined): (Partial<Area> & { inner: boolean }) | null {
    const m = kid(layout, "manualLayout");
    if (!m) return null;
    const get = (name: string, size: number) => (kid(m, name) ? num(kid(m, name), 0) * size : undefined);
    const edge = (name: string) => val(kid(m, name)) === "edge";
    if (!edge("xMode") && !edge("yMode") && !kid(m, "w")) return null;
    return { x: get("x", this.w), y: get("y", this.h), w: get("w", this.w), h: get("h", this.h), inner: val(kid(m, "layoutTarget")) === "inner" };
  }

  // --- drawing ---

  async draw(framed: boolean): Promise<HTMLElement | null> {
    const { w, h, ctx } = this;
    const chart = kid(this.root, "chart");
    const plotArea = kid(chart, "plotArea");
    if (!plotArea) return null;
    const box = el(this.host.document, "div", { width: px(w), height: px(h), position: "relative" });
    this.probe = el(this.host.document, "div", { position: "absolute", left: "0", top: "0", visibility: "hidden" });
    this.host.root.append(this.probe);
    this.base = await this.style({ size: 10, bold: false, italic: false, color: this.color("tx1"), font: ctx.theme.minor }, kid(this.root, "txPr"));

    // Data.
    const groups: Group[] = [];
    let order = 0;
    const chartNodes = kids(plotArea).filter((c) => /Chart$/.test(c.localName));
    for (const node of chartNodes) {
      const kind = node.localName.replace(/^(\w+?)3DChart$/, "$1Chart");
      const list = kids(node, "ser");
      const round = /^(pie|doughnut|ofPie)Chart$/.test(kind);
      const vary = round ? kid(node, "varyColors") === undefined || isOn(kid(node, "varyColors")) : chartNodes.length === 1 && list.length === 1 && /^(bar|bubble)Chart$/.test(kind) && isOn(kid(node, "varyColors"));
      const grouping = val(kid(node, "grouping")) ?? "";
      groups.push({ kind, node, series: await Promise.all(list.map((s) => this.series(s, order++, kind, vary))), axes: [], horizontal: val(kid(node, "barDir")) === "bar", stacked: /stacked/i.test(grouping), percent: grouping === "percentStacked" });
    }
    const all = groups.flatMap((g) => g.series);
    if (!all.some((s) => s.values.some((v) => v !== null))) return null;

    const formats = [...all.map((s) => s.format), ...[...plotArea.getElementsByTagNameNS("*", "numFmt")].map((n) => attr(n, "formatCode") ?? "General")];
    const dates = [...this.root.getElementsByTagNameNS("*", "formatCode")].map((f) => f.textContent ?? "");
    if (!ssf && [...formats, ...dates].some((f) => !PLAIN.test(f.split(";")[0].trim() || "General"))) {
      ssf = (await import("xlsx")).SSF as Ssf;
      for (const g of groups) g.series = await Promise.all(g.series.map((s) => this.series(s.node, all.indexOf(s), g.kind, s.points.size >= s.values.length && s.points.size > 0 && kids(s.node, "dPt").length < s.points.size)));
    }

    // Fonts must be loaded before labels can be measured.
    const titleNode = kid(chart, "title");
    const oneName = groups.length === 1 && groups[0].series.length === 1 ? groups[0].series[0].name : null;
    const autoTitle = !isOn(kid(chart, "autoTitleDeleted")) ? oneName : null;
    const titleHolder = kid(titleNode, "tx", "rich") ?? kid(titleNode, "txPr");
    const titleStyle = await this.style({ ...this.base, bold: true }, titleHolder, attr(kid(this.root, "txPr", "p", "pPr", "defRPr"), "sz") ? 1.2 : 1.8);
    const titleText = titleNode ? (kid(titleNode, "tx", "rich") ? this.rich(kid(titleNode, "tx", "rich")) : (this.cache(kid(titleNode, "tx"))?.list.filter((t): t is string => t !== null) ?? (autoTitle ? [autoTitle] : []))) : autoTitle ? [autoTitle] : [];
    const legendNode = kid(chart, "legend");
    const legendStyle = await this.style(this.base, kid(legendNode, "txPr"));
    const axes = await this.axes(plotArea, groups);
    const everything = [...all.flatMap((s) => [s.name, ...s.categories]), ...titleText, "0123456789.,%$-"].join(" ");
    for (const s of [this.base, titleStyle, legendStyle, ...axes.flatMap((a) => [a.text, ...(a.title ? [a.title.style] : [])]), ...(await this.labelStyles(groups))]) this.probe.append(el(this.host.document, "span", this.css(s), everything));
    await this.host.fonts.prepare(this.probe);
    this.probe.replaceChildren();

    // Frame.
    const back = await readFill(kid(this.root, "spPr"), ctx);
    const edge = await readStroke(kid(this.root, "spPr", "ln"), ctx, framed && !kid(this.root, "spPr") ? { color: this.line, width: 0.75 } : null);
    const fill = back === undefined && framed ? { color: this.color("bg1") } : back;
    if (fill || edge) this.rect({ x: 0, y: 0, w, h }, fill, edge);

    // Title, legend, then what is left for the plot.
    const pad = Math.min(w, h) * 0.025 + 2;
    const area: Area = { x: pad, y: pad, w: w - 2 * pad, h: h - 2 * pad };
    if (titleText.some((t) => t.trim())) {
      const lines = titleText.flatMap((t) => this.wrap(t, titleStyle, w * 0.85));
      const at = this.manual(kid(titleNode, "layout"));
      const block = this.write(lines, titleStyle, at?.x ?? w / 2, at?.y ?? pad, at?.x !== undefined ? 0 : 0.5, 0);
      if (!isOn(kid(titleNode, "overlay"))) {
        const used = block.y + block.h + pad * 0.6 - area.y;
        area.y += used;
        area.h -= used;
      }
    }
    if (legendNode) this.legend(legendNode, groups, legendStyle, area);

    const first = groups[0];
    if (/^(pie|doughnut|ofPie)Chart$/.test(first.kind)) await this.pie(first, area, this.manual(kid(plotArea, "layout")));
    else if (first.kind === "radarChart") await this.radar(first, area, axes);
    else await this.cartesian(plotArea, groups, axes, area);

    const layer = el(this.host.document, "div", { position: "absolute", left: "0", top: "0", width: px(w), height: px(h) });
    attachVector(layer, { width: w, height: h, paths: this.paths });
    box.append(layer, ...this.texts);
    box.dataset.object = "";
    this.probe.remove();
    return box;
  }

  private rect(a: Area, fill: Paint | null | undefined, stroke: Stroke | null | undefined) {
    if (!fill && !stroke) return;
    this.paths.push({ segments: [["M", a.x, a.y], ["L", a.x + a.w, a.y], ["L", a.x + a.w, a.y + a.h], ["L", a.x, a.y + a.h], ["Z"]], fill: fill ? this.solid(fill) : undefined, stroke: stroke ?? undefined });
  }
  /** All shapes share one artwork, so gradients made for a single bar are drawn in their middle colour. */
  private solid(paint: Paint): Paint {
    if (!("gradient" in paint)) return "image" in paint ? { color: this.color("accent1") } : paint;
    const stops = paint.gradient.stops;
    const mix = [0, 1, 2, 3].map((k) => stops.reduce((sum, s) => sum + s.color[k], 0) / stops.length) as Rgba;
    return { color: mix };
  }
  private stroke(segments: PathSegment[], stroke: Stroke | null | undefined) {
    if (stroke) this.paths.push({ segments, stroke });
  }

  private legend(node: Element, groups: Group[], style: TextStyle, area: Area) {
    const position = val(kid(node, "legendPos")) ?? "r";
    const removed = new Set(kids(node, "legendEntry").filter((e) => isOn(kid(e, "delete"))).map((e) => num(kid(e, "idx"), -1)));
    const first = groups[0];
    const byPoint = /^(pie|doughnut|ofPie)Chart$/.test(first.kind) || (groups.length === 1 && first.series.length === 1 && first.kind === "barChart" && first.series[0].points.size >= first.series[0].values.length && isOn(kid(first.node, "varyColors")));
    let entries: { name: string; draw: (x: number, y: number, size: number) => void }[] = [];
    const square = (fill: Paint | null, stroke: Stroke | null) => (x: number, y: number, size: number) => this.rect({ x: x - size / 2, y: y - size / 2, w: size, h: size }, fill, stroke);
    if (byPoint) {
      const s = first.series[0];
      entries = s.values.map((_, i) => ({ name: String(s.categories[i] ?? i + 1), draw: square(s.points.get(i)?.fill ?? s.fill, s.points.get(i)?.stroke ?? null) }));
    } else {
      for (const g of groups) {
        for (const s of g.series) {
          const lined = /^(line|scatter|radar)Chart$/.test(g.kind) && val(kid(g.node, "radarStyle")) !== "filled";
          entries.push({
            name: s.name,
            draw: lined
              ? (x, y, size) => {
                  this.stroke([["M", x - size * 1.6, y], ["L", x + size * 1.6, y]], s.stroke);
                  if (s.marker) this.mark(s.marker, x, y);
                }
              : square(s.fill, s.stroke),
          });
        }
      }
    }
    entries = entries.filter((_, i) => !removed.has(i));
    if (entries.length === 0) return;
    const side = /^(l|r|tr)$/.test(position);
    const lined = groups.some((g) => /^(line|scatter|radar)Chart$/.test(g.kind));
    if (side && first.stacked && !first.horizontal && groups.length === 1) entries.reverse();
    const key = style.size * 0.5;
    const lead = lined ? key * 3.2 + 4 : key + 4;
    const row = this.height(style) * 1.25;
    const manual = this.manual(kid(node, "layout"));
    const overlay = isOn(kid(node, "overlay"));
    if (side) {
      const most = Math.min(area.w * 0.45, manual?.w ?? Infinity);
      const texts = entries.map((e) => this.wrap(e.name, style, Math.max(20, most - lead)));
      const width = Math.min(most, Math.max(...texts.flat().map((t) => this.width(t, style))) + lead);
      const total = texts.reduce((sum, t) => sum + t.length * this.height(style) + (row - this.height(style)), 0);
      const x = manual?.x ?? (position === "l" ? area.x : area.x + area.w - width);
      let y = manual?.y !== undefined ? manual.y + Math.max(0, ((manual.h ?? total) - total) / 2) : position === "tr" ? area.y : area.y + Math.max(0, (area.h - total) / 2);
      entries.forEach((e, i) => {
        const tall = texts[i].length * this.height(style) + (row - this.height(style));
        e.draw(x + (lead - 4) / 2, y + tall / 2, key);
        this.write(texts[i], style, x + lead, y + tall / 2, 0, 0.5);
        y += tall;
      });
      if (!overlay) {
        area.w -= width + 8;
        if (position === "l") area.x += width + 8;
      }
      return;
    }
    // Rows of entries above or below the plot.
    const widths = entries.map((e) => lead + this.width(e.name, style) + style.size);
    const rows: number[][] = [[]];
    let used = 0;
    const limit = manual?.w ?? area.w;
    widths.forEach((v, i) => {
      if (used + v > limit + 1 && rows[rows.length - 1].length > 0) {
        rows.push([]);
        used = 0;
      }
      rows[rows.length - 1].push(i);
      used += v;
    });
    const total = rows.length * row;
    let y = manual?.y ?? (position === "t" ? area.y : area.y + area.h - total);
    for (const line of rows) {
      const wide = line.reduce((sum, i) => sum + widths[i], 0) - style.size;
      let x = (manual?.x !== undefined ? manual.x + (limit - wide) / 2 : area.x + (area.w - wide) / 2);
      for (const i of line) {
        entries[i].draw(x + (lead - 4) / 2, y + row / 2, key);
        this.write([entries[i].name], style, x + lead, y + row / 2, 0, 0.5);
        x += widths[i];
      }
      y += row;
    }
    if (!overlay) {
      area.h -= total + 6;
      if (position === "t") area.y += total + 6;
    }
  }

  private mark(m: Marker, x: number, y: number) {
    const r = m.size / 2;
    const shape = (points: [number, number][], open = false): PathSegment[] => [...points.map(([dx, dy], i): PathSegment => [i ? "L" : "M", x + dx * r, y + dy * r]), ...(open ? [] : ([["Z"]] as PathSegment[]))];
    const edge = m.stroke ?? undefined;
    const fill = m.fill ? this.solid(m.fill) : undefined;
    switch (m.symbol) {
      case "square": this.paths.push({ segments: shape([[-1, -1], [1, -1], [1, 1], [-1, 1]]), fill, stroke: edge }); break;
      case "diamond": this.paths.push({ segments: shape([[0, -1.2], [1.2, 0], [0, 1.2], [-1.2, 0]]), fill, stroke: edge }); break;
      case "triangle": this.paths.push({ segments: shape([[0, -1.1], [1.1, 1], [-1.1, 1]]), fill, stroke: edge }); break;
      case "x": case "star": case "plus": {
        const pen = edge ?? { color: fill && "color" in fill ? fill.color : this.line, width: 1 };
        if (m.symbol !== "plus") this.paths.push({ segments: [...shape([[-1, -1], [1, 1]], true), ...shape([[1, -1], [-1, 1]], true)], stroke: pen });
        if (m.symbol !== "x") this.paths.push({ segments: [...shape([[0, -1], [0, 1]], true), ...(m.symbol === "plus" ? shape([[-1, 0], [1, 0]], true) : [])], stroke: pen });
        break;
      }
      case "dash": case "dot": this.paths.push({ segments: shape([[m.symbol === "dot" ? 0 : -1, -0.25], [1, -0.25], [1, 0.25], [m.symbol === "dot" ? 0 : -1, 0.25]]), fill, stroke: edge }); break;
      default: this.paths.push({ segments: circle(x, y, r), fill, stroke: edge });
    }
  }

  // --- axes ---

  private async axes(plotArea: Element, groups: Group[]): Promise<Axis[]> {
    const axes: Axis[] = [];
    for (const node of kids(plotArea).filter((c) => /Ax$/.test(c.localName))) {
      const title = kid(node, "title");
      const holder = kid(title, "tx", "rich") ?? kid(title, "txPr");
      const lines = kid(title, "tx", "rich") ? this.rich(kid(title, "tx", "rich")) : (this.cache(kid(title, "tx"))?.list.filter((t): t is string => t !== null) ?? []);
      const scaling = kid(node, "scaling");
      axes.push({
        id: val(kid(node, "axId")) ?? "", node, kind: node.localName, hidden: isOn(kid(node, "delete")), position: val(kid(node, "axPos")) ?? "l", reversed: val(kid(scaling, "orientation")) === "maxMin", text: await this.style(this.base, kid(node, "txPr")), crossId: val(kid(node, "crossAx")) ?? "",
        min: 0, max: 1, step: 1, log: kid(scaling, "logBase") ? num(kid(scaling, "logBase"), 10) : null, labels: [], format: attr(kid(node, "numFmt"), "formatCode") ?? "General", room: 0, rotate: 0, every: 1,
        title: lines.some((l) => l.trim()) ? { lines, style: await this.style({ ...this.base, bold: true }, holder) } : null,
      });
    }
    for (const g of groups) g.axes = kids(g.node, "axId").map((id) => axes.find((a) => a.id === val(id))).filter((a): a is Axis => a !== undefined);
    // Some programs write a side that can't be right for the chart: bars standing up have their categories below.
    for (const g of groups) {
      const [category, value] = g.axes;
      if (!category || !value || g.kind === "radarChart") continue;
      const [upright, flat] = [/^[lr]$/, /^[tb]$/];
      if (!(g.horizontal ? upright : flat).test(category.position)) category.position = g.horizontal ? "l" : "b";
      if (!(g.horizontal ? flat : upright).test(value.position)) value.position = g.horizontal ? "b" : "l";
    }
    return axes;
  }

  /** Lowest and highest value drawn on a value axis. */
  private extent(axis: Axis, groups: Group[]): [number, number] {
    let low = Infinity;
    let high = -Infinity;
    const add = (v: number | null) => {
      if (v === null || (axis.log && v <= 0)) return;
      low = Math.min(low, v);
      high = Math.max(high, v);
    };
    for (const g of groups.filter((x) => x.axes.includes(axis))) {
      if (/^(scatter|bubble)Chart$/.test(g.kind) && g.axes[0] === axis) for (const s of g.series) s.values.forEach((_, i) => add(this.xOf(s, i)));
      else if (g.stacked) {
        const count = Math.max(...g.series.map((s) => s.values.length));
        for (let i = 0; i < count; i++) {
          const list = g.series.map((s) => s.values[i] ?? 0);
          const total = g.percent ? list.reduce((a, b) => a + Math.abs(b), 0) || 1 : 1;
          add(list.filter((v) => v > 0).reduce((a, b) => a + b, 0) / total);
          add(list.filter((v) => v < 0).reduce((a, b) => a + b, 0) / total);
        }
      } else for (const s of g.series) s.values.forEach(add);
      if (/^(bar|area)Chart$/.test(g.kind) && !axis.log) add(0);
    }
    return Number.isFinite(low) ? [low, high] : [0, 1];
  }
  private xOf = (s: Series, i: number): number | null => (s.x.length > 0 ? (s.x[i] ?? null) : i + 1);

  private scale(axis: Axis, groups: Group[], length: number) {
    const scaling = kid(axis.node, "scaling");
    const fixedMin = kid(scaling, "min") ? num(kid(scaling, "min"), 0) : null;
    const fixedMax = kid(scaling, "max") ? num(kid(scaling, "max"), 1) : null;
    const percent = groups.some((g) => g.percent && g.axes.includes(axis));
    const linked = !kid(axis.node, "numFmt") || /^(1|true)$/.test(attr(kid(axis.node, "numFmt"), "sourceLinked") ?? "0");
    if (linked && !percent) {
      const source = groups.find((g) => g.axes.includes(axis))?.series[0]?.format;
      if (source && source !== "General") axis.format = source;
    }
    if (percent && (linked || axis.format === "General")) axis.format = "0%";
    let [low, high] = this.extent(axis, groups);
    if (axis.log) {
      const base = axis.log;
      axis.min = fixedMin ?? base ** Math.floor(Math.log(low) / Math.log(base) + 1e-9);
      axis.max = fixedMax ?? base ** Math.ceil(Math.log(high) / Math.log(base) - 1e-9);
      axis.step = base;
      return;
    }
    if (low === high) [low, high] = low === 0 ? [0, 1] : low > 0 ? [0, high] : [low, 0];
    const span = high - low;
    // Close values far from zero get their own range, like in Excel.
    if (low >= 0) low = span / high > 1 / 6 ? 0 : low - span / 2;
    else low -= span * 0.05;
    if (high <= 0 && this.extent(axis, groups)[1] <= 0) high = span / Math.abs(low) > 1 / 6 ? 0 : high + span / 2;
    else if (!percent) high += span * 0.05;
    const min = fixedMin ?? low;
    const max = fixedMax ?? high;
    const sideways = /^(t|b)$/.test(axis.position);
    const sample = Math.max(this.width(formatValue(max, axis.format), axis.text), this.width(formatValue(min, axis.format), axis.text));
    const ticks = Math.min(10, Math.max(2, Math.floor(length / (sideways ? sample * 1.4 + axis.text.size : this.height(axis.text) * 1.9))));
    axis.step = kid(axis.node, "majorUnit") ? num(kid(axis.node, "majorUnit"), 1) : niceStep(Math.max((max - min) / ticks, 1e-12));
    axis.min = fixedMin ?? Math.floor(min / axis.step + 1e-6) * axis.step;
    axis.max = fixedMax ?? (percent ? (max > 0 ? 1 : 0) : Math.ceil(max / axis.step - 1e-6) * axis.step);
    if (percent && fixedMin === null) axis.min = min < -0.001 ? -1 : 0;
    if (axis.max <= axis.min) axis.max = axis.min + axis.step;
  }

  private ticks(axis: Axis): number[] {
    const list: number[] = [];
    if (axis.log) for (let v = axis.min; v <= axis.max * 1.0001; v *= axis.step) list.push(v);
    else for (let i = 0; i < 200; i++) {
      const v = axis.min + i * axis.step;
      if (v > axis.max + axis.step * 1e-6) break;
      list.push(Math.abs(v) < axis.step * 1e-9 ? 0 : v);
    }
    return list;
  }

  private async cartesian(plotArea: Element, groups: Group[], axes: Axis[], area: Area) {
    const isValue = (a: Axis) => a.kind === "valAx";
    const main = groups[0].axes;
    const scatter = /^(scatter|bubble)Chart$/.test(groups[0].kind);
    const count = Math.max(1, ...groups.flatMap((g) => g.series.map((s) => Math.max(s.values.length, s.categories.length))));
    const named = groups.flatMap((g) => g.series).find((s) => s.categories.length > 0);
    const names = Array.from({ length: count }, (_, i) => String(named?.categories[i] ?? (named ? "" : i + 1)));
    const across = (a: Axis) => /^(t|b)$/.test(a.position);
    const manual = this.manual(kid(plotArea, "layout"));
    const shown = (a: Axis) => !a.hidden && val(kid(a.node, "tickLblPos")) !== "none";

    // Measure labels twice: their size depends on the plot, and the plot on their size.
    const plot: Area = { ...area };
    for (let round = 0; round < 3; round++) {
      const room = { l: 0, r: 0, t: 0, b: 0 };
      for (const axis of axes) {
        if (axis.kind === "serAx") continue;
        const flat = across(axis);
        const length = flat ? plot.w : plot.h;
        let size = 0;
        if (isValue(axis)) {
          this.scale(axis, groups, length);
          axis.labels = this.ticks(axis).map((v) => formatValue(v, axis.format));
          if (shown(axis)) size = (flat ? this.height(axis.text) : Math.max(...axis.labels.map((l) => this.width(l, axis.text)))) + 5;
        } else {
          axis.labels = names;
          if (shown(axis)) size = this.categoryRoom(axis, length / count, flat, flat ? area.h * 0.4 : area.w * 0.4) + 5;
        }
        const low = val(kid(axis.node, "tickLblPos"));
        const partner = axes.find((a) => a.id === axis.crossId);
        if (partner && isValue(partner) && !partner.log && partner.max > partner.min && (low === null || low === "nextTo")) {
          // Labels beside an axis that crosses in the middle use room inside the plot.
          const inside = Math.min(Math.max(0, -partner.min), partner.max - partner.min) / (partner.max - partner.min);
          size = Math.max(0, size - (partner.reversed ? 1 - inside : inside) * (flat ? plot.h : plot.w));
        }
        if (axis.title && !axis.hidden) size += this.height(axis.title.style) * axis.title.lines.length + 5;
        axis.room = size;
        // Labels move to the other side when the crossing axis runs backwards.
        const opposite = low === "high" || (low !== "low" && partner?.reversed);
        const side = (opposite ? ({ l: "r", r: "l", t: "b", b: "t" } as const) : ({ l: "l", r: "r", t: "t", b: "b" } as const))[axis.position as "l"] ?? "b";
        axis.position = axis.position.slice(0, 1);
        room[side as "l"] = Math.max(room[side as "l"], size);
      }
      if (manual?.inner && manual.x !== undefined && manual.w !== undefined) Object.assign(plot, { x: manual.x, y: manual.y ?? area.y, w: manual.w, h: manual.h ?? area.h });
      else {
        const outer = manual && manual.w !== undefined ? { x: manual.x ?? area.x, y: manual.y ?? area.y, w: manual.w, h: manual.h ?? area.h } : area;
        const half = this.height(this.base) / 2;
        const topPad = Math.max(room.t, half);
        const rightPad = Math.max(room.r, axes.some((a) => isValue(a) && across(a) && shown(a)) ? this.width(axes.find((a) => isValue(a) && across(a))!.labels.at(-1) ?? "", this.base) / 2 : 0);
        Object.assign(plot, { x: outer.x + room.l, y: outer.y + topPad, w: Math.max(10, outer.w - room.l - rightPad), h: Math.max(10, outer.h - topPad - room.b) });
      }
    }

    const at = (axis: Axis, v: number): number => {
      const t = axis.log ? Math.log(Math.max(v, axis.min) / axis.min) / Math.log(axis.max / axis.min) : (v - axis.min) / (axis.max - axis.min);
      const f = axis.reversed ? 1 - t : t;
      return across(axis) ? plot.x + f * plot.w : plot.y + (1 - f) * plot.h;
    };
    const between = (axis: Axis | undefined) => {
      const value = axes.find((a) => a.id === axis?.crossId) ?? main.find(isValue);
      return val(kid(value?.node, "crossBetween")) !== "midCat" || groups.some((g) => g.kind === "barChart");
    };
    const middle = (axis: Axis | undefined, i: number): number => {
      const slot = between(axis) ? (i + 0.5) / count : count > 1 ? i / (count - 1) : 0.5;
      const f = axis?.reversed ? 1 - slot : slot;
      return !axis || across(axis) ? plot.x + f * plot.w : plot.y + (1 - f) * plot.h;
    };

    const background = await readFill(kid(plotArea, "spPr"), this.ctx);
    this.rect(plot, background, await readStroke(kid(plotArea, "spPr", "ln"), this.ctx, null));

    // Gridlines behind everything.
    for (const axis of axes) {
      const grid = kid(axis.node, "majorGridlines");
      if (!grid || axis.hidden && !isValue(axis)) continue;
      const pen = await readStroke(kid(grid, "spPr", "ln"), this.ctx, { color: this.line, width: 0.75 });
      const places = isValue(axis) ? this.ticks(axis).map((v) => at(axis, v)) : Array.from({ length: count + 1 }, (_, i) => (across(axis) ? plot.x + (i / count) * plot.w : plot.y + (i / count) * plot.h));
      for (const p of places) this.stroke(across(axis) ? [["M", p, plot.y], ["L", p, plot.y + plot.h]] : [["M", plot.x, p], ["L", plot.x + plot.w, p]], pen);
    }

    // Series: areas first, then bars, lines and points on top.
    const rank = (g: Group) => ["areaChart", "barChart", "stockChart", "lineChart", "scatterChart", "bubbleChart"].indexOf(g.kind);
    const after: (() => Promise<void>)[] = [];
    for (const g of [...groups].sort((a, b) => rank(a) - rank(b))) {
      const valueAxis = scatter ? g.axes[1] : g.axes.find(isValue);
      const categoryAxis = scatter ? g.axes[0] : g.axes.find((a) => !isValue(a));
      if (!valueAxis) continue;
      const zero = valueAxis.log ? valueAxis.min : Math.min(Math.max(0, valueAxis.min), valueAxis.max);
      const clampV = (v: number) => Math.min(Math.max(v, valueAxis.min), valueAxis.max);
      const up = new Array(count).fill(0);
      const down = new Array(count).fill(0);
      const totals = Array.from({ length: count }, (_, i) => g.series.reduce((sum, s) => sum + Math.abs(s.values[i] ?? 0), 0) || 1);
      const stackedAt = (s: Series, i: number): [number, number] | null => {
        const raw = s.values[i];
        if (raw === null || raw === undefined) return null;
        if (!g.stacked) return [zero, raw];
        const v = g.percent ? raw / totals[i] : raw;
        const pile = v >= 0 ? up : down;
        const from = pile[i];
        pile[i] += v;
        return [from, pile[i]];
      };

      if (g.kind === "barChart") {
        const flat = g.horizontal;
        const band = (flat ? plot.h : plot.w) / count;
        const gap = num(kid(g.node, "gapWidth"), 150) / 100;
        const overlap = num(kid(g.node, "overlap"), g.stacked ? 100 : 0) / 100;
        const lanes = g.stacked ? 1 : g.series.length;
        const size = band / (lanes - (lanes - 1) * overlap + gap);
        const spread = size * (lanes - (lanes - 1) * overlap);
        g.series.forEach((s, n) => {
          s.values.forEach((_, i) => {
            const range = stackedAt(s, i);
            if (!range) return;
            const centre = middle(categoryAxis, i);
            const direction = (flat ? -1 : 1) * (categoryAxis?.reversed ? -1 : 1);
            const lane = g.stacked ? 0 : n * size * (1 - overlap);
            const start = centre + direction * (-spread / 2 + lane + (direction < 0 ? size : 0));
            const [a, b] = [at(valueAxis, clampV(range[0])), at(valueAxis, clampV(range[1]))];
            const own = s.points.get(i);
            const fill = own?.fill === undefined ? s.fill : own.fill;
            const r: Area = flat ? { x: Math.min(a, b), y: start, w: Math.abs(b - a), h: size } : { x: start, y: Math.min(a, b), w: size, h: Math.abs(b - a) };
            this.rect(r, fill, own?.stroke === undefined ? s.stroke : own.stroke);
            after.push(() => this.barLabel(g, s, i, r, flat, range[1] >= range[0]));
          });
        });
      } else if (g.kind === "areaChart") {
        const shapes: [Series, [number, number][], [number, number][]][] = [];
        for (const s of g.series) {
          const top: [number, number][] = [];
          const bottom: [number, number][] = [];
          for (let i = 0; i < count; i++) {
            const range = stackedAt(s, i) ?? [zero, zero];
            const x = middle(categoryAxis, i);
            top.push([x, at(valueAxis, clampV(range[1]))]);
            bottom.push([x, at(valueAxis, clampV(range[0]))]);
          }
          shapes.push([s, top, bottom]);
        }
        for (const [s, top, bottom] of shapes) {
          this.paths.push({ segments: [...[...top, ...bottom.reverse()].map(([x, y], i): PathSegment => [i ? "L" : "M", x, y]), ["Z"]], fill: s.fill ? this.solid(s.fill) : undefined, stroke: s.stroke ?? undefined });
        }
      } else if (g.kind === "bubbleChart") {
        const biggest = Math.max(...g.series.flatMap((s) => s.sizes), 1e-9);
        const most = (Math.min(plot.w, plot.h) / 8) * (num(kid(g.node, "bubbleScale"), 100) / 100);
        for (const s of g.series) {
          s.values.forEach((v, i) => {
            const x = this.xOf(s, i);
            if (v === null || x === null || !categoryAxis) return;
            const [cx, cy, r] = [at(categoryAxis, x), at(valueAxis, v), most * Math.sqrt(Math.max(0, s.sizes[i] ?? biggest) / biggest)];
            const fill = s.points.get(i)?.fill ?? s.fill;
            this.paths.push({ segments: circle(cx, cy, r), fill: fill ? this.solid(fill) : undefined, stroke: s.stroke ?? undefined });
            after.push(() => this.pointLabel(g, s, i, cx, cy, r));
          });
        }
      } else {
        const stock = g.kind === "stockChart";
        const spots = g.series.map((s) =>
          s.values.map((v, i): [number, number] | null => {
            const range = g.stacked ? stackedAt(s, i) : v === null ? null : ([zero, v] as [number, number]);
            const x = scatter ? this.xOf(s, i) : i;
            if (!range || x === null || (valueAxis.log && range[1] <= 0)) return null;
            return [scatter && categoryAxis ? at(categoryAxis, x) : middle(categoryAxis, i), at(valueAxis, range[1])];
          })
        );
        const connect = async (name: string, a: number, b: number) => {
          const node = kid(g.node, name);
          if (!node) return;
          const pen = await readStroke(kid(node, "spPr", "ln"), this.ctx, { color: this.color("tx1"), width: 0.75 });
          for (let i = 0; i < count; i++) {
            const ys = spots.map((p) => p[i]).filter((p): p is [number, number] => p !== null);
            if (ys.length < 2) continue;
            const list = name === "hiLowLines" ? [Math.min(...ys.map((p) => p[1])), Math.max(...ys.map((p) => p[1]))] : [ys[a][1], ys[b][1]];
            this.stroke([["M", ys[0][0], list[0]], ["L", ys[0][0], list[1]]], pen);
          }
        };
        await connect("hiLowLines", 0, 0);
        const bars = kid(g.node, "upDownBars");
        if (bars && spots.length > 1) {
          const size = plot.w / count / (1 + num(kid(bars, "gapWidth"), 150) / 100);
          const pen = { color: this.color("tx1"), width: 0.75 };
          const [upFill, downFill] = [await readFill(kid(bars, "upBars", "spPr"), this.ctx), await readFill(kid(bars, "downBars", "spPr"), this.ctx)];
          for (let i = 0; i < count; i++) {
            const [open, close] = [spots[0][i], spots[spots.length - 1][i]];
            if (!open || !close) continue;
            const rises = close[1] < open[1];
            this.rect({ x: open[0] - size / 2, y: Math.min(open[1], close[1]), w: size, h: Math.abs(open[1] - close[1]) }, rises ? (upFill ?? { color: this.color("bg1") }) : (downFill ?? { color: this.color("tx1") }), pen);
          }
        }
        g.series.forEach((s, n) => {
          const gaps = val(kid(this.root, "chart", "dispBlanksAs")) !== "span";
          const runs: [number, number][][] = [[]];
          for (const p of spots[n]) {
            if (p) runs[runs.length - 1].push(p);
            else if (gaps && runs[runs.length - 1].length) runs.push([]);
          }
          if (s.stroke && !(stock && !kid(s.node, "spPr", "ln"))) for (const run of runs) if (run.length > 1) this.stroke(s.smooth ? curve(run) : run.map(([x, y], i): PathSegment => [i ? "L" : "M", x, y]), s.stroke);
          spots[n].forEach((p, i) => {
            if (!p) return;
            if (s.marker) this.mark(s.points.get(i)?.fill ? { ...s.marker, fill: s.points.get(i)!.fill! } : s.marker, p[0], p[1]);
            after.push(() => this.pointLabel(g, s, i, p[0], p[1], s.marker ? s.marker.size / 2 : 0));
          });
        });
      }
      for (const s of g.series) this.trend(s, (x) => (scatter && categoryAxis ? at(categoryAxis, x) : middle(categoryAxis, x - 1)), (v) => at(valueAxis, clampV(v)));
    }

    // Axis lines and labels.
    for (const axis of axes) {
      if (axis.hidden || axis.kind === "serAx") continue;
      const flat = across(axis);
      const partner = axes.find((a) => a.id === axis.crossId);
      const crosses = val(kid(axis.node, "crosses"));
      let where: number;
      if (partner && isValue(partner)) {
        const v = kid(axis.node, "crossesAt") ? num(kid(axis.node, "crossesAt"), 0) : crosses === "max" ? partner.max : crosses === "min" ? partner.min : partner.log ? partner.min : Math.min(Math.max(0, partner.min), partner.max);
        where = at(partner, v);
      } else {
        const far = crosses === "max" !== Boolean(partner?.reversed);
        where = flat ? (far ? plot.y : plot.y + plot.h) : far ? plot.x + plot.w : plot.x;
      }
      const pen = await readStroke(kid(axis.node, "spPr", "ln"), this.ctx, { color: this.line, width: 0.75 });
      this.stroke(flat ? [["M", plot.x, where], ["L", plot.x + plot.w, where]] : [["M", where, plot.y], ["L", where, plot.y + plot.h]], pen);

      const label = val(kid(axis.node, "tickLblPos")) ?? "nextTo";
      const farSide = flat ? where < plot.y + plot.h / 2 && (crosses === "max" || Boolean(partner?.reversed)) : where > plot.x + plot.w / 2;
      const high = label === "high" || (label === "nextTo" && farSide);
      const base = label === "low" ? (flat ? plot.y + plot.h : plot.x) : label === "high" ? (flat ? plot.y : plot.x + plot.w) : where;
      const out = high ? (flat ? -1 : 1) : flat ? 1 : -1;
      const mark = val(kid(axis.node, "majorTickMark")) ?? "out";
      if (mark !== "none" && pen) {
        const places = isValue(axis) ? this.ticks(axis).map((v) => at(axis, v)) : between(axis) ? Array.from({ length: count + 1 }, (_, i) => (flat ? plot.x + (i / count) * plot.w : plot.y + (i / count) * plot.h)) : names.map((_, i) => middle(axis, i));
        const [from, to] = [mark === "in" || mark === "cross" ? -3 * out : 0, mark === "out" || mark === "cross" ? 3 * out : 0];
        if (places.length < 120) for (const p of places) this.stroke(flat ? [["M", p, where + from], ["L", p, where + to]] : [["M", where + from, p], ["L", where + to, p]], pen);
      }
      if (label !== "none") {
        const places = isValue(axis) ? this.ticks(axis).map((v) => at(axis, v)) : names.map((_, i) => middle(axis, i));
        axis.labels.forEach((text, i) => {
          if (!text || (!isValue(axis) && i % axis.every !== 0)) return;
          if (flat) {
            const y = base + 5 * out;
            if (axis.rotate === 0) this.write(isValue(axis) ? [text] : this.wrap(text, axis.text, (plot.w / count) * axis.every - 2), axis.text, places[i], y, 0.5, out > 0 ? 0 : 1);
            else this.turned(text, axis.text, places[i], y, axis.rotate, out > 0);
          } else this.write(isValue(axis) ? [text] : this.wrap(text, axis.text, area.w * 0.4), axis.text, base + 5 * out, places[i], out < 0 ? 1 : 0, 0.5);
        });
      }
      if (axis.title) {
        const s = axis.title.style;
        const given = this.manual(kid(axis.node, "title", "layout"));
        const upright = Number(attr(kid(axis.node, "title", "tx", "rich", "bodyPr"), "rot") ?? (flat ? 0 : -5400000)) / 60000;
        const deep = this.height(s) * axis.title.lines.length;
        const rim = flat ? (out > 0 ? plot.y + plot.h : plot.y) : out > 0 ? plot.x + plot.w : plot.x;
        if (flat) this.write(axis.title.lines, s, given?.x ?? plot.x + plot.w / 2, given?.y ?? rim + out * axis.room, given?.x !== undefined ? 0 : 0.5, given?.y !== undefined ? 0 : out > 0 ? 1 : 0);
        else this.write(axis.title.lines, s, rim + out * (axis.room - deep / 2), plot.y + plot.h / 2, 0.5, 0.5, upright || (axis.title.lines.join("").length > 3 ? -90 : 0));
      }
    }
    for (const label of after) await label();
  }

  /** Chooses how category names fit: wrapped, slanted, upright, or only some of them. Returns the room they need. */
  private categoryRoom(axis: Axis, band: number, flat: boolean, most: number): number {
    const s = axis.text;
    const line = this.height(s);
    const skip = num(kid(axis.node, "tickLblSkip"), 0);
    axis.rotate = 0;
    axis.every = 1;
    if (!flat) {
      axis.every = skip || Math.max(1, Math.ceil(line / band));
      return Math.min(most, Math.max(0, ...axis.labels.map((l) => Math.max(...this.wrap(l, s, most).map((t) => this.width(t, s))))));
    }
    const fixed = attr(kid(axis.node, "txPr", "bodyPr"), "rot");
    const angle = fixed !== null && Math.abs(Number(fixed)) <= 5400000 ? Number(fixed) / 60000 : null;
    const words = Math.max(0, ...axis.labels.flatMap((l) => l.split(/\s+/)).map((x) => this.width(x, s)));
    const longest = Math.max(0, ...axis.labels.map((l) => this.width(l, s)));
    const lines = () => Math.max(1, ...axis.labels.map((l) => this.wrap(l, s, band * axis.every - 2).length));
    if (angle === 0 || (angle === null && words <= band - 2 && lines() <= 4)) {
      if (skip || words > band - 2) axis.every = skip || Math.max(1, Math.ceil((words + 4) / band));
      return Math.min(most, lines() * line);
    }
    if (angle === null && axis.labels.length > 25 && longest < band * Math.ceil(axis.labels.length / 12)) {
      // Long lists such as dates: show every few names.
      axis.every = skip || Math.ceil((longest + 6) / band);
      return line;
    }
    axis.rotate = angle ?? (band >= line * 1.1 ? -45 : -90);
    axis.every = skip || Math.max(1, Math.ceil((line * (Math.abs(axis.rotate) < 60 ? 1.1 : 0.95)) / band));
    const rad = (Math.abs(axis.rotate) * Math.PI) / 180;
    return Math.min(most, longest * Math.sin(rad) + line * Math.cos(rad));
  }

  /** Slanted label whose end (or start) touches the axis at (x, y). */
  private turned(text: string, s: TextStyle, x: number, y: number, angle: number, below: boolean) {
    const [w, h] = [this.width(text, s), this.height(s)];
    const rad = (angle * Math.PI) / 180;
    // Text rising to the right ends at the tick; text falling to the right starts there.
    const ends = angle < 0 === below;
    const reach = w / 2;
    const upright = Math.abs(Math.abs(angle) - 90) < 1;
    const cx = x + (ends ? -1 : 1) * reach * Math.cos(rad);
    const cy = y + (below ? 1 : -1) * (reach * Math.abs(Math.sin(rad)) + (upright ? 0 : (h / 2) * Math.cos(rad)));
    this.write([text], s, cx, cy, 0.5, 0.5, angle);
  }

  private trend(s: Series, x: (v: number) => number, y: (v: number) => number) {
    for (const node of kids(s.node, "trendline")) {
      if (val(kid(node, "trendlineType")) !== "linear") continue;
      const points = s.values.map((v, i) => [this.xOf(s, i), v] as const).filter((p): p is readonly [number, number] => p[0] !== null && p[1] !== null);
      if (points.length < 2) continue;
      const mean = (k: 0 | 1) => points.reduce((sum, p) => sum + p[k], 0) / points.length;
      const [mx, my] = [mean(0), mean(1)];
      const slope = points.reduce((sum, p) => sum + (p[0] - mx) * (p[1] - my), 0) / (points.reduce((sum, p) => sum + (p[0] - mx) ** 2, 0) || 1);
      const [a, b] = [Math.min(...points.map((p) => p[0])) - num(kid(node, "backward"), 0), Math.max(...points.map((p) => p[0])) + num(kid(node, "forward"), 0)];
      this.stroke([["M", x(a), y(my + slope * (a - mx))], ["L", x(b), y(my + slope * (b - mx))]], { color: s.color, width: 1.5, dash: [2, 2] });
    }
  }

  // --- data labels ---

  private labelSettings(g: Group, s: Series, i: number): { get: (name: string) => Element | undefined; own?: Element; group?: Element } | null {
    const group = s.labels ?? kid(g.node, "dLbls");
    const own = kids(s.labels, "dLbl").find((d) => num(kid(d, "idx"), -1) === i);
    if (isOn(kid(own, "delete")) || (!own && isOn(kid(group, "delete")))) return null;
    const get = (name: string) => kid(own, name) ?? kid(group, name);
    const wanted = ["showVal", "showCatName", "showSerName", "showPercent", "showBubbleSize"].some((n) => isOn(get(n)));
    return wanted || kid(own, "tx") ? { get, own, group } : null;
  }

  private labelText(g: Group, s: Series, i: number, get: (name: string) => Element | undefined, own?: Element): string[] {
    const rich = kid(own, "tx", "rich");
    if (rich) return this.rich(rich);
    const v = s.values[i] ?? 0;
    const fmt = get("numFmt");
    const linked = !fmt || /^(1|true)$/.test(attr(fmt, "sourceLinked") ?? "0");
    const format = linked ? s.format : (attr(fmt, "formatCode") ?? "General");
    const parts: string[] = [];
    if (isOn(get("showSerName"))) parts.push(s.name);
    if (isOn(get("showCatName"))) parts.push(String(s.categories[i] ?? i + 1));
    if (isOn(get("showVal"))) parts.push(formatValue(g.kind === "bubbleChart" && isOn(get("showBubbleSize")) ? (s.sizes[i] ?? v) : v, format));
    if (isOn(get("showPercent"))) {
      const total = s.values.reduce<number>((sum, x) => sum + Math.abs(x ?? 0), 0) || 1;
      parts.push(formatValue(Math.abs(v) / total, !linked && /%/.test(format) ? format : "0%"));
    }
    const separator = get("separator")?.textContent;
    return (separator ? parts.join(separator) : parts.join(/^(pie|doughnut)/.test(g.kind) ? "\n" : "; ")).split("\n");
  }

  private async labelStyles(groups: Group[]): Promise<TextStyle[]> {
    const nodes = groups.flatMap((g) => [kid(g.node, "dLbls"), ...g.series.flatMap((s) => [s.labels, ...kids(s.labels, "dLbl")])]);
    return Promise.all(nodes.filter((n): n is Element => n !== undefined).map((n) => this.style(this.base, kid(n, "tx", "rich") ?? kid(n, "txPr"))));
  }

  private async label(g: Group, s: Series, i: number, put: (lines: string[], style: TextStyle, position: string | null) => void) {
    const found = this.labelSettings(g, s, i);
    if (!found) return;
    const style = await this.style(await this.style(this.base, kid(found.group, "txPr")), kid(found.own, "tx", "rich") ?? kid(found.own, "txPr"));
    put(this.labelText(g, s, i, found.get, found.own), style, val(found.get("dLblPos")));
  }

  private barLabel(g: Group, s: Series, i: number, r: Area, flat: boolean, positive: boolean) {
    return this.label(g, s, i, (lines, style, position) => {
      const where = position ?? (g.stacked ? "ctr" : "outEnd");
      const [cx, cy] = [r.x + r.w / 2, r.y + r.h / 2];
      if (where === "ctr") return void this.write(lines, style, cx, cy, 0.5, 0.5);
      const outside = where === "outEnd";
      if (flat) {
        const end = where === "inBase" !== positive ? r.x + r.w : r.x;
        const right = end > cx;
        this.write(lines, style, end + (right === outside ? 3 : -3), cy, right === outside ? 0 : 1, 0.5);
      } else {
        const end = where === "inBase" !== positive ? r.y : r.y + r.h;
        const top = end <= cy;
        this.write(lines, style, cx, end + (top === outside ? -1 : 1), 0.5, top === outside ? 1 : 0);
      }
    });
  }

  private pointLabel(g: Group, s: Series, i: number, x: number, y: number, r: number) {
    return this.label(g, s, i, (lines, style, position) => {
      const where = position ?? (g.kind === "bubbleChart" ? "ctr" : "r");
      if (where === "ctr") this.write(lines, style, x, y, 0.5, 0.5);
      else if (where === "t") this.write(lines, style, x, y - r - 1, 0.5, 1);
      else if (where === "b") this.write(lines, style, x, y + r + 1, 0.5, 0);
      else if (where === "l") this.write(lines, style, x - r - 3, y, 1, 0.5);
      else this.write(lines, style, x + r + 3, y, 0, 0.5);
    });
  }

  // --- pies and radars ---

  private async pie(g: Group, area: Area, manual: (Partial<Area> & { inner: boolean }) | null) {
    const ring = g.kind === "doughnutChart";
    const outside = g.series.some((s) => s.values.some((_, i) => {
      const f = this.labelSettings(g, s, i);
      return f && /outEnd|bestFit/.test(val(f.get("dLblPos")) ?? "bestFit") && !ring;
    }));
    const box: Area = manual?.w !== undefined ? { x: manual.x ?? area.x, y: manual.y ?? area.y, w: manual.w, h: manual.h ?? area.h } : area;
    const spread = Math.max(0, ...g.series.map((s) => Math.max(s.explosion, ...[...s.points.values()].map((p) => p.explosion)))) / 100;
    let radius = Math.min(box.w, box.h) / 2 / (1 + spread);
    if (outside && manual?.w === undefined) radius -= this.height(this.base) * 1.2;
    radius = Math.max(4, radius);
    const [cx, cy] = [box.x + box.w / 2, box.y + box.h / 2];
    const start = num(kid(g.node, "firstSliceAng"), 0);
    const hole = ring ? num(kid(g.node, "holeSize"), 50) / 100 : 0;
    const rings = ring ? g.series : g.series.slice(0, 1);
    const thick = (radius * (1 - hole)) / rings.length;
    for (const [n, s] of rings.entries()) {
      const outer = ring ? radius * hole + thick * (n + 1) : radius;
      const inner = ring ? outer - thick : 0;
      const total = s.values.reduce<number>((sum, v) => sum + Math.abs(v ?? 0), 0);
      if (total <= 0) continue;
      let angle = start - 90;
      for (const [i, v] of s.values.entries()) {
        const sweep = (Math.abs(v ?? 0) / total) * 360;
        if (sweep === 0) continue;
        const middle = ((angle + sweep / 2) * Math.PI) / 180;
        const own = s.points.get(i);
        const move = ((own?.explosion || s.explosion) / 100) * radius;
        const [ox, oy] = [cx + Math.cos(middle) * move, cy + Math.sin(middle) * move];
        const segments: PathSegment[] = [...arc(ox, oy, outer, angle, sweep, "M"), ...(inner > 0 ? arc(ox, oy, inner, angle + sweep, -sweep, sweep > 359.99 ? "M" : "L") : sweep > 359.99 ? [] : ([["L", ox, oy]] as PathSegment[])), ["Z"]];
        const fill = own?.fill === undefined ? s.fill : own.fill;
        this.paths.push({ segments, fill: fill ? this.solid(fill) : undefined, stroke: (own?.stroke === undefined ? s.stroke : own.stroke) ?? undefined });
        await this.label(g, s, i, (lines, style, position) => {
          const wide = Math.max(...lines.map((l) => this.width(l, style)));
          const tall = lines.length * this.height(style);
          const at = ring ? "ctr" : (position ?? "bestFit");
          const fits = Math.min(wide, tall * 2) < outer * 0.6 * (sweep / 60) && wide < outer * 0.8;
          const out = at === "outEnd" || (at === "bestFit" && !fits);
          const reach = ring ? (outer + inner) / 2 : at === "ctr" ? outer * 0.55 : at === "inEnd" ? outer - Math.max(tall, wide * 0.5) / 2 - 3 : out ? outer + 3 : outer * 0.68;
          const [x, y] = [ox + Math.cos(middle) * reach, oy + Math.sin(middle) * reach];
          this.write(lines, style, x, y, out ? 0.5 - Math.cos(middle) / 2 : 0.5, out ? 0.5 - Math.sin(middle) / 2 : 0.5);
        });
        angle += sweep;
      }
    }
  }

  private async radar(g: Group, area: Area, axes: Axis[]) {
    const value = axes.find((a) => a.kind === "valAx");
    const names = g.series[0]?.categories ?? [];
    const count = Math.max(...g.series.map((s) => s.values.length), names.length, 3);
    const text = axes.find((a) => a.kind !== "valAx")?.text ?? this.base;
    const side = Math.max(0, ...names.map((n) => this.width(String(n), text)));
    const radius = Math.max(8, Math.min(area.w / 2 - side - 4, area.h / 2 - this.height(text) - 4));
    const [cx, cy] = [area.x + area.w / 2, area.y + area.h / 2];
    if (!value) return;
    this.scale(value, groups(g, value), radius);
    const at = (i: number, v: number): [number, number] => {
      const r = ((Math.min(Math.max(v, value.min), value.max) - value.min) / (value.max - value.min)) * radius;
      const a = (i / count) * Math.PI * 2 - Math.PI / 2;
      return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    };
    const polygon = (list: [number, number][]): PathSegment[] => [...list.map(([x, y], i): PathSegment => [i ? "L" : "M", x, y]), ["Z"]];
    const grid = kid(value.node, "majorGridlines");
    const pen = await readStroke(kid(grid, "spPr", "ln"), this.ctx, { color: this.line, width: 0.75 });
    const ticks = this.ticks(value);
    if (grid) for (const t of ticks) this.stroke(polygon(Array.from({ length: count }, (_, i) => at(i, t))), pen);
    for (let i = 0; i < count; i++) this.stroke([["M", cx, cy], ["L", ...at(i, value.max)]], pen);
    const filled = val(kid(g.node, "radarStyle")) === "filled";
    for (const s of g.series) {
      const spots = Array.from({ length: count }, (_, i) => at(i, s.values[i] ?? value.min));
      this.paths.push({ segments: polygon(spots), fill: filled ? this.solid(s.fill ?? { color: s.color }) : undefined, stroke: s.stroke ?? undefined });
      if (s.marker) for (const [x, y] of spots) this.mark(s.marker, x, y);
    }
    if (!value.hidden) for (const t of ticks) this.write([formatValue(t, value.format)], value.text, cx - 4, at(0, t)[1], 1, 0.5);
    names.forEach((n, i) => {
      const a = (i / count) * Math.PI * 2 - Math.PI / 2;
      this.write([String(n)], text, cx + (radius + 4) * Math.cos(a), cy + (radius + 4) * Math.sin(a), 0.5 - Math.cos(a) / 2, 0.5 - Math.sin(a) / 2);
    });
  }
}

/** The radar chart has one group; its value axis must count as used by it. */
const groups = (g: Group, axis: Axis): Group[] => [g.axes.includes(axis) ? g : { ...g, axes: [...g.axes, axis] }];

function arc(cx: number, cy: number, r: number, start: number, sweep: number, move: "M" | "L"): PathSegment[] {
  const steps = Math.max(1, Math.ceil(Math.abs(sweep) / 45));
  const step = ((sweep / steps) * Math.PI) / 180;
  const k = (4 / 3) * Math.tan(step / 4);
  let a = (start * Math.PI) / 180;
  const out: PathSegment[] = [[move, cx + r * Math.cos(a), cy + r * Math.sin(a)]];
  for (let i = 0; i < steps; i++) {
    const b = a + step;
    out.push(["C", cx + r * (Math.cos(a) - k * Math.sin(a)), cy + r * (Math.sin(a) + k * Math.cos(a)), cx + r * (Math.cos(b) + k * Math.sin(b)), cy + r * (Math.sin(b) - k * Math.cos(b)), cx + r * Math.cos(b), cy + r * Math.sin(b)]);
    a = b;
  }
  return out;
}
const circle = (cx: number, cy: number, r: number): PathSegment[] => [...arc(cx, cy, r, 0, 360, "M"), ["Z"]];

/** Smooth line through every point. */
function curve(points: [number, number][]): PathSegment[] {
  const out: PathSegment[] = [["M", ...points[0]]];
  for (let i = 0; i < points.length - 1; i++) {
    const [p0, p1, p2, p3] = [points[Math.max(0, i - 1)], points[i], points[i + 1], points[Math.min(points.length - 1, i + 2)]];
    out.push(["C", p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]]);
  }
  return out;
}

/** `framed`: Excel and Word charts are white with a thin border unless the file says otherwise. */
export async function renderChart(host: LayoutHost, ctx: DrawingContext, part: string, w: number, h: number, framed = false): Promise<HTMLElement | null> {
  const root = (await ctx.pkg.xml(part))?.documentElement;
  if (!root || w < 8 || h < 8) return null;
  return new ChartRenderer(host, { ...ctx, part }, root, w, h).draw(framed);
}
