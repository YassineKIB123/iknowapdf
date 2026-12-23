import type { Rgba } from "./display-list";
import type { OfficePackage, Theme } from "./ooxml";

/** A workbook as the PDF renderer sees it, whatever file it came from (.xlsx, .xls, .csv). Sizes in points. */

export interface CellFont {
  name: string;
  size: number;
  bold: boolean;
  italic: boolean;
  underline: string | null;
  strike: boolean;
  color: Rgba | null;
  /** "superscript" or "subscript". */
  script: string | null;
}

export interface CellBorder {
  /** Excel's name: thin, medium, thick, double, dashed... */
  style: string;
  color: Rgba;
}
export type Side = "left" | "right" | "top" | "bottom";

export interface CellStyle {
  font: CellFont;
  fill: Rgba | null;
  borders: Partial<Record<Side | "up" | "down", CellBorder>>;
  /** general, left, center, right, fill, justify, centerContinuous, distributed. */
  horizontal: string;
  vertical: string;
  wrap: boolean;
  shrink: boolean;
  indent: number;
  /** Degrees counter-clockwise, or 255 for letters stacked on top of each other. */
  rotation: number;
  /** 0 = by content, 1 = left to right, 2 = right to left. */
  reading: number;
  format: string;
}

export type CellValue = string | number | boolean | null;

export interface TextPart {
  text: string;
  font: CellFont | null;
}

export interface Cell {
  value: CellValue;
  error?: boolean;
  /** Text with several fonts. */
  parts?: TextPart[];
  /** Ready-made text, when the file has no usable number format. */
  shown?: string;
  /** Formula saved without its result. */
  formula?: { text: string; down: number; right: number };
  style: CellStyle;
  link?: string;
}

/** Rows and columns count from 0; both ends are included. */
export interface CellRange {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

export interface SheetPage {
  /** Paper as printed, already turned when landscape. */
  width: number;
  height: number;
  /** The file says which way the paper goes. */
  orientation: "portrait" | "landscape" | null;
  margin: { top: number; right: number; bottom: number; left: number };
  headerAt: number;
  footerAt: number;
  /** Percentage chosen in the file, or null. */
  scale: number | null;
  fit: { width: number; height: number } | null;
  overThenDown: boolean;
  firstNumber: number | null;
  centerX: boolean;
  centerY: boolean;
  gridlines: boolean;
  header: string;
  footer: string;
  firstHeader: string | null;
  firstFooter: string | null;
  evenHeader: string | null;
  evenFooter: string | null;
}

export interface Sheet {
  name: string;
  rows: Map<number, Map<number, Cell>>;
  /** Column widths by column; hidden columns have width 0. */
  widths: Map<number, number>;
  defaultWidth: number;
  /** Rows with a height of their own. `fixed`: chosen by hand, so text may be cut off. */
  heights: Map<number, { height: number; fixed: boolean }>;
  defaultHeight: number;
  /** Rows that aren't mentioned are hidden. */
  hideOtherRows: boolean;
  /** Fonts of whole columns and rows that have no cells. */
  columnStyles: Map<number, CellStyle>;
  rowStyles: Map<number, CellStyle>;
  merges: CellRange[];
  rtl: boolean;
  /** Gridlines shown on screen. */
  gridlines: boolean;
  frozenRows: number;
  frozenColumns: number;
  titleRows: [number, number] | null;
  titleColumns: [number, number] | null;
  printAreas: CellRange[];
  rowBreaks: number[];
  columnBreaks: number[];
  page: SheetPage;
  /** Columns get as wide as their text (files without column widths). */
  autoWidth: boolean;
  /** Changes a style where a conditional format or a table style applies. */
  restyle: (row: number, column: number, cell: Cell | undefined, style: CellStyle) => CellStyle;
  /** Extra things to draw in cells: data bars and icons. */
  extras: (row: number, column: number, cell: Cell | undefined) => CellExtra | null;
  /** Areas that have styles of their own even where there are no cells. */
  styledAreas: CellRange[];
  drawing?: string;
  part?: string;
  /** A sheet that is only a chart. */
  chartOnly?: boolean;
}

export interface CellExtra {
  bar?: { from: number; to: number; color: Rgba; gradient: boolean };
  icon?: { set: string; index: number };
  hideValue?: boolean;
}

export interface Workbook {
  sheets: Sheet[];
  date1904: boolean;
  /** Font of the "Normal" style: sets the unit of column widths. */
  font: CellFont;
  title?: string;
  pkg?: OfficePackage;
  theme?: Theme;
  /** Value of a cell for formulas, by sheet name. */
  valueAt: (sheet: string, row: number, column: number) => CellValue;
}

export const BLACK: Rgba = [0, 0, 0, 1];

export const DEFAULT_FONT: CellFont = { name: "Calibri", size: 11, bold: false, italic: false, underline: null, strike: false, color: null, script: null };

export const plainStyle = (font: CellFont): CellStyle => ({ font, fill: null, borders: {}, horizontal: "general", vertical: "bottom", wrap: false, shrink: false, indent: 0, rotation: 0, reading: 0, format: "General" });

/** "AB" → 27. */
export function columnIndex(letters: string): number {
  let n = 0;
  for (const c of letters.toUpperCase()) n = n * 26 + c.charCodeAt(0) - 64;
  return n - 1;
}

export function parseCell(ref: string): { r: number; c: number } | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(ref);
  return m ? { r: Number(m[2]) - 1, c: columnIndex(m[1]) } : null;
}

export const LAST_ROW = 1048575;
export const LAST_COLUMN = 16383;

/** "A1:C5", "A:C", "1:3" or "B2", with or without $ signs. */
export function parseRange(text: string): CellRange | null {
  const [a, b = a] = text.replace(/\$/g, "").split(":");
  const from = parseCell(a);
  const to = parseCell(b);
  if (from && to) return { r1: Math.min(from.r, to.r), c1: Math.min(from.c, to.c), r2: Math.max(from.r, to.r), c2: Math.max(from.c, to.c) };
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) return { r1: Number(a) - 1, r2: Number(b) - 1, c1: 0, c2: LAST_COLUMN };
  if (/^[A-Za-z]{1,3}$/.test(a) && /^[A-Za-z]{1,3}$/.test(b)) return { r1: 0, r2: LAST_ROW, c1: columnIndex(a), c2: columnIndex(b) };
  return null;
}

export const inRange = (range: CellRange, r: number, c: number) => r >= range.r1 && r <= range.r2 && c >= range.c1 && c <= range.c2;

/** Paper sizes by the number Windows and Excel use, in points, portrait. */
const PAPERS: Record<number, [number, number]> = {
  1: [612, 792], 2: [612, 792], 3: [792, 1224], 4: [1224, 792], 5: [612, 1008], 6: [396, 612], 7: [522, 756], 8: [841.89, 1190.55], 9: [595.28, 841.89], 10: [595.28, 841.89], 11: [419.53, 595.28],
  12: [728.5, 1031.8], 13: [515.9, 728.5], 14: [612, 936], 15: [609.4, 779.5], 16: [720, 1008], 17: [792, 1224], 20: [297, 684], 27: [311.8, 623.6], 28: [459.2, 649.1], 66: [1190.55, 1683.78],
};

const inches = (language: string) => /-(US|CA|MX|PH|CO|VE|CL)\b/i.test(language);

/** Page used when the file says nothing about paper. */
export function defaultPage(paper: number | null, orientation: "portrait" | "landscape" | null): SheetPage {
  const [w, h] = PAPERS[paper ?? (inches(navigator.language) ? 1 : 9)] ?? PAPERS[9];
  const turned = orientation === "landscape";
  return {
    width: turned ? h : w, height: turned ? w : h, orientation, margin: { top: 54, right: 50.4, bottom: 54, left: 50.4 }, headerAt: 21.6, footerAt: 21.6, scale: null, fit: null, overThenDown: false, firstNumber: null,
    centerX: false, centerY: false, gridlines: false, header: "", footer: "", firstHeader: null, firstFooter: null, evenHeader: null, evenFooter: null,
  };
}
