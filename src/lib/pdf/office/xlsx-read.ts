import type { Rgba } from "./display-list";
import { attr, hexToRgba, hslToRgb, isOn, kid, kids, OfficePackage, readTheme, rgbToHsl } from "./ooxml";
import type { Theme } from "./ooxml";
import { builtInFormat, loadFormats } from "./sheet-format";
import { calculate } from "./sheet-formulas";
import type { FormulaWorld } from "./sheet-formulas";
import { DEFAULT_FONT, defaultPage, inRange, LAST_COLUMN, LAST_ROW, parseCell, parseRange, plainStyle } from "./sheet-model";
import type { Cell, CellBorder, CellFont, CellRange, CellStyle, CellValue, Sheet, SheetPage, TextPart, Workbook } from "./sheet-model";
import { builtInTableLook, ConditionalFormats, readTable, tableStyle } from "./sheet-rules";
import type { SheetTable, StyleChange, TableLook } from "./sheet-rules";

/** Reads .xlsx files. */

export const INDEXED = (
  "000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 800000 008000 000080 808000 800080 008080 C0C0C0 808080 9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF " +
  "000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333"
).split(" ");
/** How much of the foreground colour a fill pattern shows. */
export const PATTERNS: Record<string, number> = { solid: 1, darkGray: 0.75, mediumGray: 0.5, lightGray: 0.25, gray125: 0.125, gray0625: 0.0625, darkHorizontal: 0.5, darkVertical: 0.5, darkDown: 0.5, darkUp: 0.5, darkGrid: 0.6, darkTrellis: 0.7, lightHorizontal: 0.25, lightVertical: 0.25, lightDown: 0.25, lightUp: 0.25, lightGrid: 0.4, lightTrellis: 0.35 };
export const mix = (a: Rgba, b: Rgba, share: number): Rgba => [a[0] * share + b[0] * (1 - share), a[1] * share + b[1] * (1 - share), a[2] * share + b[2] * (1 - share), 1];

/** Letters Excel stores as _x000D_ and the like. */
const unescape = (text: string) => (text.includes("_x") ? text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, code: string) => String.fromCharCode(parseInt(code, 16))) : text).replace(/\r\n?/g, "\n");

class StyleReader {
  private palette = INDEXED;
  private fonts: CellFont[] = [];
  private fills: (Rgba | null)[] = [];
  private borders: CellStyle["borders"][] = [];
  private formats = new Map<number, string>();
  private readonly themeColors: string[];
  readonly styles: CellStyle[] = [];
  readonly changes: StyleChange[] = [];
  readonly looks = new Map<string, TableLook>();
  normal: CellFont = DEFAULT_FONT;

  constructor(root: Element | undefined, private readonly theme: Theme) {
    const c = theme.colors;
    this.themeColors = [c.lt1, c.dk1, c.lt2, c.dk2, c.accent1, c.accent2, c.accent3, c.accent4, c.accent5, c.accent6, c.hlink, c.folHlink];
    const custom = kids(kid(root, "colors", "indexedColors"), "rgbColor").map((n) => (attr(n, "rgb") ?? "").slice(-6));
    if (custom.length) this.palette = INDEXED.map((v, i) => custom[i] || v);
    for (const f of kids(kid(root, "numFmts"), "numFmt")) this.formats.set(Number(attr(f, "numFmtId")), attr(f, "formatCode") ?? "General");
    this.fonts = kids(kid(root, "fonts"), "font").map((f) => ({ ...DEFAULT_FONT, ...this.font(f) }));
    this.fills = kids(kid(root, "fills"), "fill").map((f) => this.fill(f, false) ?? null);
    this.borders = kids(kid(root, "borders"), "border").map((b) => this.border(b));
    const normalXf = kids(kid(root, "cellStyles"), "cellStyle").find((s) => attr(s, "builtinId") === "0");
    const base = kids(kid(root, "cellStyleXfs"), "xf")[Number(attr(normalXf, "xfId") ?? 0)];
    this.normal = this.fonts[Number(attr(base, "fontId") ?? 0)] ?? this.fonts[0] ?? DEFAULT_FONT;
    for (const xf of kids(kid(root, "cellXfs"), "xf")) {
      const a = kid(xf, "alignment");
      const turn = Number(attr(a, "textRotation") ?? 0);
      const id = Number(attr(xf, "numFmtId") ?? 0);
      this.styles.push({
        font: this.fonts[Number(attr(xf, "fontId") ?? 0)] ?? this.normal, fill: this.fills[Number(attr(xf, "fillId") ?? 0)] ?? null, borders: this.borders[Number(attr(xf, "borderId") ?? 0)] ?? {},
        horizontal: attr(a, "horizontal") ?? "general", vertical: attr(a, "vertical") ?? "bottom", wrap: /^(1|true)$/.test(attr(a, "wrapText") ?? ""), shrink: /^(1|true)$/.test(attr(a, "shrinkToFit") ?? ""),
        indent: Number(attr(a, "indent") ?? 0), rotation: turn === 255 ? 255 : turn > 90 ? 90 - turn : turn, reading: Number(attr(a, "readingOrder") ?? 0), format: this.formats.get(id) ?? builtInFormat(id),
      });
    }
    if (this.styles.length === 0) this.styles.push(plainStyle(this.normal));
    this.changes = kids(kid(root, "dxfs"), "dxf").map(this.change);
    for (const style of kids(kid(root, "tableStyles"), "tableStyle")) {
      const look: TableLook = {};
      for (const e of kids(style, "tableStyleElement")) {
        const change = this.changes[Number(attr(e, "dxfId") ?? -1)];
        if (change) look[(attr(e, "type") ?? "") as keyof TableLook] = change;
      }
      this.looks.set(attr(style, "name") ?? "", look);
    }
  }

  color = (node: Element | undefined): Rgba | null => {
    if (!node) return null;
    const rgb = attr(node, "rgb");
    const theme = attr(node, "theme");
    const index = attr(node, "indexed");
    let color: Rgba | null = null;
    if (rgb) color = hexToRgba(rgb);
    else if (theme !== null) color = hexToRgba(this.themeColors[Number(theme)] ?? "000000");
    else if (index !== null) color = index === "64" || Number(index) > 65 ? [0, 0, 0, 1] : index === "65" ? [1, 1, 1, 1] : hexToRgba(this.palette[Number(index)] ?? "000000");
    const tint = Number(attr(node, "tint") ?? 0);
    if (color && tint) {
      const [h, s, l] = rgbToHsl(color[0], color[1], color[2]);
      color = [...hslToRgb(h, s, tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint), 1];
    }
    return color;
  };

  /** Font settings that are present, from <font>, <rPr> or a partial style. */
  font(node: Element | undefined): Partial<CellFont> {
    const out: Partial<CellFont> = {};
    for (const n of kids(node)) {
      const val = attr(n, "val");
      switch (n.localName) {
        case "name": case "rFont": out.name = val ?? DEFAULT_FONT.name; break;
        case "sz": out.size = Number(val) || 11; break;
        case "b": out.bold = isOn(n); break;
        case "i": out.italic = isOn(n); break;
        case "strike": out.strike = isOn(n); break;
        case "u": out.underline = val === "none" ? null : /double/i.test(val ?? "") ? "double" : "single"; break;
        case "color": out.color = attr(n, "auto") ? null : this.color(n); break;
        case "vertAlign": out.script = val === "baseline" ? null : val; break;
        case "scheme": if (val === "major" || val === "minor") out.name = out.name || this.theme[val]; break;
      }
    }
    return out;
  }

  /** `partial`: in partial styles a plain fill keeps its colour in the background slot. */
  private fill(node: Element | undefined, partial: boolean): Rgba | null | undefined {
    const pattern = kid(node, "patternFill");
    if (pattern) {
      const type = attr(pattern, "patternType");
      const front = this.color(kid(pattern, "fgColor"));
      const back = this.color(kid(pattern, "bgColor"));
      if (partial && (!type || type === "solid")) return back ?? front;
      const share = PATTERNS[type ?? "none"];
      if (share === undefined) return null;
      return mix(front ?? [0, 0, 0, 1], back ?? [1, 1, 1, 1], share);
    }
    const stops = kids(kid(node, "gradientFill"), "stop").map((s) => this.color(kid(s, "color"))).filter((c): c is Rgba => c !== null);
    return stops.length ? mix(stops[0], stops[stops.length - 1], 0.5) : undefined;
  }

  private line(node: Element | undefined): CellBorder | undefined {
    const style = attr(node, "style");
    return style && style !== "none" ? { style, color: this.color(kid(node, "color")) ?? [0, 0, 0, 1] } : undefined;
  }

  private border(node: Element | undefined): CellStyle["borders"] {
    const out: CellStyle["borders"] = {};
    for (const [side, names] of [["left", ["left", "start"]], ["right", ["right", "end"]], ["top", ["top"]], ["bottom", ["bottom"]]] as const) {
      const line = this.line(names.map((n) => kid(node, n)).find(Boolean));
      if (line) out[side] = line;
    }
    const diagonal = this.line(kid(node, "diagonal"));
    if (diagonal && /^(1|true)$/.test(attr(node, "diagonalUp") ?? "")) out.up = diagonal;
    if (diagonal && /^(1|true)$/.test(attr(node, "diagonalDown") ?? "")) out.down = diagonal;
    return out;
  }

  change = (node: Element): StyleChange => {
    const out: StyleChange = {};
    const font = this.font(kid(node, "font"));
    if (Object.keys(font).length) out.font = font;
    const fill = this.fill(kid(node, "fill"), true);
    if (fill) out.fill = fill;
    const border = kid(node, "border");
    if (border) {
      out.borders = this.border(border);
      const [horizontal, vertical] = [this.line(kid(border, "horizontal")), this.line(kid(border, "vertical"))];
      if (horizontal || vertical) out.inner = { horizontal, vertical };
    }
    const format = kid(node, "numFmt");
    if (format) out.format = attr(format, "formatCode") ?? undefined;
    return out;
  };

  /** Text with one or more fonts: <si>, <is>. */
  text(node: Element | undefined): { text: string; parts?: TextPart[] } {
    const runs = kids(node, "r");
    if (runs.length === 0) return { text: unescape(kids(node, "t").map((t) => t.textContent ?? "").join("")) };
    const parts = runs.map((r) => {
      const rPr = kid(r, "rPr");
      return { text: unescape(kid(r, "t")?.textContent ?? ""), font: rPr ? { ...this.normal, bold: false, italic: false, underline: null, strike: false, color: null, script: null, ...this.font(rPr) } : null };
    });
    const text = parts.map((p) => p.text).join("");
    return parts.some((p) => p.font) ? { text, parts } : { text };
  }
}

/** Splits "'My sheet'!$A$1:$B$2,Other!$C:$C" and drops the sheet names. */
function namedRanges(text: string): CellRange[] {
  const parts = text.match(/(?:'(?:[^']|'')*'|[^,'])+/g) ?? [];
  return parts.map((p) => parseRange(p.slice(p.lastIndexOf("!") + 1))).filter((r): r is CellRange => r !== null);
}

const yes = (value: string | null) => /^(1|true)$/.test(value ?? "");

function readPage(root: Element): SheetPage {
  const setup = kid(root, "pageSetup");
  const code = attr(setup, "paperSize");
  const orientation = attr(setup, "orientation");
  const page = defaultPage(code ? Number(code) : null, orientation === "landscape" || orientation === "portrait" ? orientation : null);
  const margins = kid(root, "pageMargins");
  const inch = (name: string, fallback: number) => (attr(margins, name) !== null ? Math.max(0, Number(attr(margins, name))) * 72 : fallback);
  page.margin = { top: inch("top", 54), right: inch("right", 50.4), bottom: inch("bottom", 54), left: inch("left", 50.4) };
  page.headerAt = inch("header", 21.6);
  page.footerAt = inch("footer", 21.6);
  if (yes(attr(kid(root, "sheetPr", "pageSetUpPr"), "fitToPage"))) page.fit = { width: Number(attr(setup, "fitToWidth") ?? 1), height: Number(attr(setup, "fitToHeight") ?? 1) };
  else if (attr(setup, "scale") && attr(setup, "scale") !== "100") page.scale = Math.min(4, Math.max(0.1, Number(attr(setup, "scale")) / 100));
  page.overThenDown = attr(setup, "pageOrder") === "overThenDown";
  page.firstNumber = yes(attr(setup, "useFirstPageNumber")) ? Number(attr(setup, "firstPageNumber") ?? 1) : null;
  const print = kid(root, "printOptions");
  page.centerX = yes(attr(print, "horizontalCentered"));
  page.centerY = yes(attr(print, "verticalCentered"));
  page.gridlines = yes(attr(print, "gridLines"));
  const hf = kid(root, "headerFooter");
  const text = (name: string) => kid(hf, name)?.textContent ?? "";
  page.header = text("oddHeader");
  page.footer = text("oddFooter");
  if (yes(attr(hf, "differentFirst"))) [page.firstHeader, page.firstFooter] = [text("firstHeader"), text("firstFooter")];
  if (yes(attr(hf, "differentOddEven"))) [page.evenHeader, page.evenFooter] = [text("evenHeader"), text("evenFooter")];
  return page;
}

/** Pixel width of the widest digit at 96 dpi: the unit of Excel's column widths. */
export function digitWidth(font: CellFont): number {
  const n = font.name.toLowerCase();
  const share = /verdana/.test(n) ? 0.636 : /tahoma|segoe/.test(n) ? 0.545 : /courier|consolas/.test(n) ? 0.6 : /calibri|narrow|carlito|gill/.test(n) ? 0.507 : /times|garamond|georgia/.test(n) ? 0.5 : 0.556;
  return Math.max(1, Math.round((font.size * 96) / 72 * share));
}

export async function readXlsx(file: File): Promise<Workbook> {
  const pkg = await OfficePackage.open(file, { name: "Excel", modern: "xlsx", old: "xls" });
  await loadFormats();
  try {
    return await read(pkg);
  } catch (error) {
    pkg.dispose();
    throw error;
  }
}

async function read(pkg: OfficePackage): Promise<Workbook> {
  const main = (await pkg.related("", "officeDocument")) ?? "xl/workbook.xml";
  if (/\.bin$/.test(main)) throw new Error("This is an Excel binary workbook (.xlsb). Save it as .xlsx, then convert that file.");
  const workbook = (await pkg.xml(main))?.documentElement;
  if (!workbook) throw new Error("This Excel file is damaged: its list of sheets is missing.");
  const rels = await pkg.rels(main);
  const byType = (type: string, name: string) => [...rels.values()].find((r) => r.type === type)?.target ?? name;
  const theme = readTheme(await pkg.xml(byType("theme", "xl/theme/theme1.xml")));
  const styles = new StyleReader((await pkg.xml(byType("styles", "xl/styles.xml")))?.documentElement, theme);
  const strings = kids((await pkg.xml(byType("sharedStrings", "xl/sharedStrings.xml")))?.documentElement, "si").map((si) => styles.text(si));
  const date1904 = yes(attr(kid(workbook, "workbookPr"), "date1904"));

  const entries = kids(kid(workbook, "sheets"), "sheet").map((s) => {
    const id = [...s.attributes].find((a) => a.localName === "id" && a.prefix)?.value ?? "";
    return { name: attr(s, "name") ?? "", hidden: /hidden/i.test(attr(s, "state") ?? ""), target: rels.get(id) };
  });
  const names = kids(kid(workbook, "definedNames"), "definedName").map((d) => ({ name: attr(d, "name") ?? "", sheet: attr(d, "localSheetId"), text: d.textContent ?? "" }));

  const sheets = new Map<string, { sheet: Sheet; hidden: boolean }>();
  const values = new Map<Cell, CellValue>();
  const working = new Set<Cell>();
  const extents = new Map<string, { row: number; column: number }>();
  const world: FormulaWorld = {
    date1904,
    valueAt: (name, row, column) => {
      const cell = sheets.get(name)?.sheet.rows.get(row)?.get(column);
      if (!cell) return null;
      if (!cell.formula) return cell.value;
      let value = values.get(cell);
      if (value === undefined) {
        if (working.has(cell)) throw new Error("The formula refers to itself");
        working.add(cell);
        const found = calculate(cell.formula.text, world, { sheet: name, row, column, down: cell.formula.down, right: cell.formula.right });
        working.delete(cell);
        if (found === undefined) throw new Error("Unknown formula");
        values.set(cell, (value = found));
      }
      return value;
    },
    extent: (name) => {
      let found = extents.get(name);
      if (!found) {
        found = { row: 0, column: 0 };
        for (const [r, cells] of sheets.get(name)?.sheet.rows ?? []) {
          if (r > found.row) found.row = r;
          for (const c of cells.keys()) if (c > found.column) found.column = c;
        }
        extents.set(name, found);
      }
      return found;
    },
    name: (name) => names.find((n) => n.name.toLowerCase() === name.toLowerCase())?.text,
  };

  let cellCount = 0;
  for (const [index, entry] of entries.entries()) {
    const part = entry.target?.target;
    const root = (await pkg.xml(part))?.documentElement;
    if (!root || !part) continue;
    const own = names.filter((n) => n.sheet === String(index));
    const sheet = await readSheet(pkg, part, root, entry.name, styles, strings, theme, world, own);
    for (const cells of sheet.rows.values()) cellCount += cells.size;
    if (cellCount > 400000) throw new Error("This workbook is too big to convert in the browser (more than 400,000 cells). Split it into smaller files, or set a print area in Excel, then try again.");
    sheets.set(entry.name, { sheet, hidden: entry.hidden });
  }

  // Formulas saved without their results (files written by scripts): work them out.
  for (const { sheet } of sheets.values())
    for (const [r, cells] of sheet.rows)
      for (const [c, cell] of cells) {
        if (!cell.formula) continue;
        try {
          cell.value = world.valueAt(sheet.name, r, c);
          cell.error = typeof cell.value === "string" && /^#[A-Z/0]+[!?A]?$/.test(cell.value);
        } catch {
          /* a function this calculator doesn't know: the cell stays empty, as it is in the file */
        }
      }

  const title = kid((await pkg.xml("docProps/core.xml"))?.documentElement, "title")?.textContent?.trim();
  const visible = [...sheets.values()].filter((s) => !s.hidden).map((s) => s.sheet);
  return { sheets: visible, date1904, font: styles.normal, title: title || undefined, pkg, theme, valueAt: world.valueAt };
}

async function readSheet(pkg: OfficePackage, part: string, root: Element, name: string, styles: StyleReader, strings: { text: string; parts?: TextPart[] }[], theme: Theme, world: FormulaWorld, names: { name: string; text: string }[]): Promise<Sheet> {
  const rels = await pkg.rels(part);
  const digit = digitWidth(styles.normal);
  const toPoints = (chars: number) => Math.trunc(((256 * chars + Math.trunc(128 / digit)) / 256) * digit) * 0.75;
  const formatPr = kid(root, "sheetFormatPr");
  const view = kid(root, "sheetViews", "sheetView");
  const pane = kid(view, "pane");
  const frozen = /frozen/i.test(attr(pane, "state") ?? "");
  const start = parseCell(attr(view, "topLeftCell") ?? "A1");
  const standard = attr(formatPr, "defaultColWidth");
  const plainWidth = Math.ceil((Number(attr(formatPr, "baseColWidth") ?? 8) * digit + 5) / 8) * 8 * 0.75;
  const sheet: Sheet = {
    name, part, rows: new Map(), widths: new Map(), defaultWidth: standard !== null ? toPoints(Number(standard)) : plainWidth, heights: new Map(), defaultHeight: Number(attr(formatPr, "defaultRowHeight") ?? 15) || 15, hideOtherRows: yes(attr(formatPr, "zeroHeight")),
    columnStyles: new Map(), rowStyles: new Map(), merges: [], rtl: yes(attr(view, "rightToLeft")), gridlines: attr(view, "showGridLines") !== "0" && attr(view, "showGridLines") !== "false",
    frozenRows: frozen ? Math.max(0, Number(attr(pane, "ySplit") ?? 0)) + (start?.r ?? 0) : 0, frozenColumns: frozen ? Math.max(0, Number(attr(pane, "xSplit") ?? 0)) + (start?.c ?? 0) : 0, titleRows: null, titleColumns: null, printAreas: [],
    rowBreaks: kids(kid(root, "rowBreaks"), "brk").map((b) => Number(attr(b, "id"))), columnBreaks: kids(kid(root, "colBreaks"), "brk").map((b) => Number(attr(b, "id"))),
    page: readPage(root), autoWidth: !kid(root, "cols") && standard === null, restyle: (_r, _c, _cell, style) => style, extras: () => null, styledAreas: [], chartOnly: root.localName === "chartsheet",
  };

  for (const col of kids(kid(root, "cols"), "col")) {
    const from = Number(attr(col, "min")) - 1;
    const to = Math.min(Number(attr(col, "max")) - 1, from + 2000);
    const width = yes(attr(col, "hidden")) ? 0 : attr(col, "width") !== null ? toPoints(Number(attr(col, "width"))) : sheet.defaultWidth;
    const style = attr(col, "style");
    for (let c = from; c <= to; c++) {
      sheet.widths.set(c, width);
      if (style) sheet.columnStyles.set(c, styles.styles[Number(style)] ?? styles.styles[0]);
    }
  }

  const shared = new Map<string, { text: string; r: number; c: number }>();
  let r = -1;
  for (const row of kids(kid(root, "sheetData"), "row")) {
    r = attr(row, "r") !== null ? Number(attr(row, "r")) - 1 : r + 1;
    const height = attr(row, "ht");
    if (yes(attr(row, "hidden"))) sheet.heights.set(r, { height: 0, fixed: true });
    else if (height !== null) sheet.heights.set(r, { height: Number(height), fixed: yes(attr(row, "customHeight")) });
    else if (sheet.hideOtherRows) sheet.heights.set(r, { height: sheet.defaultHeight, fixed: false });
    if (attr(row, "s") !== null && yes(attr(row, "customFormat"))) sheet.rowStyles.set(r, styles.styles[Number(attr(row, "s"))] ?? styles.styles[0]);
    const cells = new Map<number, Cell>();
    let c = -1;
    for (let node = row.firstElementChild; node; node = node.nextElementSibling) {
      if (node.localName !== "c") continue;
      const ref = attr(node, "r");
      c = ref ? (parseCell(ref)?.c ?? c + 1) : c + 1;
      const cell: Cell = { value: null, style: styles.styles[Number(node.getAttribute("s") ?? 0)] ?? styles.styles[0] };
      const type = node.getAttribute("t") ?? "n";
      const stored = kid(node, "v")?.textContent ?? null;
      if (type === "s" && stored !== null) {
        const text = strings[Number(stored)];
        cell.value = text?.text ?? "";
        if (text?.parts) cell.parts = text.parts;
      } else if (type === "inlineStr") {
        const text = styles.text(kid(node, "is"));
        cell.value = text.text;
        if (text.parts) cell.parts = text.parts;
      } else if (stored !== null && stored !== "") {
        if (type === "b") cell.value = stored === "1" || stored === "true";
        else if (type === "e") [cell.value, cell.error] = [stored, true];
        else if (type === "str") cell.value = unescape(stored);
        else if (type === "d") {
          const date = Date.parse(stored);
          cell.value = Number.isFinite(date) ? (date - Date.UTC(1899, 11, 30)) / 86400000 - (world.date1904 ? 1462 : 0) : stored;
        } else cell.value = Number.isFinite(Number(stored)) ? Number(stored) : stored;
      } else if (type === "str" && stored === "") cell.value = "";
      const f = kid(node, "f");
      if (f) {
        const id = attr(f, "si");
        const text = f.textContent ?? "";
        if (id !== null && text) shared.set(id, { text, r, c });
        const master = id !== null && !text ? shared.get(id) : undefined;
        if (stored === null || (stored === "" && type === "n")) {
          if (text) cell.formula = { text, down: 0, right: 0 };
          else if (master) cell.formula = { text: master.text, down: r - master.r, right: c - master.c };
        }
      }
      if (cell.value === "") cell.value = null;
      cells.set(c, cell);
    }
    if (cells.size) sheet.rows.set(r, cells);
  }

  sheet.merges = kids(kid(root, "mergeCells"), "mergeCell").map((m) => parseRange(attr(m, "ref") ?? "")).filter((m): m is CellRange => m !== null);
  for (const link of kids(kid(root, "hyperlinks"), "hyperlink")) {
    const range = parseRange(attr(link, "ref") ?? "");
    const id = [...link.attributes].find((a) => a.localName === "id" && a.prefix)?.value;
    const target = id ? rels.get(id) : undefined;
    if (!range || !target?.external || !/^(https?|mailto|ftp|tel):/i.test(target.target)) continue;
    const cell = sheet.rows.get(range.r1)?.get(range.c1);
    if (cell) cell.link = target.target;
  }
  for (const n of names) {
    if (/Print_Area$/i.test(n.name)) sheet.printAreas = namedRanges(n.text);
    if (/Print_Titles$/i.test(n.name))
      for (const range of namedRanges(n.text)) {
        if (range.c2 === LAST_COLUMN) sheet.titleRows = [range.r1, range.r2];
        else if (range.r2 === LAST_ROW) sheet.titleColumns = [range.c1, range.c2];
      }
  }

  const tables: SheetTable[] = [];
  for (const rel of rels.values()) {
    if (rel.type !== "table") continue;
    const node = (await pkg.xml(rel.target))?.documentElement;
    const table = node && readTable(node, (look) => styles.looks.get(look) ?? builtInTableLook(look, theme));
    if (table) tables.push(table);
  }
  const formats = new ConditionalFormats(root, name, styles.changes, world, styles.color, styles.change);
  const value = (cell: Cell | undefined) => cell?.value ?? null;
  sheet.styledAreas = [...tables.map((t) => t.range), ...formats.areas];
  if (tables.length || formats.active) {
    sheet.restyle = (row, column, cell, style) => {
      const table = tables.find((t) => inRange(t.range, row, column));
      const base = table ? tableStyle(table, row, column, style, styles.normal) : style;
      return formats.active ? formats.style(row, column, value(cell), base) : base;
    };
    if (formats.active) sheet.extras = (row, column, cell) => formats.extra(row, column, value(cell));
  }

  const drawing = [...(kid(root, "drawing")?.attributes ?? [])].find((a) => a.localName === "id")?.value;
  if (drawing) sheet.drawing = rels.get(drawing)?.target;
  return sheet;
}

