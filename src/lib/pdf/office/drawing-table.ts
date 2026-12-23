import type { Paint, Rgba } from "./display-list";
import { readFill, readStroke } from "./drawing";
import type { DrawingContext, Stroke } from "./drawing";
import { renderTextBody } from "./drawing-text";
import { el, PX, px } from "./layout-host";
import type { LayoutHost } from "./layout-host";
import { attr, cssColor, emu, hexToRgba, kid, kids, readColor, tintColor } from "./ooxml";

/** DrawingML tables (a:tbl) with their table styles. */

type Side = "left" | "right" | "top" | "bottom" | "insideH" | "insideV";
interface PartStyle {
  fill?: Paint | null;
  color?: Rgba;
  bold?: boolean;
  italic?: boolean;
  borders: Partial<Record<Side, Stroke | null>>;
}
type PartName = "wholeTbl" | "band1H" | "band2H" | "band1V" | "band2V" | "firstCol" | "lastCol" | "firstRow" | "lastRow" | "neCell" | "nwCell" | "seCell" | "swCell";
type TableStyle = Partial<Record<PartName, PartStyle>>;

/**
 * Styles that ship with PowerPoint are stored in files only by their id. First eight digits of each,
 * in the order: neutral, accent 1 to 6.
 */
const BUILT_IN: Record<string, string> = {
  themed1: "2D5ABB26 3C2FFA5D 284E427A 69C7853C 775DCB02 35758FB7 08FB837D", themed2: "5940675A D113A9D2 18603FDC 306799F8 E269D01E 327F97BB 638B1855",
  light1: "9D7B26C5 3B4B98B0 0E3FDE45 C083E6E3 D27102A9 5FD0F851 68D230F3", light2: "7E9639D4 69012ECD 72833802 F2DE63D5 17292A2E 5A111915 912C8C85", light3: "616DA210 BC89EF96 5DA37D80 8799B23B ED083AE6 BDBED569 E8B1032C",
  medium1: "793D81CF B301B821 9DCAF9ED 1FECB4D8 1E171933 FABFCF23 10A1B5D5", medium2: "073A0DAA 5C22544A 21E4AEA4 F5AB1C69 00A15C55 7DF18680 93296810", medium3: "8EC20E35 6E25E649 85BE263C EB344D84 EB9631B5 74C1A8A3 2A488322", medium4: "D7AC3CCA 69CF1AB2 8A107856 0505E3EF C4B1156A 22838BEF 16D9F66E",
  dark1: "E8034E78 125E5076 37CE84F3 D03447BB E929F9F4 8FD4443E AF606853", dark2: "5202B0CA 0660B408 91EBBBCC 46F890A9",
};

function builtInStyle(id: string, ctx: DrawingContext): TableStyle | null {
  const key = id.replace(/[{}]/g, "").slice(0, 8).toUpperCase();
  const found = Object.entries(BUILT_IN).map(([name, ids]) => ({ name, index: ids.split(" ").indexOf(key) })).find((e) => e.index >= 0);
  if (!found) return null;
  const { name, index } = found;
  const color = (n: string): Rgba => hexToRgba(ctx.scheme(n) ?? "000000");
  const accent = color(index === 0 ? "dk1" : name === "dark2" ? `accent${index * 2 - 1}` : `accent${index}`);
  const second = name === "dark2" && index > 0 ? color(`accent${index * 2}`) : color("dk1");
  const [dark, light] = [color("dk1"), color("lt1")];
  const fill = (c: Rgba, tint?: number): Paint => ({ color: tint === undefined ? c : tintColor(c, tint) });
  const clear = (c: Rgba, alpha: number): Paint => ({ color: [c[0], c[1], c[2], alpha] });
  const line = (c: Rgba, width = 1): Stroke => ({ color: c, width });
  const all = (s: Stroke): PartStyle["borders"] => ({ left: s, right: s, top: s, bottom: s, insideH: s, insideV: s });
  const box = (s: Stroke): PartStyle["borders"] => ({ left: s, right: s, top: s, bottom: s });
  const bands = (paint: Paint) => ({ band1H: { fill: paint, borders: {} }, band1V: { fill: paint, borders: {} } });
  const strong = (c: Rgba | undefined, extra: Partial<PartStyle> = {}): PartStyle => ({ bold: true, color: c, borders: {}, ...extra });
  switch (name) {
    case "themed1":
      if (index === 0) return { wholeTbl: { color: dark, borders: {} } };
      return { wholeTbl: { color: dark, borders: all(line(accent)) }, ...bands(clear(accent, 0.4)), firstRow: strong(light, { fill: fill(accent) }), lastRow: strong(undefined, { borders: { top: line(accent, 2) } }), firstCol: strong(undefined), lastCol: strong(undefined) };
    case "themed2":
      if (index === 0) return { wholeTbl: { color: dark, borders: all(line(dark)) } };
      return { wholeTbl: { color: light, fill: fill(accent), borders: box(line(accent)) }, ...bands(clear(light, 0.2)), firstRow: strong(light, { borders: { bottom: line(light, 2) } }), lastRow: strong(undefined, { borders: { top: line(light, 2) } }), firstCol: strong(undefined, { borders: { right: line(light, 2) } }), lastCol: strong(undefined, { borders: { left: line(light, 2) } }) };
    case "light1":
      return { wholeTbl: { color: dark, borders: { top: line(accent), bottom: line(accent) } }, ...bands(clear(accent, 0.2)), firstRow: strong(undefined, { borders: { bottom: line(accent) } }), lastRow: strong(undefined, { borders: { top: line(accent) } }), firstCol: strong(undefined), lastCol: strong(undefined) };
    case "light2":
      return { wholeTbl: { color: dark, borders: box(line(accent)) }, band1H: { borders: { top: line(accent), bottom: line(accent) } }, band1V: { borders: { left: line(accent), right: line(accent) } }, firstRow: strong(light, { fill: fill(accent) }), lastRow: strong(undefined, { borders: { top: line(accent, 4) } }), firstCol: strong(undefined), lastCol: strong(undefined) };
    case "light3":
      return { wholeTbl: { color: dark, borders: all(line(accent)) }, ...bands(clear(accent, 0.2)), firstRow: strong(accent, { borders: { bottom: line(accent, 2) } }), lastRow: strong(undefined, { borders: { top: line(accent, 4) } }), firstCol: strong(undefined), lastCol: strong(undefined) };
    case "medium1":
      return { wholeTbl: { color: dark, fill: fill(light), borders: { ...box(line(accent)), insideH: line(accent) } }, ...bands(fill(accent, 0.2)), firstRow: strong(light, { fill: fill(accent) }), lastRow: strong(undefined, { fill: fill(light), borders: { top: line(accent, 4) } }), firstCol: strong(undefined), lastCol: strong(undefined) };
    case "medium3":
      return { wholeTbl: { color: dark, fill: fill(light), borders: { top: line(dark, 2), bottom: line(dark, 2) } }, ...bands(fill(dark, 0.2)), firstRow: strong(light, { fill: fill(accent), borders: { bottom: line(dark, 2) } }), lastRow: strong(undefined, { fill: fill(light), borders: { top: line(dark, 4) } }), firstCol: strong(light, { fill: fill(accent) }), lastCol: strong(light, { fill: fill(accent) }) };
    case "medium4":
      return { wholeTbl: { color: dark, fill: fill(accent, 0.2), borders: all(line(accent)) }, ...bands(fill(accent, 0.4)), firstRow: strong(accent, { fill: fill(accent, 0.2) }), lastRow: strong(undefined, { fill: fill(accent, 0.2), borders: { top: line(accent, 2) } }), firstCol: strong(undefined), lastCol: strong(undefined) };
    case "dark1": {
      const shade = (amount: number): Paint => ({ color: [accent[0] * amount, accent[1] * amount, accent[2] * amount, 1] });
      return { wholeTbl: { color: light, fill: index === 0 ? fill(dark, 0.2) : fill(accent), borders: {} }, ...bands(index === 0 ? fill(dark, 0.4) : shade(0.77)), firstRow: strong(light, { fill: fill(dark), borders: { bottom: line(light, 2) } }), lastRow: strong(light, { fill: shade(0.52), borders: { top: line(light, 2) } }), firstCol: strong(light, { fill: shade(0.77), borders: { right: line(light, 2) } }), lastCol: strong(light, { fill: shade(0.77), borders: { left: line(light, 2) } }) };
    }
    case "dark2":
      return { wholeTbl: { color: dark, fill: fill(accent, 0.2), borders: {} }, ...bands(fill(accent, 0.4)), firstRow: strong(light, { fill: fill(second) }), lastRow: strong(undefined, { fill: fill(accent, 0.2), borders: { top: line(dark, 4) } }), firstCol: strong(undefined), lastCol: strong(undefined) };
    default:
      // Medium Style 2, the one PowerPoint uses for new tables.
      return { wholeTbl: { color: dark, fill: fill(accent, 0.2), borders: all(line(light)) }, ...bands(fill(accent, 0.4)), firstRow: strong(light, { fill: fill(accent), borders: { bottom: line(light, 3) } }), lastRow: strong(light, { fill: fill(accent), borders: { top: line(light, 3) } }), firstCol: strong(light, { fill: fill(accent) }), lastCol: strong(light, { fill: fill(accent) }) };
  }
}

async function fileStyle(node: Element, ctx: DrawingContext): Promise<TableStyle> {
  const style: TableStyle = {};
  for (const part of kids(node)) {
    if (part.localName === "tblBg") continue;
    const text = kid(part, "tcTxStyle");
    const cell = kid(part, "tcStyle");
    const borders: PartStyle["borders"] = {};
    for (const side of kids(kid(cell, "tcBdr"))) {
      const ref = kid(side, "lnRef");
      const n = Number(attr(ref, "idx") ?? 0);
      borders[side.localName as Side] = kid(side, "ln") ? ((await readStroke(kid(side, "ln"), ctx, null)) ?? null) : n > 0 ? await readStroke(ctx.theme.lines[n - 1], ctx, null, readColor(ref, ctx.scheme)) : null;
    }
    const fillRef = kid(cell, "fillRef");
    const flag = (name: string) => (attr(text, name) === "on" ? true : attr(text, name) === "off" ? false : undefined);
    style[part.localName as PartName] = {
      fill: kid(cell, "fill") ? await readFill(kid(cell, "fill"), ctx) : fillRef && Number(attr(fillRef, "idx")) > 0 ? await readFill(ctx.theme.fills[Number(attr(fillRef, "idx")) - 1], ctx, readColor(fillRef, ctx.scheme)) : undefined,
      color: readColor(text, ctx.scheme) ?? readColor(kid(text, "fontRef"), ctx.scheme) ?? undefined, bold: flag("b"), italic: flag("i"), borders,
    };
  }
  return style;
}

export interface TableOptions {
  /** ppt/tableStyles.xml */
  tableStyles?: Document | null;
  /** Default text style, weakest first. */
  styles: (Element | undefined)[];
  slideNumber?: number;
}

/** Cells with vertical text: laid out along the cell's height, then turned around the middle. Call once fonts are ready. */
export function turnCells(root: ParentNode) {
  for (const text of root.querySelectorAll<HTMLElement>("[data-turn]")) {
    const holder = text.parentElement!;
    const cell = holder.closest("td")!.getBoundingClientRect();
    const at = holder.getBoundingClientRect();
    const length = Math.min(Math.max(text.offsetWidth, cell.height - 8 * PX), cell.height);
    text.style.width = `${length}px`;
    text.style.left = `${cell.left - at.left + (cell.width - length) / 2}px`;
    text.style.top = `${cell.top - at.top + (cell.height - text.offsetHeight) / 2}px`;
    text.dataset.rot = text.dataset.turn;
  }
}

const css = (stroke: Stroke | null | undefined) => (stroke ? `${px(stroke.width)} ${stroke.dash ? (stroke.dash[0] <= 1 ? "dotted" : "dashed") : "solid"} ${cssColor(stroke.color)}` : "none");
/** Tables are laid out with CSS, which has no gradients in PDF output: take the middle colour. */
const flat = (paint: Paint | null | undefined): string => (!paint || "image" in paint ? "" : cssColor("color" in paint ? paint.color : paint.gradient.stops[Math.floor(paint.gradient.stops.length / 2)].color));

export async function renderTable(host: LayoutHost, tbl: Element, ctx: DrawingContext, w: number, options: TableOptions): Promise<HTMLElement> {
  const doc = host.document;
  const props = kid(tbl, "tblPr");
  const on = (name: string) => /^(1|true)$/.test(attr(props, name) ?? "");
  const id = kid(props, "tableStyleId")?.textContent?.trim() ?? "";
  const saved = kids(options.tableStyles?.documentElement, "tblStyle").find((s) => attr(s, "styleId") === id);
  const style: TableStyle = (saved ? await fileStyle(saved, ctx) : id ? builtInStyle(id, ctx) : null) ?? {};
  const columns = kids(kid(tbl, "tblGrid"), "gridCol").map((c) => emu(attr(c, "w")));
  const rows = kids(tbl, "tr");
  const total = columns.reduce((a, b) => a + b, 0) || w;
  const table = el(doc, "table", { width: px(total), tableLayout: "fixed", borderCollapse: "collapse" });
  table.append(el(doc, "colgroup", null, ...columns.map((c) => el(doc, "col", { width: px(c) }))));
  const tableFill = await readFill(props, ctx);
  if (tableFill) table.style.backgroundColor = flat(tableFill);
  const lastRow = rows.length - 1;
  const lastCol = columns.length - 1;

  for (const [r, row] of rows.entries()) {
    const tr = el(doc, "tr", { height: px(emu(attr(row, "h"))) });
    for (const [c, tc] of kids(row, "tc").entries()) {
      if (/^(1|true)$/.test(attr(tc, "hMerge") ?? "") || /^(1|true)$/.test(attr(tc, "vMerge") ?? "")) continue;
      const colSpan = Number(attr(tc, "gridSpan") ?? 1);
      const rowSpan = Number(attr(tc, "rowSpan") ?? 1);
      const right = c + colSpan - 1;
      const bottom = r + rowSpan - 1;
      const header = on("firstRow") && r === 0;
      const footer = on("lastRow") && r === lastRow;
      // Weakest first.
      const parts: { style: PartStyle; edge: Record<"left" | "right" | "top" | "bottom", boolean> }[] = [];
      const add = (name: PartName, left: boolean, rightEdge: boolean, top: boolean, bottomEdge: boolean) => {
        const s = style[name];
        if (s) parts.push({ style: s, edge: { left, right: rightEdge, top, bottom: bottomEdge } });
      };
      const [atLeft, atRight, atTop, atBottom] = [c === 0, right === lastCol, r === 0, bottom === lastRow];
      add("wholeTbl", atLeft, atRight, atTop, atBottom);
      if (on("bandCol") && !(on("firstCol") && atLeft) && !(on("lastCol") && atRight)) add((c - (on("firstCol") ? 1 : 0)) % 2 === 0 ? "band1V" : "band2V", true, true, atTop, atBottom);
      if (on("bandRow") && !header && !footer) add((r - (on("firstRow") ? 1 : 0)) % 2 === 0 ? "band1H" : "band2H", atLeft, atRight, true, true);
      if (on("lastCol") && atRight) add("lastCol", true, true, atTop, atBottom);
      if (on("firstCol") && atLeft) add("firstCol", true, true, atTop, atBottom);
      if (footer) add("lastRow", atLeft, atRight, true, true);
      if (header) add("firstRow", atLeft, atRight, true, true);

      const tcPr = kid(tc, "tcPr");
      const own = async (name: string) => readStroke(kid(tcPr, name), ctx, undefined);
      const borders = { left: await own("lnL"), right: await own("lnR"), top: await own("lnT"), bottom: await own("lnB") };
      let fill = await readFill(tcPr, ctx);
      let color: Rgba | undefined;
      let bold = false;
      let italic = false;
      for (const { style: s, edge } of [...parts].reverse()) {
        if (fill === undefined) fill = s.fill;
        color ??= s.color;
        for (const side of ["left", "right", "top", "bottom"] as const) {
          const found = edge[side] ? s.borders[side] : s.borders[side === "left" || side === "right" ? "insideV" : "insideH"];
          if (borders[side] === undefined && found !== undefined) borders[side] = found;
        }
      }
      for (const { style: s } of parts) {
        bold = s.bold ?? bold;
        italic = s.italic ?? italic;
      }
      const margin = (name: string, fallback: number) => (attr(tcPr, name) !== null ? emu(attr(tcPr, name)) : fallback);
      const anchor = attr(tcPr, "anchor");
      const td = el(doc, "td", {
        padding: [margin("marT", 3.6), margin("marR", 7.2), margin("marB", 3.6), margin("marL", 7.2)].map(px).join(" "), verticalAlign: anchor === "ctr" ? "middle" : anchor === "b" ? "bottom" : "top", backgroundColor: flat(fill),
        borderLeft: css(borders.left), borderRight: css(borders.right), borderTop: css(borders.top), borderBottom: css(borders.bottom), fontWeight: bold ? "700" : "", fontStyle: italic ? "italic" : "",
      }) as HTMLTableCellElement;
      td.colSpan = colSpan;
      td.rowSpan = rowSpan;
      const body = kid(tc, "txBody");
      if (body) {
        const text = await renderTextBody(doc, body, ctx, { styles: options.styles, color, font: ctx.theme.minor, slideNumber: options.slideNumber });
        const direction = attr(tcPr, "vert");
        if (direction && /^(vert|vert270|eaVert|mongolianVert)$/.test(direction)) {
          text.style.position = "absolute";
          text.style.width = "max-content";
          text.dataset.turn = direction === "vert270" ? "270" : "90";
          td.append(el(doc, "div", { position: "relative" }, text));
        } else td.append(text);
      }
      tr.append(td);
    }
    table.append(tr);
  }
  return table;
}
