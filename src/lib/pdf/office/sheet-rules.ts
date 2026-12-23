import type { Rgba } from "./display-list";
import { attr, find, findAll, hexToRgba, hslToRgb, kid, kids, rgbToHsl } from "./ooxml";
import type { Theme } from "./ooxml";
import { calculate, compareValues } from "./sheet-formulas";
import type { FormulaWorld } from "./sheet-formulas";
import { inRange, parseRange } from "./sheet-model";
import type { CellExtra, CellFont, CellBorder, CellRange, CellStyle, CellValue, Side } from "./sheet-model";

/** Looks that depend on values or position: conditional formats and table styles. */

/** A partial style ("dxf"): only what it changes. */
export interface StyleChange {
  font?: Partial<CellFont>;
  fill?: Rgba | null;
  borders?: CellStyle["borders"];
  /** Lines between the rows and columns of the area. */
  inner?: { horizontal?: CellBorder; vertical?: CellBorder };
  format?: string;
}

export const applyChange = (style: CellStyle, change: StyleChange): CellStyle => ({
  ...style,
  font: change.font ? { ...style.font, ...change.font } : style.font,
  fill: change.fill !== undefined ? change.fill : style.fill,
  borders: change.borders ? { ...style.borders, ...change.borders } : style.borders,
  format: change.format ?? style.format,
});

// ---------------------------------------------------------------------------
// Conditional formats
// ---------------------------------------------------------------------------

interface Threshold {
  type: string;
  value: string;
  /** The value itself reaches the step (icon sets can say "more than"). */
  included: boolean;
}
interface Rule {
  type: string;
  priority: number;
  stop: boolean;
  change: StyleChange | null;
  ranges: CellRange[];
  formulas: string[];
  node: Element;
  data?: { sorted: number[]; counts: Map<string, number>; min: number; max: number; average: number; deviation: number };
  thresholds: Threshold[];
  colors: Rgba[];
  extended?: Element;
}

const thresholds = (node: Element | undefined): Threshold[] =>
  kids(node, "cfvo").map((c) => ({ type: attr(c, "type") ?? "num", value: attr(c, "val") ?? kid(c, "f")?.textContent ?? "0", included: attr(c, "gte") !== "0" }));

export class ConditionalFormats {
  private rules: Rule[] = [];

  constructor(sheet: Element, private readonly name: string, changes: StyleChange[], private readonly world: FormulaWorld, readColor: (node: Element | undefined) => Rgba | null, readChange: (node: Element) => StyleChange) {
    // Newer details (gradient bars, their limits) are stored apart and linked by id.
    const extended = new Map<string, Element>();
    const later: { node: Element; ranges: CellRange[] }[] = [];
    for (const ext of kids(kid(sheet, "extLst"), "ext"))
      for (const block of findAll(ext, "conditionalFormatting")) {
        const ranges = parseRanges(find(block, "sqref")?.textContent ?? "");
        for (const node of kids(block, "cfRule")) {
          extended.set(attr(node, "id") ?? "", node);
          later.push({ node, ranges });
        }
      }
    const used = new Set<string>();
    for (const block of kids(sheet, "conditionalFormatting")) {
      const ranges = parseRanges(attr(block, "sqref") ?? "");
      for (const node of kids(block, "cfRule")) {
        const id = find(kid(node, "extLst"), "id")?.textContent ?? "";
        used.add(id);
        const type = attr(node, "type") ?? "";
        const body = kid(node, type);
        const dxf = attr(node, "dxfId");
        this.rules.push({
          type, ranges, node, priority: Number(attr(node, "priority") ?? 0), stop: /^(1|true)$/.test(attr(node, "stopIfTrue") ?? ""), change: dxf !== null ? (changes[Number(dxf)] ?? null) : null,
          formulas: kids(node, "formula").map((f) => f.textContent ?? ""), thresholds: thresholds(body), colors: kids(body, "color").map((c) => readColor(c) ?? [0.4, 0.6, 0.9, 1]), extended: extended.get(id),
        });
      }
    }
    for (const { node, ranges } of later) {
      if (used.has(attr(node, "id") ?? "") || ranges.length === 0) continue;
      const type = attr(node, "type") ?? "";
      const body = kid(node, type);
      const dxf = kid(node, "dxf");
      this.rules.push({
        type, ranges, node, priority: Number(attr(node, "priority") ?? 0), stop: /^(1|true)$/.test(attr(node, "stopIfTrue") ?? ""), change: dxf ? readChange(dxf) : null, formulas: kids(node, "f").map((f) => f.textContent ?? ""), thresholds: thresholds(body),
        colors: type === "dataBar" ? [readColor(kid(body, "fillColor")) ?? [0.39, 0.56, 0.78, 1]] : kids(body, "color").map((c) => readColor(c) ?? [0.4, 0.6, 0.9, 1]), extended: node,
      });
    }
    this.rules.sort((a, b) => a.priority - b.priority);
  }

  get active() {
    return this.rules.length > 0;
  }
  /** Areas where empty cells can get a look too. */
  get areas() {
    return this.rules.filter((r) => r.type === "expression" || r.type === "containsBlanks").flatMap((r) => r.ranges);
  }

  private value = (r: number, c: number) => this.world.valueAt(this.name, r, c);

  private stats(rule: Rule) {
    if (!rule.data) {
      const numbers: number[] = [];
      const counts = new Map<string, number>();
      const last = this.world.extent(this.name);
      for (const range of rule.ranges)
        for (let r = range.r1; r <= Math.min(range.r2, last.row); r++)
          for (let c = range.c1; c <= Math.min(range.c2, last.column); c++) {
            const v = this.value(r, c);
            if (v === null || v === "") continue;
            if (typeof v === "number") numbers.push(v);
            const key = String(v).toLowerCase();
            counts.set(key, (counts.get(key) ?? 0) + 1);
          }
      const sorted = numbers.sort((a, b) => a - b);
      const average = sorted.reduce((a, b) => a + b, 0) / (sorted.length || 1);
      rule.data = { sorted, counts, min: sorted[0] ?? 0, max: sorted[sorted.length - 1] ?? 0, average, deviation: Math.sqrt(sorted.reduce((s, v) => s + (v - average) ** 2, 0) / Math.max(1, sorted.length - 1)) };
    }
    return rule.data;
  }

  private level(rule: Rule, t: Threshold): number {
    const { sorted, min, max } = this.stats(rule);
    const n = () => {
      const plain = Number(t.value);
      if (Number.isFinite(plain)) return plain;
      const v = calculate(t.value, this.world, { sheet: this.name, row: 0, column: 0, down: 0, right: 0 });
      return typeof v === "number" ? v : 0;
    };
    switch (t.type) {
      case "min": return min;
      case "max": return max;
      case "autoMin": return Math.min(0, min);
      case "autoMax": return Math.max(0, max);
      case "percent": return min + ((max - min) * n()) / 100;
      case "percentile": {
        const at = ((sorted.length - 1) * n()) / 100;
        const low = Math.floor(at);
        return (sorted[low] ?? 0) + ((sorted[low + 1] ?? sorted[low] ?? 0) - (sorted[low] ?? 0)) * (at - low);
      }
      default: return n();
    }
  }

  private applies(rule: Rule, r: number, c: number, value: CellValue): boolean {
    const range = rule.ranges.find((x) => inRange(x, r, c));
    if (!range) return false;
    // Formulas are written for the first cell of the first range.
    const first = { row: Math.min(...rule.ranges.map((x) => x.r1)), column: Math.min(...rule.ranges.map((x) => x.c1)) };
    const result = (formula: string | undefined) => (formula === undefined ? undefined : calculate(formula, this.world, { sheet: this.name, row: r, column: c, down: r - first.row, right: c - first.column }));
    const text = () => String(value ?? "").toLowerCase();
    const wanted = () => (attr(rule.node, "text") ?? "").toLowerCase();
    switch (rule.type) {
      case "expression": {
        const v = result(rule.formulas[0]);
        return typeof v === "string" ? false : Boolean(v);
      }
      case "cellIs": {
        const a = result(rule.formulas[0]);
        const b = result(rule.formulas[1]);
        if (a === undefined || (value === null && a !== null && a !== 0 && a !== "")) return false;
        const d = compareValues(value, a);
        switch (attr(rule.node, "operator")) {
          case "lessThan": return d < 0;
          case "lessThanOrEqual": return d <= 0;
          case "equal": return d === 0;
          case "notEqual": return d !== 0;
          case "greaterThanOrEqual": return d >= 0;
          case "greaterThan": return d > 0;
          case "between": case "notBetween": {
            if (b === undefined) return false;
            const [low, high] = compareValues(a, b) <= 0 ? [a, b] : [b, a];
            const inside = compareValues(value, low) >= 0 && compareValues(value, high) <= 0;
            return inside === (attr(rule.node, "operator") === "between");
          }
          default: return false;
        }
      }
      case "containsText": return wanted() !== "" && text().includes(wanted());
      case "notContainsText": return !text().includes(wanted());
      case "beginsWith": return wanted() !== "" && text().startsWith(wanted());
      case "endsWith": return wanted() !== "" && text().endsWith(wanted());
      case "containsBlanks": return text().trim() === "";
      case "notContainsBlanks": return text().trim() !== "";
      case "containsErrors": return /^#(n\/a|ref!|div\/0!|value!|name\?|num!|null!)$/.test(text());
      case "notContainsErrors": return !/^#(n\/a|ref!|div\/0!|value!|name\?|num!|null!)$/.test(text());
      case "duplicateValues": return value !== null && (this.stats(rule).counts.get(text()) ?? 0) > 1;
      case "uniqueValues": return value !== null && this.stats(rule).counts.get(text()) === 1;
      case "timePeriod": {
        const v = result(rule.formulas[0]);
        return typeof v === "string" ? false : Boolean(v);
      }
      case "top10": {
        if (typeof value !== "number") return false;
        const { sorted } = this.stats(rule);
        const rank = Number(attr(rule.node, "rank") ?? 10);
        const count = Math.max(1, Math.min(sorted.length, attr(rule.node, "percent") === "1" ? Math.floor((sorted.length * rank) / 100) : rank));
        return attr(rule.node, "bottom") === "1" ? value <= sorted[count - 1] : value >= sorted[sorted.length - count];
      }
      case "aboveAverage": {
        if (typeof value !== "number") return false;
        const { average, deviation } = this.stats(rule);
        const above = attr(rule.node, "aboveAverage") !== "0";
        const limit = average + (above ? 1 : -1) * Number(attr(rule.node, "stdDev") ?? 0) * deviation;
        return (above ? value > limit : value < limit) || (attr(rule.node, "equalAverage") === "1" && value === limit);
      }
      default: return false;
    }
  }

  style(r: number, c: number, value: CellValue, style: CellStyle): CellStyle {
    const found: StyleChange[] = [];
    for (const rule of this.rules) {
      if (rule.type === "colorScale") {
        if (typeof value === "number" && rule.ranges.some((x) => inRange(x, r, c))) found.push({ fill: this.scale(rule, value) });
      } else if (rule.type !== "dataBar" && rule.type !== "iconSet" && this.applies(rule, r, c, value)) {
        if (rule.change) found.push(rule.change);
        if (rule.stop) break;
      }
    }
    // The first rule wins wherever two of them change the same thing.
    return found.reverse().reduce((s, change) => applyChange(s, change), style);
  }

  private scale(rule: Rule, value: number): Rgba {
    const stops = rule.thresholds.map((t) => this.level(rule, t));
    const { colors } = rule;
    const last = Math.min(stops.length, colors.length) - 1;
    if (value <= stops[0]) return colors[0];
    for (let i = 0; i < last; i++)
      if (value <= stops[i + 1]) {
        const at = stops[i + 1] === stops[i] ? 0 : (value - stops[i]) / (stops[i + 1] - stops[i]);
        return colors[i].map((v, k) => v + (colors[i + 1][k] - v) * at) as Rgba;
      }
    return colors[last];
  }

  extra(r: number, c: number, value: CellValue): CellExtra | null {
    if (typeof value !== "number") return null;
    const out: CellExtra = {};
    for (const rule of this.rules) {
      if ((rule.type !== "dataBar" && rule.type !== "iconSet") || !rule.ranges.some((x) => inRange(x, r, c))) continue;
      const body = kid(rule.node, rule.type);
      const hideValue = attr(body, "showValue") === "0";
      if (rule.type === "dataBar" && !out.bar) {
        const newer = kid(rule.extended, "dataBar");
        const [low, high] = (newer ? thresholds(newer) : rule.thresholds).map((t) => this.level(rule, t));
        const longest = Number(attr(newer ?? body, "maxLength") ?? (newer ? 100 : 90)) / 100;
        const shortest = newer ? 0 : Number(attr(body, "minLength") ?? 10) / 100;
        const span = high - low || 1;
        const share = (v: number) => Math.max(0, Math.min(1, (v - low) / span));
        const color = rule.colors[0] ?? ([0.39, 0.56, 0.78, 1] as Rgba);
        const zero = newer && low < 0 ? share(0) : 0;
        const to = newer ? share(value) * longest : shortest + share(value) * (longest - shortest);
        out.hideValue ||= hideValue;
        out.bar = { from: Math.min(zero, to), to: Math.max(zero, to), color: value < 0 && newer ? [1, 0, 0, 1] : color, gradient: !newer || attr(newer, "gradient") !== "0" };
      } else if (rule.type === "iconSet" && !out.icon) {
        const steps = rule.thresholds.map((t) => ({ at: this.level(rule, t), included: t.included }));
        let index = 0;
        for (let i = 1; i < steps.length; i++) if (steps[i].included ? value >= steps[i].at : value > steps[i].at) index = i;
        if (attr(body, "reverse") === "1") index = steps.length - 1 - index;
        out.hideValue ||= hideValue;
        out.icon = { set: attr(body, "iconSet") ?? "3TrafficLights1", index };
      }
    }
    return out.bar || out.icon ? out : null;
  }
}

export const parseRanges = (text: string): CellRange[] => text.trim().split(/\s+/).map(parseRange).filter((r): r is CellRange => r !== null);

// ---------------------------------------------------------------------------
// Table styles
// ---------------------------------------------------------------------------

type Part = "wholeTable" | "headerRow" | "totalRow" | "firstColumn" | "lastColumn" | "firstRowStripe" | "secondRowStripe" | "firstColumnStripe" | "secondColumnStripe";
export type TableLook = Partial<Record<Part, StyleChange>>;

/** Excel's own table styles, by name: TableStyleLight1-21, Medium1-28, Dark1-11. */
export function builtInTableLook(name: string, theme: Theme): TableLook | null {
  const m = /^TableStyle(Light|Medium|Dark)(\d+)$/.exec(name);
  if (!m) return null;
  const n = Number(m[2]) - 1;
  const text = hexToRgba(theme.colors.dk1);
  const paper = hexToRgba(theme.colors.lt1);
  const accent = (i: number) => (i === 0 ? text : hexToRgba(theme.colors[`accent${i}`]));
  const color = accent(n % 7);
  const line = (c: Rgba, style = "thin"): CellBorder => ({ style, color: c });
  const box = (b: CellBorder): CellStyle["borders"] => ({ top: b, bottom: b, left: b, right: b });
  const soft = (amount: number): Rgba => (n % 7 === 0 ? ([1 - 0.75 * amount, 1 - 0.75 * amount, 1 - 0.75 * amount, 1] as Rgba) : lighten(color, 1 - amount));
  const bold = { bold: true };
  const white = { bold: true, color: paper };
  const row = Math.floor(n / 7);

  if (m[1] === "Light") {
    if (row === 0) {
      const own = { color: n === 0 ? text : shade(color, 0.75) };
      return { wholeTable: { font: own, borders: { top: line(color), bottom: line(color) } }, headerRow: { font: bold, borders: { bottom: line(color) } }, totalRow: { font: bold, borders: { top: line(color) } }, firstColumn: { font: bold }, lastColumn: { font: bold }, firstRowStripe: { fill: soft(0.2) }, firstColumnStripe: { fill: soft(0.2) } };
    }
    if (row === 1) return { wholeTable: { borders: box(line(color)) }, headerRow: { font: white, fill: color }, totalRow: { font: bold, borders: { top: line(color, "double") } }, firstColumn: { font: bold }, lastColumn: { font: bold }, firstRowStripe: { borders: { top: line(color), bottom: line(color) } }, firstColumnStripe: { borders: { left: line(color), right: line(color) } } };
    return { wholeTable: { borders: box(line(color)), inner: { horizontal: line(color), vertical: line(color) } }, headerRow: { font: bold, borders: { bottom: line(color, "medium") } }, totalRow: { font: bold, borders: { top: line(color, "double") } }, firstColumn: { font: bold }, lastColumn: { font: bold }, firstRowStripe: { fill: soft(0.2) }, firstColumnStripe: { fill: soft(0.2) } };
  }
  if (m[1] === "Medium") {
    if (row === 0) return { wholeTable: { borders: box(line(soft(0.6))), inner: { horizontal: line(soft(0.6)) } }, headerRow: { font: white, fill: color }, totalRow: { font: bold, borders: { top: line(color, "double") } }, firstColumn: { font: bold }, lastColumn: { font: bold }, firstRowStripe: { fill: soft(0.2) }, firstColumnStripe: { fill: soft(0.2) } };
    if (row === 1) {
      const strong = { font: white, fill: color };
      return { wholeTable: { fill: soft(0.2), borders: {}, inner: { horizontal: line(paper), vertical: line(paper) } }, headerRow: { ...strong, borders: { bottom: line(paper, "thick") } }, totalRow: { ...strong, borders: { top: line(paper, "thick") } }, firstColumn: strong, lastColumn: strong, firstRowStripe: { fill: soft(0.4) }, firstColumnStripe: { fill: soft(0.4) } };
    }
    if (row === 2) {
      const gray: Rgba = [0.85, 0.85, 0.85, 1];
      const strong = { font: white, fill: color };
      return { wholeTable: { borders: { top: line(text, "medium"), bottom: line(text, "medium") } }, headerRow: { ...strong, borders: { bottom: line(text, "medium") } }, totalRow: { borders: { top: line(text, "double") } }, firstColumn: strong, lastColumn: strong, firstRowStripe: { fill: gray }, firstColumnStripe: { fill: gray } };
    }
    return { wholeTable: { fill: soft(0.2), borders: box(line(soft(0.6))), inner: { horizontal: line(soft(0.6)), vertical: line(soft(0.6)) } }, headerRow: { font: bold }, totalRow: { font: bold, borders: { top: line(color, "medium") } }, firstColumn: { font: bold }, lastColumn: { font: bold }, firstRowStripe: { fill: soft(0.4) }, firstColumnStripe: { fill: soft(0.4) } };
  }
  if (n < 7) {
    const dark = n === 0 ? ([0.45, 0.45, 0.45, 1] as Rgba) : color;
    const deep = { font: white, fill: n === 0 ? ([0.25, 0.25, 0.25, 1] as Rgba) : shade(color, 0.6) };
    return { wholeTable: { font: { color: paper }, fill: dark }, headerRow: { font: white, fill: text, borders: { bottom: line(paper, "medium") } }, totalRow: { ...deep, borders: { top: line(paper, "medium") } }, firstColumn: deep, lastColumn: deep, firstRowStripe: { fill: n === 0 ? [0.25, 0.25, 0.25, 1] : shade(color, 0.75) }, firstColumnStripe: { fill: n === 0 ? [0.25, 0.25, 0.25, 1] : shade(color, 0.75) } };
  }
  const pair = n === 7 ? [text, text] : [accent((n - 8) * 2 + 1), accent((n - 8) * 2 + 2)];
  const pale = (amount: number): Rgba => (n === 7 ? [1 - 0.75 * amount, 1 - 0.75 * amount, 1 - 0.75 * amount, 1] : lighten(pair[0], 1 - amount));
  return { wholeTable: { fill: pale(0.2) }, headerRow: { font: white, fill: pair[1] }, totalRow: { font: bold, borders: { top: line(text, "double") } }, firstColumn: { font: bold }, lastColumn: { font: bold }, firstRowStripe: { fill: pale(0.4) }, firstColumnStripe: { fill: pale(0.4) } };
}

/** Excel's "lighter 80%". */
const lighten = (c: Rgba, by: number): Rgba => {
  const [h, s, l] = rgbToHsl(c[0], c[1], c[2]);
  return [...hslToRgb(h, s, l * (1 - by) + by), c[3]];
};
const shade = (c: Rgba, k: number): Rgba => [c[0] * k, c[1] * k, c[2] * k, c[3]];

export interface SheetTable {
  range: CellRange;
  look: TableLook;
  headerRows: number;
  totalRows: number;
  firstColumn: boolean;
  lastColumn: boolean;
  rowStripes: boolean;
  columnStripes: boolean;
}

export function readTable(node: Element, looks: (name: string) => TableLook | null): SheetTable | null {
  const range = parseRange(attr(node, "ref") ?? "");
  const info = kid(node, "tableStyleInfo");
  const look = looks(attr(info, "name") ?? "");
  if (!range || !look) return null;
  const on = (name: string) => /^(1|true)$/.test(attr(info, name) ?? "");
  return { range, look, headerRows: Number(attr(node, "headerRowCount") ?? 1), totalRows: Number(attr(node, "totalsRowCount") ?? 0), firstColumn: on("showFirstColumn"), lastColumn: on("showLastColumn"), rowStripes: on("showRowStripes"), columnStripes: on("showColumnStripes") };
}

/** Puts the table's look under the cell's own: whatever the cell sets itself stays. */
export function tableStyle(table: SheetTable, r: number, c: number, own: CellStyle, base: CellFont): CellStyle {
  const { range, look } = table;
  const top = r - range.r1;
  const bottom = range.r2 - r;
  const header = top < table.headerRows;
  const total = bottom < table.totalRows;
  const first = c === range.c1;
  const last = c === range.c2;
  const parts: { change: StyleChange | undefined; from: number; to: number; left: boolean; right: boolean }[] = [{ change: look.wholeTable, from: top, to: bottom, left: first, right: last }];
  if (!header && !total) {
    if (table.columnStripes) parts.push({ change: (c - range.c1) % 2 === 0 ? look.firstColumnStripe : look.secondColumnStripe, from: top - table.headerRows, to: bottom - table.totalRows, left: true, right: true });
    if (table.rowStripes) parts.push({ change: (top - table.headerRows) % 2 === 0 ? look.firstRowStripe : look.secondRowStripe, from: 0, to: 0, left: first, right: last });
  }
  if (table.lastColumn && last) parts.push({ change: look.lastColumn, from: top, to: bottom, left: true, right: true });
  if (table.firstColumn && first) parts.push({ change: look.firstColumn, from: top, to: bottom, left: true, right: true });
  if (header) parts.push({ change: look.headerRow, from: top, to: table.headerRows - 1 - top, left: first, right: last });
  if (total) parts.push({ change: look.totalRow, from: table.totalRows - 1 - bottom, to: bottom, left: first, right: last });

  const font: Partial<CellFont> = {};
  let fill: Rgba | null = null;
  const borders: CellStyle["borders"] = {};
  for (const { change, from, to, left, right } of parts) {
    if (!change) continue;
    Object.assign(font, change.font);
    if (change.fill) fill = change.fill;
    const set = (side: Side, outer: boolean, between: CellBorder | undefined) => {
      const line = outer ? change.borders?.[side] : between;
      if (line) borders[side] = line;
    };
    set("top", from === 0, change.inner?.horizontal);
    set("bottom", to === 0, change.inner?.horizontal);
    set("left", left, change.inner?.vertical);
    set("right", right, change.inner?.vertical);
  }
  const plainColor = own.font.color === null || String(own.font.color) === String(base.color);
  return {
    ...own,
    font: { ...own.font, bold: own.font.bold || Boolean(font.bold), italic: own.font.italic || Boolean(font.italic), color: plainColor && font.color ? font.color : own.font.color },
    fill: own.fill ?? fill,
    borders: { ...borders, ...own.borders },
  };
}

