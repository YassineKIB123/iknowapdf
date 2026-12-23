import { DEFAULT_FONT, defaultPage, plainStyle } from "./sheet-model";
import type { Cell, CellStyle, Sheet, Workbook } from "./sheet-model";
import { loadFormats } from "./sheet-format";
import { readTextFile } from "./text-html";

/** Reads .csv and .tsv files, whatever sign separates the columns. */

/** Splits a text into rows and fields; quotes can hold separators and line breaks. */
export function parseDelimited(text: string, separator: string, limit = Infinity): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') field += text[++i];
      else quoted = false;
    } else if (c === '"' && field.trim() === "") [quoted, field] = [true, ""];
    else if (c === separator) {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field);
      rows.push(row);
      [row, field] = [[], ""];
      if (rows.length >= limit) return rows;
    } else field += c;
  }
  if (field !== "" || row.length) rows.push([...row, field]);
  return rows;
}

/** The separator that splits the first lines into the same number of columns. */
export function findSeparator(text: string): string {
  let best = ",";
  let score = 0;
  for (const sign of ["\t", ";", ",", "|"]) {
    const counts = parseDelimited(text.slice(0, 60000), sign, 60).filter((r) => r.length > 1 || r[0].trim()).map((r) => r.length);
    if (counts.length > 1) counts.pop(); // the last one may be cut in half
    const usual = [...counts].sort((a, b) => a - b)[counts.length >> 1] ?? 1;
    if (usual < 2) continue;
    const steady = counts.filter((n) => n === usual).length / counts.length;
    const value = steady * 10 + Math.min(usual, 20) / 10;
    if (value > score) [best, score] = [sign, value];
  }
  return best;
}

const NUMBER = /^[-+(]?\s*[$\u20ac\u00a3]?\s*\d{1,3}(?:([ .,'\u00a0\u202f])\d{3})*(?:[.,]\d+)?\s*(?:%|[$\u20ac\u00a3]|[A-Z]{3}|MAD|DH)?\)?$|^[-+]?\d+(?:[.,]\d+)?(?:[eE][-+]?\d+)?\s*%?$/;
/** Shown like in the file; only used to line numbers up on the right. */
const isNumber = (text: string) => NUMBER.test(text) && !/^[-+]?0\d/.test(text) && text.replace(/\D/g, "").length < 16;

export async function readCsv(file: File): Promise<Workbook> {
  await loadFormats();
  let text = (await readTextFile(file)).replace(/^\ufeff/, "").replace(/\r\n?/g, "\n").replace(/\0/g, "");
  // Excel's own way to say which sign it is.
  const told = /^"?sep=(.)"?\n/i.exec(text);
  if (told) text = text.slice(told[0].length);
  const separator = told?.[1] ?? (/\.tsv$/i.test(file.name) ? "\t" : findSeparator(text));
  const table = parseDelimited(text, separator).map((r) => r.map((f) => f.trim()));
  while (table.length && table[table.length - 1].every((f) => f === "")) table.pop();
  if (table.length === 0) throw new Error("This CSV file is empty.");
  const columns = table.reduce((most, r) => Math.max(most, r.length), 0);
  if (table.length * columns > 400000) throw new Error("This CSV file is too big to convert in the browser (more than 400,000 cells). Split it into smaller files, then try again.");

  const font = { ...DEFAULT_FONT, name: "Arial", size: 9 };
  const plain = plainStyle(font);
  const heading: CellStyle = { ...plain, font: { ...font, bold: true }, fill: [0.93, 0.94, 0.95, 1], vertical: "center", wrap: true };
  const body: CellStyle = { ...plain, vertical: "top" };
  const first = table[0];
  const hasHeading = table.length > 1 && first.filter((f) => f !== "").length > columns / 2 && !first.some((f) => isNumber(f));
  const rows = new Map<number, Map<number, Cell>>();
  table.forEach((fields, r) => {
    const cells = new Map<number, Cell>();
    fields.forEach((field, c) => {
      if (field === "") return;
      const head = r === 0 && hasHeading;
      if (!head && isNumber(field)) cells.set(c, { value: 0, shown: field, style: body });
      else cells.set(c, { value: field, style: head ? heading : body });
    });
    if (r === 0 && hasHeading) for (let c = 0; c < columns; c++) if (!cells.has(c)) cells.set(c, { value: null, style: heading });
    rows.set(r, cells);
  });
  const sheet: Sheet = {
    name: file.name.replace(/\.[^.]+$/, ""), rows, widths: new Map(), defaultWidth: 40, heights: new Map(), defaultHeight: 14.25, hideOtherRows: false, columnStyles: new Map(), rowStyles: new Map(), merges: [], rtl: /[\u0590-\u08ff]/.test(first.find((f) => f !== "") ?? ""), gridlines: true,
    frozenRows: hasHeading ? 1 : 0, frozenColumns: 0, titleRows: null, titleColumns: null, printAreas: [], rowBreaks: [], columnBreaks: [], page: { ...defaultPage(null, null), gridlines: true, margin: { top: 43, right: 40, bottom: 43, left: 40 } }, autoWidth: true,
    restyle: (_r, _c, _cell, style) => style, extras: () => null, styledAreas: [],
  };
  return { sheets: [sheet], date1904: false, font, valueAt: () => null };
}
