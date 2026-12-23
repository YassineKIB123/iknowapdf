import { attachVector } from "./display-list";
import type { PathSegment, Rgba, VectorShape } from "./display-list";
import type { DrawingContext } from "./drawing";
import { turnCells } from "./drawing-table";
import { declareFonts, fontStack, naturalLineHeight } from "./fonts";
import { drawNode } from "./graphics";
import { createLayoutHost, el, imagesReady, PX, px } from "./layout-host";
import type { LayoutHost } from "./layout-host";
import { attr, cssColor, emu, find, hexToRgba, kid, kids } from "./ooxml";
import type { ColorScheme } from "./ooxml";
import { writePdf } from "./pdf-writer";
import type { FlowSection, PageBox, PageFurniture } from "./pdf-writer";
import { fitNumber, isPlainNumber, showValue } from "./sheet-format";
import { inRange, parseRange, plainStyle } from "./sheet-model";
import type { Cell, CellBorder, CellExtra, CellFont, CellRange, CellStyle, Sheet, SheetPage, Workbook } from "./sheet-model";
import { drawable, NO_FLIP, place, shrinkTexts } from "./shapes";
import type { Placement } from "./shapes";

/** Lays out sheets as pages: cells, borders, pictures and charts where the spreadsheet shows them. */

/** Space between a cell's edge and its text, in points. */
const PAD = 2;
/** Below this size a wide sheet is spread over several pages instead of shrunk further. */
const SMALLEST = 0.5;

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
const FIRST_LETTER = /[\p{L}]/u;
const isRtl = (text: string) => RTL.test(FIRST_LETTER.exec(text)?.[0] ?? "");
const isWhite = (c: Rgba) => c[0] > 0.995 && c[1] > 0.995 && c[2] > 0.995;
const upTo = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);

const LINES: Record<string, { width: number; css: string }> = {
  hair: { width: 0.3, css: "dotted" }, thin: { width: 0.6, css: "solid" }, medium: { width: 1.3, css: "solid" }, thick: { width: 2, css: "solid" }, double: { width: 2, css: "double" }, dotted: { width: 0.6, css: "dotted" }, dashed: { width: 0.6, css: "dashed" },
  dashDot: { width: 0.6, css: "dashed" }, dashDotDot: { width: 0.6, css: "dashed" }, mediumDashed: { width: 1.3, css: "dashed" }, mediumDashDot: { width: 1.3, css: "dashed" }, mediumDashDotDot: { width: 1.3, css: "dashed" }, slantDashDot: { width: 1.3, css: "dashed" },
};
const lineOf = (b: CellBorder) => LINES[b.style] ?? LINES.thin;
const GRID: CellBorder = { style: "grid", color: [0.8, 0.8, 0.8, 1] };
LINES.grid = { width: 0.4, css: "solid" };

/** One cell's text, measured and placed. Positions are in points from the area's top left. */
interface CellText {
  row: number;
  column: number;
  merge: CellRange | null;
  cell: Cell;
  style: CellStyle;
  element: HTMLElement;
  /** Text at the left edge of an accounting format. */
  leader: HTMLElement | null;
  kind: "number" | "text" | "middle";
  align: "left" | "center" | "right";
  wrap: boolean;
  width: number;
  height: number;
  /** Visible part. */
  x0: number;
  x1: number;
  left: number;
  top: number;
  clip: boolean;
}

interface Anchor {
  node: Element;
  from: { row: number; column: number; x: number; y: number } | null;
  to: { row: number; column: number; x: number; y: number } | null;
  at: { x: number; y: number };
  size: { w: number; h: number };
}

/** A run of columns printed side by side on one page. */
interface Segment {
  x0: number;
  x1: number;
  /** Where it goes on the page. */
  at: number;
}

class AreaLayout {
  private readonly rows: number[] = [];
  private readonly columns: number[] = [];
  /** Left edge of each visible column and top edge of each visible row, plus the end. */
  private xs: number[] = [0];
  private ys: number[] = [0];
  private readonly rowAt = new Map<number, number>();
  private readonly columnAt = new Map<number, number>();
  private readonly texts: CellText[] = [];
  private readonly covered = new Map<string, CellRange>();
  private styles: CellStyle[][] = [];
  private readonly extras: { row: number; column: number; extra: CellExtra }[] = [];
  private anchors: Anchor[] = [];
  private gridlines = false;
  private page: SheetPage;
  private scale = 1;
  private used = 0;
  private readonly hiddenEdges = new Set<string>();

  constructor(private readonly host: LayoutHost, private readonly book: Workbook, private readonly sheet: Sheet, private range: CellRange, private readonly look: Looks, private readonly wholeSheet: boolean) {
    this.page = { ...sheet.page, margin: { ...sheet.page.margin } };
  }

  private cell = (r: number, c: number) => this.sheet.rows.get(r)?.get(c);

  /** Step 1: finds what is visible and creates the text elements. */
  async collect(holder: HTMLElement): Promise<void> {
    const { sheet } = this;
    this.anchors = await this.readAnchors();
    if (this.wholeSheet) {
      for (const a of this.anchors)
        if (a.to) {
          this.range.r2 = Math.max(this.range.r2, a.to.y > 1 ? a.to.row : a.to.row - 1);
          this.range.c2 = Math.max(this.range.c2, a.to.x > 1 ? a.to.column : a.to.column - 1);
        }
    }
    const { r1, c1, r2, c2 } = this.range;
    for (const r of upTo(r1, r2)) {
      const height = sheet.heights.get(r);
      if (height ? height.height > 0 : !sheet.hideOtherRows) {
        this.rowAt.set(r, this.rows.length);
        this.rows.push(r);
      }
    }
    for (const c of upTo(c1, c2))
      if ((sheet.widths.get(c) ?? sheet.defaultWidth) > 0) {
        this.columnAt.set(c, this.columns.length);
        this.columns.push(c);
      }
    for (const merge of sheet.merges) {
      const inside = { r1: Math.max(merge.r1, r1), r2: Math.min(merge.r2, r2), c1: Math.max(merge.c1, c1), c2: Math.min(merge.c2, c2) };
      if (inside.r1 > inside.r2 || inside.c1 > inside.c2 || (merge.r1 === merge.r2 && merge.c1 === merge.c2)) continue;
      for (const r of upTo(inside.r1, inside.r2)) for (const c of upTo(inside.c1, inside.c2)) this.covered.set(`${r}|${c}`, merge);
    }

    const plain = plainStyle(this.book.font);
    let decorated = false;
    this.styles = this.rows.map((r) => {
      const rowStyle = sheet.rowStyles.get(r);
      return this.columns.map((c) => {
        const merge = this.covered.get(`${r}|${c}`);
        const cell = this.cell(r, c);
        const styled = cell || (sheet.styledAreas.length > 0 && sheet.styledAreas.some((a) => inRange(a, r, c)));
        let style = cell?.style ?? rowStyle ?? sheet.columnStyles.get(c) ?? plain;
        if (styled) style = sheet.restyle(r, c, cell, style);
        if (merge && (merge.r1 !== r || merge.c1 !== c)) {
          const main = this.cell(merge.r1, merge.c1);
          style = { ...style, fill: main ? sheet.restyle(merge.r1, merge.c1, main, main.style).fill : null };
        }
        if ((style.fill && !isWhite(style.fill)) || style.borders.top || style.borders.bottom || style.borders.left || style.borders.right) decorated = true;
        const extra = cell && sheet.extras(r, c, cell);
        if (extra) this.extras.push({ row: r, column: c, extra });
        if (cell && cell.value !== null && !extra?.hideValue && (!merge || (merge.r1 === r && merge.c1 === c))) this.addText(holder, r, c, cell, style, merge ?? null);
        return style;
      });
    });
    // Without any lines or colours the rows are hard to follow: show the light grid the screen has.
    const share = this.texts.length / (this.rows.length * this.columns.length);
    this.gridlines = this.page.gridlines || (!decorated && sheet.gridlines && this.anchors.length === 0 && this.rows.length > 2 && this.columns.length > 1 && share > 0.5);
  }

  private addText(holder: HTMLElement, row: number, column: number, cell: Cell, style: CellStyle, merge: CellRange | null) {
    const { document } = this.host;
    const value = cell.value!;
    const shown = cell.shown !== undefined ? { text: cell.shown } : cell.parts ? { text: String(value) } : showValue(value, style.format, this.book.date1904);
    if (!shown.text.replace(/\u0002./g, "").trim() && !("left" in shown && shown.left?.trim())) return;
    const kind = typeof value === "number" ? "number" : typeof value === "boolean" || cell.error ? "middle" : "text";
    const rtl = style.reading === 2 || (style.reading === 0 && kind === "text" && isRtl(shown.text));
    const horizontal = style.horizontal;
    const stacked = style.rotation === 255;
    const align = horizontal === "center" || horizontal === "centerContinuous" || horizontal === "distributed" || stacked ? "center" : horizontal === "right" ? "right" : horizontal === "general" ? (kind === "number" ? "right" : kind === "middle" ? "center" : rtl ? "right" : "left") : "left";
    const wrap = !stacked && kind !== "number" && (style.wrap || horizontal === "justify" || horizontal === "distributed" || style.vertical === "justify");
    const make = (text: string) => {
      const element = el(document, "div", { textAlign: horizontal === "justify" || horizontal === "distributed" ? "justify" : align });
      element.className = this.look.font(style.font);
      if (shown && "color" in shown && shown.color) element.style.color = cssColor(shown.color);
      if (rtl) element.dir = "rtl";
      if (cell.parts) for (const part of cell.parts) element.append(part.font ? this.look.span(part.text, part.font, style.font) : part.text);
      else if (stacked) element.append([...text].join("\n"));
      else if (text.includes("\u0002")) {
        for (const piece of text.split(/(\u0002[^])/u)) {
          if (piece.startsWith("\u0002")) element.append(el(document, "span", { visibility: "hidden" }, piece.slice(1)));
          else if (piece) element.append(piece);
        }
      } else element.append(text);
      holder.append(element);
      return element;
    };
    const element = make(wrap ? shown.text : cell.parts ? shown.text : shown.text.replace(/\n/g, kind === "text" ? "" : " "));
    const leader = "left" in shown && shown.left ? make(shown.left) : null;
    if (cell.link) element.dataset.href = cell.link;
    this.texts.push({ row, column, merge, cell, style, element, leader, kind, align, wrap, width: 0, height: 0, x0: 0, x1: 0, left: 0, top: 0, clip: false });
  }

  /** Step 2: text sizes without line breaks. All reads happen together, which keeps big sheets fast. */
  measure() {
    for (const t of this.texts) {
      const r = t.element.getBoundingClientRect();
      t.width = r.width / PX + (t.leader ? t.leader.getBoundingClientRect().width / PX + 3 : 0);
      t.height = r.height / PX;
    }
  }

  private widthOf = (c: number) => this.sheet.widths.get(c) ?? this.sheet.defaultWidth;

  /** Step 3: column widths, paper direction and scale, and which texts need line breaks. */
  arrange() {
    const { sheet, page } = this;
    if (sheet.autoWidth) this.fitColumns();
    const setColumns = () => {
      this.xs = [0];
      for (const c of this.columns) this.xs.push(this.xs[this.xs.length - 1] + this.widthOf(c));
    };
    setColumns();
    let used = this.xs[this.xs.length - 1];
    for (const a of this.anchors) if (this.wholeSheet && !a.to) used = Math.max(used, this.anchorBox(a).x + a.size.w);
    this.used = used;

    const printable = () => page.width - page.margin.left - page.margin.right;
    const turn = () => {
      [page.width, page.height] = [page.height, page.width];
    };
    if (page.fit || page.scale || this.breaks().length) {
      // The file says how it should be printed.
      if (page.scale) this.scale = page.scale;
      else if (page.fit?.width) this.scale = Math.min(1, (printable() * page.fit.width) / used);
      else this.scale = 1;
      if (this.breaks().length && !page.scale && !page.fit) {
        const edges = [0, ...this.breaks(), this.columns.length].map((i) => this.xs[i]);
        this.scale = Math.max(SMALLEST, Math.min(1, printable() / Math.max(...edges.slice(1).map((x, i) => x - edges[i]))));
      }
    } else if (used > printable() + 0.5) {
      const standing = page.width < page.height;
      if (standing && printable() / used < (page.orientation ? 0.7 : 0.8)) turn();
      const s = printable() / used;
      // Too many columns for one page: several pages side by side, at a size that can be read.
      this.scale = s >= SMALLEST ? Math.min(1, s) : 0.65;
    }

    // Long texts run over empty cells to their right, but not past the paper.
    const limit = Math.max(used, printable() / this.scale);
    // In right-to-left sheets the next column is on the left.
    const back = sheet.rtl ? "left" : "right";
    const icons = new Set(this.extras.filter((e) => e.extra.icon).map((e) => `${e.row}|${e.column}`));
    const empty = (r: number, c: number) => (this.cell(r, c)?.value ?? null) === null && !this.covered.has(`${r}|${c}`);
    for (const t of this.texts) {
      const at = this.columnAt.get(t.column) ?? 0;
      const span = t.merge ? this.spanOf(t.merge) : { from: at, to: at };
      let [x0, x1] = [this.xs[span.from], this.xs[span.to + 1]];
      const indent = t.style.indent * 6.5;
      const icon = icons.has(`${t.row}|${t.column}`) ? t.style.font.size + 1 : 0;
      const inner = x1 - x0 - PAD * 2 - (t.align === "center" ? 0 : indent) - icon;
      if (t.style.horizontal === "centerContinuous" && !t.merge) {
        for (let i = at + 1; i < this.columns.length && empty(t.row, this.columns[i]) && this.styles[this.rowAt.get(t.row)!][i].horizontal === "centerContinuous"; i++) x1 = this.xs[i + 1];
      } else if (!t.wrap && t.style.rotation === 0 && t.width > inner) {
        if (t.kind !== "text" || t.style.shrink) this.shrink(t, inner);
        else if (!t.merge) {
          const need = t.width + PAD * 2 + indent;
          const more = t.align === "center" ? (need - (x1 - x0)) / 2 : need - (x1 - x0);
          if (t.align !== back) {
            let i = at + 1;
            const wanted = x1 + more;
            for (; x1 < wanted && i < this.columns.length && empty(t.row, this.columns[i]); i++) {
              x1 = this.xs[i + 1];
              this.hiddenEdges.add(`${t.row}|${i}`);
            }
            if (i >= this.columns.length && x1 < wanted) {
              // Past the last column there is only paper; past the paper the text needs a second line.
              if (wanted <= limit) x1 = wanted;
              else if (t.align !== "center") [x1, t.wrap] = [limit, true];
              else x1 = limit;
            }
          }
          if (t.align === "center" || t.align === back) {
            const wanted = x0 - more;
            for (let i = at - 1; x0 > wanted && i >= 0 && empty(t.row, this.columns[i]); i--) {
              x0 = this.xs[i];
              this.hiddenEdges.add(`${t.row}|${i + 1}`);
            }
          }
        }
      }
      [t.x0, t.x1] = [x0, x1];
      if (t.wrap && Math.abs(t.style.rotation) !== 90) {
        t.element.style.width = px(Math.max(6, x1 - x0 - PAD * 2 - indent));
        t.element.style.whiteSpace = "pre-wrap";
        t.element.style.overflowWrap = "break-word";
      }
    }
    this.used = Math.max(used, ...this.texts.filter((t) => t.x1 > used).map((t) => t.x1));
  }

  /** Width of the text area on the chosen paper. */
  get textWidth() {
    return this.page.width - this.page.margin.left - this.page.margin.right;
  }

  private breaks = () => (this.page.fit ? [] : this.sheet.columnBreaks.map((c) => this.columnAt.get(c)).filter((i): i is number => i !== undefined && i > 0));

  /** Visible part of a merged area, as positions in the row and column lists. */
  private spanOf(merge: CellRange) {
    const inside = upTo(Math.max(merge.c1, this.range.c1), Math.min(merge.c2, this.range.c2)).map((c) => this.columnAt.get(c)).filter((i): i is number => i !== undefined);
    return { from: inside[0] ?? 0, to: inside[inside.length - 1] ?? 0 };
  }
  private rowSpanOf(merge: CellRange) {
    const inside = upTo(Math.max(merge.r1, this.range.r1), Math.min(merge.r2, this.range.r2)).map((r) => this.rowAt.get(r)).filter((i): i is number => i !== undefined);
    return { from: inside[0] ?? 0, to: inside[inside.length - 1] ?? 0 };
  }

  /** Numbers must never be cut off: fewer decimals first, then smaller letters. */
  private shrink(t: CellText, room: number) {
    if (isPlainNumber(t.cell) && !t.style.shrink) {
      const length = t.element.textContent!.length;
      const shorter = fitNumber(t.cell.value as number, Math.floor((room / t.width) * length));
      if (shorter !== null) {
        t.width *= shorter.length / length;
        t.element.textContent = shorter;
        return;
      }
    }
    const k = Math.max(0.4, room / t.width);
    for (const e of [t.element, t.leader]) if (e) e.style.fontSize = px(t.style.font.size * k);
    t.width *= k;
  }

  /** Column widths for files that have none: as wide as the text, within reason. */
  private fitColumns() {
    const { sheet, page } = this;
    const need = new Map<number, number>();
    for (const t of this.texts) {
      if (t.merge && t.merge.c1 !== t.merge.c2) continue;
      const next = this.cell(t.row, t.column + 1)?.value ?? null;
      // A title with nothing next to it can run over the next columns.
      if (t.kind === "text" && next === null && t.column < this.range.c2) continue;
      need.set(t.column, Math.max(need.get(t.column) ?? 0, t.width + PAD * 2 + 5));
    }
    const wide = Math.max(page.width, page.height) - page.margin.left - page.margin.right;
    const floor = Math.min(sheet.defaultWidth, 48);
    // Lower the longest columns until everything fits; their text gets more lines instead.
    let cap = 420;
    const total = () => this.columns.reduce((sum, c) => sum + Math.min(cap, Math.max(floor, need.get(c) ?? 0)), 0);
    while (cap > 130 && total() * 0.8 > wide) cap -= 10;
    for (const c of this.columns) sheet.widths.set(c, Math.min(cap, Math.max(floor, need.get(c) ?? 0)));
    for (const t of this.texts) if (t.kind === "text" && !t.wrap && t.width > cap && need.has(t.column) && (this.cell(t.row, t.column + 1)?.value ?? null) !== null) t.wrap = true;
    for (const t of this.texts) if (t.kind === "text" && !t.wrap && t.column === this.range.c2 && t.width > cap) t.wrap = true;
  }

  /** Step 4: row heights, then the place of every text. */
  position() {
    const { sheet } = this;
    for (const t of this.texts) if (t.wrap) t.height = t.element.getBoundingClientRect().height / PX;
    const heights = this.rows.map((r) => sheet.heights.get(r)?.height ?? sheet.defaultHeight);
    const given = this.rows.map((r) => sheet.heights.get(r));
    const tall: CellText[] = [];
    for (const t of this.texts) {
      const i = this.rowAt.get(t.row);
      if (i === undefined) continue;
      if (t.merge && t.merge.r1 !== t.merge.r2) {
        tall.push(t);
        continue;
      }
      const own = given[i];
      const spilled = t.wrap && !t.style.wrap;
      if (own?.fixed && !spilled) continue;
      const turned = t.style.rotation !== 0 && t.style.rotation !== 255;
      if (own && !t.wrap && !turned) continue;
      const angle = (Math.abs(t.style.rotation) * Math.PI) / 180;
      const height = turned ? t.width * Math.sin(angle) + t.height * Math.cos(angle) : t.height;
      // Single lines: the heights Excel gives a row for this font size.
      const wanted = t.wrap || turned ? height + 1.2 : Math.round((height + 1.3) / 0.75) * 0.75;
      if (wanted > heights[i] + (own ? 2 : 0)) heights[i] = wanted;
    }
    for (const t of tall) {
      const { from, to } = this.rowSpanOf(t.merge!);
      const room = heights.slice(from, to + 1).reduce((a, b) => a + b, 0);
      if (t.wrap && t.height + 1.2 > room && upTo(from, to).every((i) => !given[i])) heights[to] += t.height + 1.2 - room;
    }
    this.ys = [0];
    for (const h of heights) this.ys.push(this.ys[this.ys.length - 1] + h);

    for (const t of this.texts) {
      const span = t.merge ? this.rowSpanOf(t.merge) : { from: this.rowAt.get(t.row)!, to: this.rowAt.get(t.row)! };
      const [y0, y1] = [this.ys[span.from], this.ys[span.to + 1]];
      const { rotation, vertical } = t.style;
      const indent = t.style.indent * 6.5;
      const turned = rotation !== 0 && rotation !== 255;
      if (turned && t.wrap && Math.abs(rotation) === 90) {
        t.element.style.width = px(Math.max(10, y1 - y0 - PAD));
        t.element.style.whiteSpace = "pre-wrap";
        const r = t.element.getBoundingClientRect();
        [t.width, t.height] = [r.width / PX, r.height / PX];
      }
      const angle = (Math.abs(rotation) * Math.PI) / 180;
      const w = turned ? t.width * Math.cos(angle) + t.height * Math.sin(angle) : t.wrap ? t.x1 - t.x0 - PAD * 2 - indent : t.width;
      const h = turned ? t.width * Math.sin(angle) + t.height * Math.cos(angle) : t.height;
      const align = turned && t.style.horizontal === "general" ? (Math.abs(rotation) === 90 ? "right" : "left") : t.align;
      const spread = t.leader ? t.x1 - t.x0 - PAD * 2 : 0;
      const left = align === "right" ? t.x1 - PAD - indent - w : align === "center" ? (t.x0 + t.x1 - w) / 2 : t.x0 + PAD + indent;
      const top = vertical === "top" || vertical === "justify" || vertical === "distributed" ? y0 + 0.6 : vertical === "center" ? (y0 + y1 - h) / 2 : y1 - h - 0.6;
      // Wrapped text that is taller than its row starts at the top, so the first lines stay readable.
      const start = h > y1 - y0 && t.wrap ? y0 + 0.4 : top;
      t.left = turned ? left + (w - t.width) / 2 : spread ? t.x1 - PAD - indent - t.element.getBoundingClientRect().width / PX : left;
      t.top = turned ? start + (h - t.height) / 2 : start;
      if (turned) t.element.dataset.rot = String(-rotation);
      t.clip = (!turned && (left < t.x0 - 0.5 || left + w > t.x1 + 0.5)) || h > (y1 - y0) * 1.18 + 1;
    }
  }

  private async readAnchors(): Promise<Anchor[]> {
    const { pkg } = this.book;
    const root = this.sheet.drawing && pkg ? (await pkg.xml(this.sheet.drawing))?.documentElement : null;
    if (!root) return [];
    const corner = (e: Element | undefined) => (e ? { column: Number(kid(e, "col")?.textContent ?? 0), row: Number(kid(e, "row")?.textContent ?? 0), x: emu(kid(e, "colOff")?.textContent), y: emu(kid(e, "rowOff")?.textContent) } : null);
    const out: Anchor[] = [];
    const list = kids(root).flatMap((a) => (a.localName === "AlternateContent" ? kids(kid(a, "Choice") ?? kid(a, "Fallback")) : [a]));
    for (const anchor of list) {
      const ext = kid(anchor, "ext");
      const pos = kid(anchor, "pos");
      if (/^(1|true)$/.test(attr(find(anchor, "cNvPr"), "hidden") ?? "")) continue;
      for (const node of drawable(anchor))
        if (/^(sp|pic|grpSp|graphicFrame|cxnSp)$/.test(node.localName))
          out.push({ node, from: corner(kid(anchor, "from")), to: corner(kid(anchor, "to")), at: { x: emu(attr(pos, "x")), y: emu(attr(pos, "y")) }, size: { w: emu(attr(ext, "cx")), h: emu(attr(ext, "cy")) } });
    }
    return out;
  }

  private edge(position: number, list: Map<number, number>, edges: number[], first: number, size: (i: number) => number): number {
    const at = list.get(position);
    if (at !== undefined) return edges[at];
    // Hidden or outside the area: the next visible edge, or further on.
    let next = position;
    const last = first + 20000;
    while (next < last && !list.has(next) && next <= Math.max(...[...list.keys()].slice(-1), first)) next++;
    const found = list.get(next);
    if (found !== undefined) return edges[found];
    let sum = edges[edges.length - 1];
    const keys = [...list.keys()];
    for (let i = (keys[keys.length - 1] ?? first - 1) + 1; i < position; i++) sum += size(i);
    return position < first ? -upTo(position, first - 1).reduce((a, i) => a + size(i), 0) : sum;
  }

  private anchorBox(a: Anchor): Placement {
    const { sheet, range } = this;
    const X = (c: { column: number; x: number }) => this.edge(c.column, this.columnAt, this.xs, range.c1, this.widthOf) + Math.min(c.x, this.widthOf(c.column) || 0);
    const heightOf = (r: number) => sheet.heights.get(r)?.height ?? (sheet.hideOtherRows ? 0 : sheet.defaultHeight);
    const Y = (c: { row: number; y: number }) => this.edge(c.row, this.rowAt, this.ys, range.r1, heightOf) + Math.min(c.y, this.rowAt.has(c.row) ? this.ys[this.rowAt.get(c.row)! + 1] - this.ys[this.rowAt.get(c.row)!] : heightOf(c.row));
    const x = a.from ? X(a.from) : a.at.x;
    const y = a.from ? Y(a.from) : a.at.y;
    let box: Placement = a.to ? { x, y, w: X(a.to) - x, h: Y(a.to) - y } : { x, y, w: a.size.w, h: a.size.h };
    // Turned by a quarter, the anchor holds the box as seen on screen.
    const turn = (((Number(attr(kid(a.node, "spPr", "xfrm") ?? kid(a.node, "grpSpPr", "xfrm"), "rot") ?? 0) / 60000) % 180) + 180) % 180;
    if (a.to && turn >= 45 && turn < 135) box = { x: box.x + (box.w - box.h) / 2, y: box.y + (box.h - box.w) / 2, w: box.h, h: box.w };
    return box;
  }

  /** Step 5: the pages. */
  async sections(furniture: Pick<FlowSection, "header" | "footer" | "titlePage">): Promise<FlowSection[]> {
    const { page, sheet } = this;
    const drawings = this.anchors.map((a) => ({ anchor: a, box: this.anchorBox(a) })).filter(({ box }) => box.w > 0.5 && box.h > 0.5 && (this.wholeSheet || (box.x < this.used && box.y < this.ys[this.ys.length - 1] && box.x + box.w > 0 && box.y + box.h > 0)));
    const total = Math.max(this.ys[this.ys.length - 1], this.wholeSheet ? Math.max(0, ...drawings.map((d) => d.box.y + d.box.h)) : 0);
    const width = Math.max(this.used, this.wholeSheet ? Math.max(0, ...drawings.map((d) => d.box.x + d.box.w)) : 0);
    const paper = { w: page.width - page.margin.left - page.margin.right, h: page.height - page.margin.top - page.margin.bottom };
    if (page.fit?.height) {
      const tall = (paper.h * page.fit.height) / total;
      // A long list squeezed onto one page can't be read: then only the width is kept.
      if (tall >= 0.28) this.scale = Math.min(this.scale, tall * 0.998);
    }
    if (!page.fit && !page.scale && width > this.used && paper.w / width >= SMALLEST) this.scale = Math.min(this.scale, paper.w / width);
    const room = paper.w / this.scale;

    // Columns that go on one page.
    const first = sheet.titleColumns ?? (sheet.frozenColumns > 0 && !page.scale && !page.fit ? [0, sheet.frozenColumns - 1] : null);
    const repeated = first ? upTo(first[0], first[1]).map((c) => this.columnAt.get(c)).filter((i): i is number => i !== undefined) : [];
    const strip = repeated.length ? { x0: this.xs[repeated[0]], x1: this.xs[repeated[repeated.length - 1] + 1] } : null;
    const breaks = new Set(this.breaks());
    const bands: Segment[][] = [];
    const last = Math.max(width, 1);
    if (width <= room + 0.5 && breaks.size === 0) bands.push([{ x0: 0, x1: last, at: 0 }]);
    else {
      let start = 0;
      while (start < this.columns.length) {
        const lead = strip && start > repeated[repeated.length - 1] && strip.x1 - strip.x0 < room * 0.5 ? strip.x1 - strip.x0 : 0;
        let end = start + 1;
        while (end < this.columns.length && !breaks.has(end) && this.xs[end + 1] - this.xs[start] + lead <= room + 0.5) end++;
        const segment = { x0: this.xs[start], x1: end >= this.columns.length ? Math.min(Math.max(this.xs[end], width), this.xs[start] + room - lead) : this.xs[end], at: lead };
        bands.push(lead ? [{ x0: strip!.x0, x1: strip!.x1, at: 0 }, segment] : [segment]);
        start = end;
      }
      // Columns without any content at the end don't need a page.
      while (bands.length > 1 && this.isBlank(bands[bands.length - 1], drawings.map((d) => d.box))) bands.pop();
    }

    const frozen = sheet.titleRows ?? (sheet.frozenRows > 0 && sheet.frozenRows <= 12 ? ([0, sheet.frozenRows - 1] as [number, number]) : null);
    const titles = frozen ? upTo(frozen[0], frozen[1]).map((r) => this.rowAt.get(r)).filter((i): i is number => i !== undefined) : [];
    const head = titles.length && this.ys[titles[titles.length - 1] + 1] - this.ys[titles[0]] < (paper.h / this.scale) * 0.33 ? { from: titles[0], to: titles[titles.length - 1] } : null;

    const box: PageBox = { width: page.width, height: page.height, margin: page.margin, headerAt: page.headerAt, footerAt: page.footerAt };
    const out: FlowSection[] = [];
    for (const [n, band] of bands.entries()) {
      const used = Math.max(...band.map((s) => s.at + s.x1 - s.x0));
      // Right-to-left sheets start at the right margin.
      if (sheet.rtl) for (const s of band) s.at = room - s.at - (s.x1 - s.x0);
      const shift = page.centerX ? (Math.max(0, (room - used) / 2) * (sheet.rtl ? -1 : 1)) : 0;
      const drop = page.centerY && total * this.scale < paper.h ? (paper.h / this.scale - total) / 2 : 0;
      const body = el(this.host.document, "div", { position: "relative", width: px(room), height: px(total + drop) });
      const root = el(this.host.document, "div", { width: px(room) }, body);
      if (n === 0 && this.wholeSheet) {
        const name = el(this.host.document, "div", { position: "absolute", left: "0", top: px(drop), color: "transparent", fontSize: px(6) }, sheet.name);
        name.dataset.heading = "1";
        body.append(name);
      }
      const lastRow = this.rows.length - 1;
      const parts = head ? [{ from: 0, to: head.from - 1 }, { from: head.to + 1, to: lastRow }] : [{ from: 0, to: lastRow }];
      for (const segment of band) {
        const at = segment.at + shift;
        for (const part of parts) if (part.to >= part.from) this.paint(body, part.from, part.to, segment, at, drop, bands.length > 1);
      }
      if (head) {
        const top = this.ys[head.from];
        const thead = el(this.host.document, "thead", { display: "block", position: "absolute", left: "0", top: px(top + drop), width: px(room), height: px(this.ys[head.to + 1] - top) });
        for (const segment of band) this.paint(thead, head.from, head.to, segment, segment.at + shift, -top, bands.length > 1);
        body.append(thead);
      }
      for (const [i] of this.rows.entries()) {
        const keep = el(this.host.document, "div", { position: "absolute", left: "0", width: "1px", top: px(this.ys[i] + drop), height: px(this.ys[i + 1] - this.ys[i]) });
        keep.dataset.keep = "";
        if (sheet.rowBreaks.includes(this.rows[i]) && !page.fit && i > 0) keep.dataset.break = "page";
        body.append(keep);
      }
      this.host.root.append(root);
      for (const { anchor, box: at } of drawings) {
        for (const segment of band.slice(-1)) {
          if (at.x >= segment.x1 || at.x + at.w <= segment.x0) continue;
          await this.draw(body, anchor, { ...at, x: (sheet.rtl ? segment.x1 - at.x - at.w : at.x - segment.x0) + segment.at + shift, y: at.y + drop });
        }
      }
      out.push({ kind: "flow", page: box, body: root, scale: this.scale, pageNumberStart: n === 0 && page.firstNumber !== null ? page.firstNumber : undefined, ...furniture });
    }
    return out;
  }

  private isBlank(band: Segment[], drawings: Placement[]) {
    const { x0, x1 } = band[band.length - 1];
    if (this.texts.some((t) => t.left < x1 && t.left + t.width > x0) || drawings.some((d) => d.x < x1 && d.x + d.w > x0)) return false;
    return this.styles.every((row) => row.every((s, i) => this.xs[i] < x0 || this.xs[i] >= x1 || (!(s.fill && !isWhite(s.fill)) && !Object.keys(s.borders).length)));
  }

  private async draw(body: HTMLElement, anchor: Anchor, at: Placement) {
    const { pkg, theme } = this.book;
    if (!pkg || !theme || !this.sheet.drawing) return;
    const names: Record<string, string> = { bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2" };
    const scheme: ColorScheme = (name) => theme.colors[names[name] ?? name];
    const ctx: DrawingContext = { pkg, part: this.sheet.drawing, scheme, theme, cells: (reference) => cellValues(this.book, reference) };
    // The anchor decides the place. Some programs leave the object's own size out.
    const holder = kid(anchor.node, "spPr") ?? kid(anchor.node, "grpSpPr") ?? (anchor.node.localName === "graphicFrame" ? anchor.node : undefined);
    if (holder && !kid(holder, "xfrm", "ext")) {
      const xml = anchor.node.ownerDocument;
      const make = (name: string) => xml.createElementNS("http://schemas.openxmlformats.org/drawingml/2006/main", `a:${name}`);
      const xfrm = kid(holder, "xfrm") ?? holder.insertBefore(make("xfrm"), holder.firstChild);
      const ext = make("ext");
      ext.setAttribute("cx", String(at.w * 12700));
      ext.setAttribute("cy", String(at.h * 12700));
      xfrm.append(ext);
    }
    const stage = el(this.host.document, "div", { position: "absolute", left: "0", top: "0" });
    body.append(stage);
    try {
      await drawNode(this.host, anchor.node, ctx, stage, () => at, NO_FLIP, { styles: [], framedCharts: true });
    } catch (error) {
      console.warn("A drawing could not be read", error);
    }
    for (const child of [...stage.children] as HTMLElement[]) {
      place(child, at);
      child.dataset.keep = "";
      body.append(child);
    }
    stage.remove();
  }

  /** Rows `from`..`to` of one run of columns: colours, lines, then text. */
  private paint(parent: HTMLElement, from: number, to: number, segment: Segment, at: number, dy: number, again: boolean) {
    const { document } = this.host;
    const { xs, ys } = this;
    const first = xs.findIndex((x, i) => i === xs.length - 1 || xs[i + 1] > segment.x0 + 0.01);
    let last = first;
    while (last + 1 < this.columns.length && xs[last + 1] < segment.x1 - 0.01) last++;
    if (first >= this.columns.length) return;
    const X = (x: number, w: number) => (this.sheet.rtl ? segment.x1 - x - w : x - segment.x0) + at;
    const box = (x: number, y: number, w: number, h: number, style: Partial<CSSStyleDeclaration>) => el(document, "div", { position: "absolute", left: px(X(x, w)), top: px(y + dy), width: px(w), height: px(h), ...style });

    // Same colour next to and below each other becomes one rectangle: no hairline gaps between cells.
    let open = new Map<string, { a: number; b: number; top: number; color: string }>();
    const close = (rect: { a: number; b: number; top: number; color: string }, bottom: number) => parent.append(box(xs[rect.a], ys[rect.top], xs[rect.b] - xs[rect.a], ys[bottom] - ys[rect.top], { backgroundColor: rect.color }));
    for (let r = from; r <= to; r++) {
      const now = new Map<string, { a: number; b: number; top: number; color: string }>();
      for (let c = first; c <= last; ) {
        const fill = this.styles[r][c].fill;
        const color = fill && !isWhite(fill) ? cssColor(fill) : null;
        let end = c + 1;
        while (end <= last) {
          const next = this.styles[r][end].fill;
          if ((next && !isWhite(next) ? cssColor(next) : null) !== color) break;
          end++;
        }
        if (color) {
          const key = `${c}|${end}|${color}`;
          now.set(key, open.get(key) ?? { a: c, b: end, top: r, color });
        }
        c = end;
      }
      for (const [key, rect] of open) if (!now.has(key)) close(rect, r);
      open = now;
    }
    for (const rect of open.values()) close(rect, to + 1);

    for (const { row, column, extra } of this.extras) {
      const r = this.rowAt.get(row);
      const c = this.columnAt.get(column);
      if (r === undefined || c === undefined || r < from || r > to || c < first || c > last) continue;
      const [w, h] = [xs[c + 1] - xs[c], ys[r + 1] - ys[r]];
      if (extra.bar && extra.bar.to - extra.bar.from > 0.002) {
        const { bar } = extra;
        const room = w - 2.5;
        const element = box(xs[c] + 1.25 + room * bar.from, ys[r] + 1.25, room * (bar.to - bar.from), h - 2.5, {});
        const pale: Rgba = [bar.color[0] * 0.25 + 0.75, bar.color[1] * 0.25 + 0.75, bar.color[2] * 0.25 + 0.75, 1];
        attachVector(element, { width: 100, height: 100, paths: [{ segments: [["M", 0, 0], ["L", 100, 0], ["L", 100, 100], ["L", 0, 100], ["Z"]], fill: bar.gradient ? { gradient: { type: "linear", angle: 0, stops: [{ at: 0, color: bar.color }, { at: 1, color: pale }] } } : { color: bar.color } }] });
        parent.append(element);
      }
      if (extra.icon) {
        const size = Math.min(h - 2, this.styles[r][c].font.size * 0.95);
        const element = box(xs[c] + PAD, ys[r + 1] - size - 1.5, size, size, {});
        attachVector(element, statusIcon(extra.icon.set, extra.icon.index));
        parent.append(element);
      }
    }

    this.paintLines(from, to, first, last, box, parent);

    for (const t of this.texts) {
      const r = this.rowAt.get(t.row)!;
      if (r < from || r > to || t.x1 <= segment.x0 + 0.01 || t.x0 >= segment.x1 - 0.01) continue;
      // `t.left` counts from the left edge of the visible part, also when the columns run the other way.
      const start = this.sheet.rtl ? t.x1 - (t.left - t.x0) - t.width : t.left;
      const crossing = again && (t.x0 < segment.x0 - 0.01 || t.x1 > segment.x1 + 0.01) && (start < segment.x0 || start + t.width > segment.x1);
      if (crossing && (start + t.width <= segment.x0 || start >= segment.x1)) continue;
      const element = again ? (t.element.cloneNode(true) as HTMLElement) : t.element;
      const put = (e: HTMLElement, left: number, inside: { x: number; y: number }) => Object.assign(e.style, { position: "absolute", left: px(left - inside.x), top: px(t.top - inside.y) });
      let target = parent;
      // Where the left edge of the text's visible part ends up.
      const edge = X(t.x0, t.x1 - t.x0);
      let inside = { x: t.x0 - edge, y: -dy };
      if (t.clip || crossing) {
        const [x0, x1] = [Math.max(t.x0 + 0.3, crossing ? segment.x0 : -Infinity), Math.min(t.x1 - 0.3, crossing ? segment.x1 : Infinity)];
        const span = t.merge ? this.rowSpanOf(t.merge) : { from: r, to: r };
        const [y0, y1] = [ys[span.from], ys[span.to + 1]];
        if (x1 <= x0) continue;
        target = box(x0, y0, x1 - x0, y1 - y0, { overflow: "hidden" });
        target.dataset.clip = "";
        parent.append(target);
        inside = { x: t.x0 - edge + parseFloat(target.style.left) / PX, y: y0 };
      }
      put(element, t.left, inside);
      if (!t.wrap && t.style.rotation !== 255) element.style.width = "max-content";
      target.append(element);
      if (t.leader) {
        const leader = again ? (t.leader.cloneNode(true) as HTMLElement) : t.leader;
        put(leader, t.x0 + PAD, inside);
        target.append(leader);
      }
    }
  }

  private paintLines(from: number, to: number, first: number, last: number, box: (x: number, y: number, w: number, h: number, style: Partial<CSSStyleDeclaration>) => HTMLElement, parent: HTMLElement) {
    const { xs, ys } = this;
    const stronger = (a: CellBorder | undefined, b: CellBorder | undefined) => (!a ? b : !b ? a : lineOf(b).width >= lineOf(a).width ? b : a);
    const style = (r: number, c: number) => this.styles[r]?.[c];
    const mergeAt = (r: number, c: number) => (this.covered.size ? this.covered.get(`${this.rows[r]}|${this.columns[c]}`) : undefined);
    const grid = this.gridlines ? GRID : undefined;
    /** Line between the cell above/left and the cell below/right; none inside a merged area. */
    const between = (r: number, c: number, below: boolean) => {
      const [pr, pc] = below ? [r - 1, c] : [r, c - 1];
      const [a, b] = [style(pr, pc), style(r, c)];
      const merge = b && mergeAt(r, c);
      if (merge && a && mergeAt(pr, pc) === merge) return undefined;
      const line = stronger(below ? a?.borders.bottom : a?.borders.right, below ? b?.borders.top : b?.borders.left);
      if (line || !grid) return line;
      return !below && this.hiddenEdges.has(`${this.rows[r]}|${c}`) ? undefined : grid;
    };
    const same = (a: CellBorder | undefined, b: CellBorder | undefined) => a === b || (a !== undefined && b !== undefined && a.style === b.style && String(a.color) === String(b.color));

    for (let r = from; r <= to + 1; r++) {
      let line: CellBorder | undefined;
      let start = first;
      for (let c = first; c <= last + 1; c++) {
        const next = c <= last ? between(r, c, true) : undefined;
        if (c > first && same(line, next)) continue;
        if (line) {
          const { width, css } = lineOf(line);
          const reach = width > 1 ? width / 2 : 0;
          parent.append(box(xs[start] - reach, ys[r] - width / 2, xs[c] - xs[start] + reach * 2, 0, { borderTop: `${px(width)} ${css} ${cssColor(line.color)}` }));
        }
        [line, start] = [next, c];
      }
    }
    for (let c = first; c <= last + 1; c++) {
      let line: CellBorder | undefined;
      let start = from;
      for (let r = from; r <= to + 1; r++) {
        const next = r <= to ? between(r, c, false) : undefined;
        if (r > from && same(line, next)) continue;
        if (line) {
          const { width, css } = lineOf(line);
          parent.append(box(xs[c] - width / 2, ys[start], 0, ys[r] - ys[start], { borderLeft: `${px(width)} ${css} ${cssColor(line.color)}` }));
        }
        [line, start] = [next, r];
      }
    }
    for (let r = from; r <= to; r++)
      for (let c = first; c <= last; c++) {
        const { up, down } = this.styles[r][c].borders;
        if (!up && !down) continue;
        const merge = mergeAt(r, c);
        if (merge && (merge.r1 !== this.rows[r] || merge.c1 !== this.columns[c])) continue;
        const [a, b] = [merge ? this.spanOf(merge) : { from: c, to: c }, merge ? this.rowSpanOf(merge) : { from: r, to: r }];
        const [w, h] = [xs[a.to + 1] - xs[a.from], ys[b.to + 1] - ys[b.from]];
        const element = box(xs[a.from], ys[b.from], w, h, {});
        const stroke = (line: CellBorder) => ({ color: line.color, width: lineOf(line).width });
        attachVector(element, { width: w, height: h, paths: [...(up ? [{ segments: [["M", 0, h], ["L", w, 0]] as PathSegment[], stroke: stroke(up) }] : []), ...(down ? [{ segments: [["M", 0, 0], ["L", w, h]] as PathSegment[], stroke: stroke(down) }] : [])] });
        parent.append(element);
      }
  }
}

/** Values behind a chart: "'My sheet'!$B$2:$B$6". */
function cellValues(book: Workbook, reference: string): { list: (string | null)[]; format: string; numeric: boolean } | null {
  const list: (string | null)[] = [];
  let format = "General";
  let numeric = true;
  for (const part of reference.replace(/^\(|\)$/g, "").match(/(?:'(?:[^']|'')*'|[^,'])+/g) ?? []) {
    const cut = part.lastIndexOf("!");
    const name = part.slice(0, cut).trim().replace(/^'|'$/g, "").replace(/''/g, "'");
    const range = parseRange(part.slice(cut + 1));
    if (cut < 0 || !range || (range.r2 - range.r1 + 1) * (range.c2 - range.c1 + 1) > 20000) return null;
    const sheet = book.sheets.find((s) => s.name === name);
    for (const r of upTo(range.r1, range.r2))
      for (const c of upTo(range.c1, range.c2)) {
        let value: unknown = null;
        try {
          value = book.valueAt(name, r, c);
        } catch {
          /* a formula this converter can't work out */
        }
        if (value !== null && typeof value !== "number") numeric = false;
        if (typeof value === "number" && format === "General") format = sheet?.rows.get(r)?.get(c)?.style.format ?? format;
        list.push(value === null ? null : String(value));
      }
  }
  return list.some((v) => v !== null) ? { list, format, numeric } : null;
}

/** One CSS class per font, so big sheets stay light. */
class Looks {
  private readonly classes = new Map<string, string>();
  private readonly sheet: HTMLStyleElement;

  constructor(private readonly document: Document) {
    this.sheet = document.createElement("style");
    document.head.append(this.sheet);
  }

  private css(font: CellFont) {
    const size = font.script ? font.size * 0.68 : font.size;
    return `font-family:${fontStack(font.name)};font-size:${px(size)};font-weight:${font.bold ? 700 : 400};font-style:${font.italic ? "italic" : "normal"};color:${font.color ? cssColor(font.color) : "#000"};` +
      `text-decoration:${[font.underline ? "underline" : "", font.strike ? "line-through" : ""].join(" ").trim() || "none"}${font.underline === "double" ? " double" : ""};`;
  }

  font(font: CellFont): string {
    const css = `${this.css(font)}line-height:${naturalLineHeight(font.name)};white-space:pre;position:absolute;width:max-content;${font.script ? `padding-${font.script === "superscript" ? "bottom" : "top"}:${px(font.size * 0.35)};` : ""}`;
    let name = this.classes.get(css);
    if (!name) {
      this.classes.set(css, (name = `f${this.classes.size}`));
      this.sheet.append(`.${name}{${css}}\n`);
    }
    return name;
  }

  span(text: string, font: CellFont, around: CellFont): HTMLElement {
    const span = el(this.document, "span", null, text);
    span.style.cssText = this.css(font.name ? font : { ...font, name: around.name });
    if (font.script) Object.assign(span.style, { position: "relative", top: px(font.size * (font.script === "superscript" ? -0.33 : 0.14)), lineHeight: "0" });
    return span;
  }
}

/** Icon-set pictures, drawn on a 10 x 10 grid. */
function statusIcon(set: string, index: number): VectorShape {
  const count = Number(set[0]) || 3;
  const green: Rgba = [0.33, 0.67, 0.33, 1];
  const yellow: Rgba = [0.95, 0.73, 0.18, 1];
  const red: Rgba = [0.85, 0.27, 0.23, 1];
  const gray: Rgba = [0.5, 0.5, 0.5, 1];
  const white: Rgba = [1, 1, 1, 1];
  const share = count > 1 ? index / (count - 1) : 1;
  const color = /Gray|BlackTo/.test(set) ? gray : share >= 0.99 ? green : share <= 0.01 ? red : yellow;
  const poly = (points: number[][]): PathSegment[] => [...points.map(([x, y], i) => [i ? "L" : "M", x, y] as PathSegment), ["Z"]];
  const disc = (r: number): PathSegment[] => {
    const k = r * 0.5523;
    return [["M", 5 + r, 5], ["C", 5 + r, 5 + k, 5 + k, 5 + r, 5, 5 + r], ["C", 5 - k, 5 + r, 5 - r, 5 + k, 5 - r, 5], ["C", 5 - r, 5 - k, 5 - k, 5 - r, 5, 5 - r], ["C", 5 + k, 5 - r, 5 + r, 5 - k, 5 + r, 5], ["Z"]];
  };
  const shape = (...paths: VectorShape["paths"]): VectorShape => ({ width: 10, height: 10, paths });
  if (/Arrows/.test(set)) {
    // From straight down to straight up.
    const angle = Math.PI * (1 - share);
    const turn = ([x, y]: number[]) => [5 + (x - 5) * Math.cos(angle) - (y - 5) * Math.sin(angle), 5 + (x - 5) * Math.sin(angle) + (y - 5) * Math.cos(angle)];
    return shape({ segments: poly([[5, 0.6], [9.2, 5.2], [6.6, 5.2], [6.6, 9.4], [3.4, 9.4], [3.4, 5.2], [0.8, 5.2]].map(turn)), fill: { color } });
  }
  if (/Triangles/.test(set)) return shape({ segments: poly(share > 0.9 ? [[5, 2], [9, 8], [1, 8]] : share < 0.1 ? [[1, 2], [9, 2], [5, 8]] : [[1, 4], [9, 4], [9, 6], [1, 6]]), fill: { color } });
  if (/Symbols/.test(set)) {
    const mark: PathSegment[] = share > 0.9 ? [["M", 2.6, 5.2], ["L", 4.4, 7], ["L", 7.6, 3.2]] : share < 0.1 ? [["M", 3.2, 3.2], ["L", 6.8, 6.8], ["M", 6.8, 3.2], ["L", 3.2, 6.8]] : [["M", 5, 2.4], ["L", 5, 5.8], ["M", 5, 7.1], ["L", 5, 7.6]];
    const bare = /Symbols2/.test(set);
    return shape(...(bare ? [] : [{ segments: disc(4.7), fill: { color } }]), { segments: mark, stroke: { color: bare ? color : white, width: 1.4, cap: 1 as const } });
  }
  if (/Flags/.test(set)) return shape({ segments: [["M", 2, 0.8], ["L", 2, 9.4]], stroke: { color: gray, width: 0.8 } }, { segments: poly([[2.4, 1], [9, 3.4], [2.4, 5.8]]), fill: { color } });
  if (/Rating|Boxes/.test(set)) {
    const steps = count === 5 ? 4 : 4;
    const filled = count === 5 ? index : index + 1;
    return shape(...upTo(0, steps - 1).map((i) => ({ segments: poly([[i * 2.5 + 0.3, 8 - i * 2.2], [i * 2.5 + 2.2, 8 - i * 2.2], [i * 2.5 + 2.2, 9.6], [i * 2.5 + 0.3, 9.6]]), fill: { color: i < filled ? ([0.27, 0.45, 0.77, 1] as Rgba) : ([0.8, 0.8, 0.8, 1] as Rgba) } })));
  }
  if (/Quarters/.test(set)) {
    const sweep = share * Math.PI * 2;
    const pie: PathSegment[] = [["M", 5, 5], ...upTo(0, 24).map((i) => ["L", 5 + 4.4 * Math.sin((sweep * i) / 24), 5 - 4.4 * Math.cos((sweep * i) / 24)] as PathSegment), ["Z"]];
    return shape({ segments: disc(4.4), fill: { color: white }, stroke: { color: gray, width: 0.6 } }, ...(share > 0 ? [{ segments: pie, fill: { color: gray } }] : []));
  }
  if (/Signs/.test(set) && share < 0.99) return shape({ segments: share < 0.1 ? poly([[5, 0.4], [9.6, 5], [5, 9.6], [0.4, 5]]) : poly([[5, 0.8], [9.6, 9], [0.4, 9]]), fill: { color } });
  return shape({ segments: disc(4.4), fill: { color } });
}

/** Header or footer text with its codes: &L &C &R for the three parts, &P page, &N pages, &A sheet... */
function furnitureFor(host: LayoutHost, text: string, width: number, info: { sheet: string; file: string; font: CellFont }): HTMLElement | undefined {
  if (!text.replace(/&[LCR]/g, "").trim()) return undefined;
  const { document } = host;
  const parts: Record<string, HTMLElement> = {};
  let current = "C";
  const plain = { ...info.font, bold: false, italic: false, underline: null as string | null, strike: false, script: null as string | null, color: null as Rgba | null };
  let font = { ...plain };
  const target = () => (parts[current] ??= el(document, "div", { gridArea: "1 / 1", textAlign: current === "L" ? "left" : current === "R" ? "right" : "center", whiteSpace: "pre-wrap" }));
  const add = (value: string, field?: string) => {
    const size = font.script ? font.size * 0.68 : font.size;
    const span = el(document, "span", { fontFamily: fontStack(font.name), fontSize: px(size), lineHeight: String(naturalLineHeight(font.name)), fontWeight: font.bold ? "700" : "400", fontStyle: font.italic ? "italic" : "normal", textDecoration: [font.underline ? "underline" : "", font.strike ? "line-through" : ""].join(" ").trim(), color: font.color ? cssColor(font.color) : "" }, value);
    if (field) span.dataset.field = field;
    target().append(span);
  };
  const now = new Date();
  for (const m of text.replace(/\r\n?/g, "\n").matchAll(/&(?:"([^"]*)"|(\d{1,3})|K([0-9A-Fa-f]{6})|K\d\d[+-]\d{3}|([A-Za-z&]))|([^&]+)|&/g)) {
    if (m[1] !== undefined) {
      const [name, style = ""] = m[1].split(",");
      font = { ...font, name: name && name !== "-" ? name : font.name, bold: /bold/i.test(style), italic: /italic|oblique/i.test(style) };
    } else if (m[2]) font = { ...font, size: Math.min(72, Math.max(4, Number(m[2]))) };
    else if (m[3]) font = { ...font, color: hexToRgba(m[3]) };
    else if (m[4]) {
      switch (m[4]) {
        case "L": case "C": case "R": current = m[4]; font = { ...plain }; break;
        case "P": add("1", "PAGE"); break;
        case "N": add("1", "NUMPAGES"); break;
        case "D": add(now.toLocaleDateString()); break;
        case "T": add(now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })); break;
        case "F": add(info.file); break;
        case "A": add(info.sheet); break;
        case "B": font = { ...font, bold: !font.bold }; break;
        case "I": font = { ...font, italic: !font.italic }; break;
        case "U": case "E": font = { ...font, underline: font.underline ? null : m[4] === "E" ? "double" : "single" }; break;
        case "S": font = { ...font, strike: !font.strike }; break;
        case "X": font = { ...font, script: font.script === "superscript" ? null : "superscript" }; break;
        case "Y": font = { ...font, script: font.script === "subscript" ? null : "subscript" }; break;
        case "&": add("&"); break;
      }
    } else if (m[5]) add(m[5]);
  }
  if (!Object.values(parts).some((p) => p.textContent?.trim())) return undefined;
  const box = el(document, "div", { display: "grid", width: px(width) }, ...Object.values(parts));
  host.root.append(box);
  return box;
}

/** What Excel would print: cells with content, lines or colours. */
function usedRange(sheet: Sheet): CellRange | null {
  let [r1, c1, r2, c2, lastValue] = [Infinity, Infinity, -1, -1, -1];
  for (const [r, cells] of sheet.rows)
    for (const [c, cell] of cells) {
      const { fill, borders } = cell.style;
      if (cell.value === null && !(fill && !isWhite(fill)) && !Object.keys(borders).length) continue;
      if (cell.value !== null) lastValue = Math.max(lastValue, r);
      r1 = Math.min(r1, r);
      r2 = Math.max(r2, r);
      c1 = Math.min(c1, c);
      c2 = Math.max(c2, c);
    }
  if (r2 < 0) return null;
  for (const m of sheet.merges) if (inRange({ r1, c1, r2, c2 }, m.r1, m.c1) && (sheet.rows.get(m.r1)?.get(m.c1)?.value ?? null) !== null) [r2, c2] = [Math.max(r2, m.r2), Math.max(c2, Math.min(m.c2, c2 + 60))];
  // Formatting copied far below the last value would only add blank pages.
  if (r2 > lastValue + 60 && lastValue >= 0) r2 = lastValue + 1;
  // Small empty margins at the top left are part of the layout; big ones are just space.
  const height = upTo(0, r1 - 1).reduce((sum, r) => sum + (sheet.heights.get(r)?.height ?? sheet.defaultHeight), 0);
  const width = upTo(0, c1 - 1).reduce((sum, c) => sum + (sheet.widths.get(c) ?? sheet.defaultWidth), 0);
  return { r1: height > 150 ? r1 : 0, c1: width > 100 ? c1 : 0, r2, c2 };
}

export async function workbookToPdf(book: Workbook, fileName: string): Promise<Uint8Array> {
  const host = await createLayoutHost();
  try {
    declareFonts(new Map());
    const look = new Looks(host.document);
    const holder = el(host.document, "div", { position: "relative", width: "100000px" });
    host.root.append(holder);
    const areas: { sheet: Sheet; layout: AreaLayout }[] = [];
    for (const sheet of book.sheets) {
      const used = usedRange(sheet);
      if (sheet.chartOnly && !sheet.page.orientation) [sheet.page.width, sheet.page.height] = [sheet.page.height, sheet.page.width];
      const ranges = sheet.printAreas.length ? sheet.printAreas.map((a) => ({ ...a, r2: Math.min(a.r2, Math.max(used?.r2 ?? 0, a.r1)), c2: Math.min(a.c2, Math.max(used?.c2 ?? 0, a.c1)) })) : used || sheet.drawing ? [used ?? { r1: 0, c1: 0, r2: 0, c2: 0 }] : [];
      for (const range of ranges) {
        const layout = new AreaLayout(host, book, sheet, range, look, sheet.printAreas.length === 0);
        await layout.collect(holder);
        areas.push({ sheet, layout });
      }
    }
    if (areas.length === 0) throw new Error("This spreadsheet is empty: there is nothing to put in the PDF.");
    await host.fonts.prepare(host.root);
    // Reading sizes and changing styles take turns for all sheets at once.
    areas.forEach((a) => a.layout.measure());
    areas.forEach((a) => a.layout.arrange());
    areas.forEach((a) => a.layout.position());
    const sections: FlowSection[] = [];
    for (const { sheet, layout } of areas) {
      const { page } = sheet;
      const info = { sheet: sheet.name, file: fileName, font: book.font };
      const width = layout.textWidth;
      const make = (text: string | null) => (text ? furnitureFor(host, text, width, info) : undefined);
      const set = (main: string, first: string | null, even: string | null): PageFurniture | undefined => (main || first || even ? { default: make(main), first: make(first), even: even !== null ? make(even) : undefined } : undefined);
      sections.push(...(await layout.sections({ header: set(page.header, page.firstHeader, page.evenHeader), footer: set(page.footer, page.firstFooter, page.evenFooter), titlePage: page.firstHeader !== null })));
    }
    holder.remove();
    await imagesReady(host.document);
    await host.fonts.prepare(host.root);
    turnCells(host.root);
    shrinkTexts(host.root);
    return await writePdf(host, sections, { title: book.title ?? fileName.replace(/\.[^.]+$/, "") });
  } finally {
    host.dispose();
    book.pkg?.dispose();
  }
}
