/** Writes sheets of styled cells as an .xlsx file. */
import { OfficePackage } from "./office-package";
import type { Edge } from "./ruled-tables";
import type { Run } from "./text-pieces";
import { docFont } from "./doc-fonts";
import { escapeXml, halfPoints } from "./word-text";

export interface SheetCell {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
  /** What the cell shows. Runs keep their own look when they differ. */
  runs: Run[];
  value?: number;
  format?: string;
  align?: "left" | "right" | "center";
  valign?: "top" | "center" | "bottom";
  wrap?: boolean;
  /** Levels of indent. */
  indent?: number;
  rotation?: number;
  shade?: string;
  borders?: { top?: Edge; right?: Edge; bottom?: Edge; left?: Edge };
  link?: string;
}

export interface Sheet {
  name: string;
  cells: SheetCell[];
  /** Column widths and row heights in points; rows without one fit their text. */
  widths: number[];
  heights: Map<number, number>;
  landscape: boolean;
  rtl: boolean;
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";

export const cellName = (row: number, col: number) => {
  let letters = "";
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  return `${letters}${row + 1}`;
};
const argb = (color: string) => `FF${color.slice(1).toUpperCase()}`;

/** Numbered list of distinct XML parts, the way styles.xml wants them. */
class Parts {
  readonly list: string[] = [];
  private readonly index = new Map<string, number>();
  constructor(...first: string[]) {
    first.forEach((xml) => this.id(xml));
  }
  id(xml: string): number {
    let id = this.index.get(xml);
    if (id === undefined) {
      id = this.list.push(xml) - 1;
      this.index.set(xml, id);
    }
    return id;
  }
}

function fontXml({ style }: Run, name: "name" | "rFont", script = true): string {
  const font = docFont(style.font);
  return [
    style.font.bold ? "<b/>" : "", style.font.italic ? "<i/>" : "", style.strike ? "<strike/>" : "",
    `<sz val="${halfPoints(style.size) / 2}"/><color rgb="${argb(style.color)}"/>`,
    `<${name} val="${escapeXml(font.name)}"/><family val="${font.kind === "roman" ? 1 : font.kind === "modern" ? 3 : 2}"/>`,
    style.underline ? "<u/>" : "", script && style.script ? `<vertAlign val="${style.script === "super" ? "superscript" : "subscript"}"/>` : "",
  ].join("");
}

const edgeStyle = (edge: Edge) => (edge.dashed ? (edge.width > 1.2 ? "mediumDashed" : "dashed") : edge.width > 2.2 ? "thick" : edge.width > 1.2 ? "medium" : "thin");

export async function writeWorkbook(sheets: Sheet[]): Promise<Blob> {
  const fonts = new Parts('<sz val="11"/><color rgb="FF000000"/><name val="Calibri"/><family val="2"/>');
  const fills = new Parts('<patternFill patternType="none"/>', '<patternFill patternType="gray125"/>');
  const borders = new Parts("<left/><right/><top/><bottom/><diagonal/>");
  const formats = new Parts();
  const looks = new Parts('<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>');
  const strings = new Parts();
  let stringCount = 0;

  const styleOf = (cell: SheetCell, borderCell: { row: number; col: number }): number => {
    const lead = cell.runs.find((r) => r.text.trim());
    const font = lead ? fonts.id(fontXml(lead, "name", cell.runs.length === 1)) : 0;
    const fill = cell.shade ? fills.id(`<patternFill patternType="solid"><fgColor rgb="${argb(cell.shade)}"/><bgColor indexed="64"/></patternFill>`) : 0;
    const side = (name: "left" | "right" | "top" | "bottom") => {
      const edge = cell.borders?.[name];
      const outer = name === "left" ? borderCell.col === cell.col : name === "right" ? borderCell.col === cell.col + cell.colSpan - 1 : name === "top" ? borderCell.row === cell.row : borderCell.row === cell.row + cell.rowSpan - 1;
      return edge && outer ? `<${name} style="${edgeStyle(edge)}"><color rgb="${argb(edge.color)}"/></${name}>` : `<${name}/>`;
    };
    const border = borders.id(`${side("left")}${side("right")}${side("top")}${side("bottom")}<diagonal/>`);
    const format = cell.format && cell.format !== "0" && cell.value !== undefined ? 164 + formats.id(cell.format) : cell.format === "0" ? 1 : cell.value === undefined && /^\s*[-+(=]?\d.{0,40}$/.test(cell.runs.map((r) => r.text).join("")) ? 49 : 0;
    const alignment = [
      cell.align ? ` horizontal="${cell.align}"` : "", ` vertical="${cell.valign ?? "bottom"}"`, cell.wrap ? ' wrapText="1"' : "", cell.indent ? ` indent="${cell.indent}"` : "", cell.rotation ? ` textRotation="${cell.rotation}"` : "",
    ].join("");
    return looks.id(`<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${format ? ' applyNumberFormat="1"' : ""} applyFont="1"${fill ? ' applyFill="1"' : ""}${border ? ' applyBorder="1"' : ""} applyAlignment="1"><alignment${alignment}/></xf>`);
  };

  const contentOf = (cell: SheetCell): string => {
    const runs = cell.runs.filter((r) => r.text);
    const text = (r: Run) => `<t xml:space="preserve">${escapeXml(r.text)}</t>`;
    stringCount++;
    return String(strings.id(runs.length === 1 ? text(runs[0]) : runs.map((r) => `<r><rPr>${fontXml(r, "rFont")}</rPr>${text(r)}</r>`).join("")));
  };

  const zip = new OfficePackage();
  const relationships = (list: string[]) => `${XML}<Relationships xmlns="${PACKAGE}/relationships">${list.join("")}</Relationships>`;
  sheets.forEach((sheet, n) => {
    const rows = new Map<number, Map<number, string>>();
    const put = (row: number, col: number, xml: string) => {
      const cells = rows.get(row) ?? new Map<number, string>();
      cells.set(col, xml);
      rows.set(row, cells);
    };
    const merges: string[] = [];
    const links: string[] = [];
    const targets: string[] = [];
    let last = { row: 0, col: Math.max(0, sheet.widths.length - 1) };
    for (const cell of sheet.cells) {
      last = { row: Math.max(last.row, cell.row + cell.rowSpan - 1), col: Math.max(last.col, cell.col + cell.colSpan - 1) };
      for (let r = cell.row; r < cell.row + cell.rowSpan; r++) {
        for (let c = cell.col; c < cell.col + cell.colSpan; c++) {
          const style = ` s="${styleOf(cell, { row: r, col: c })}"`;
          const at = `r="${cellName(r, c)}"${style}`;
          if (r !== cell.row || c !== cell.col || (cell.value === undefined && !cell.runs.some((run) => run.text))) put(r, c, `<c ${at}/>`);
          else if (cell.value !== undefined) put(r, c, `<c ${at}><v>${cell.value}</v></c>`);
          else put(r, c, `<c ${at} t="s"><v>${contentOf(cell)}</v></c>`);
        }
      }
      const name = cellName(cell.row, cell.col);
      if (cell.rowSpan > 1 || cell.colSpan > 1) merges.push(`<mergeCell ref="${name}:${cellName(cell.row + cell.rowSpan - 1, cell.col + cell.colSpan - 1)}"/>`);
      if (cell.link) {
        targets.push(`<Relationship Id="rId${targets.length + 1}" Type="${REL}/hyperlink" Target="${escapeXml(cell.link)}" TargetMode="External"/>`);
        links.push(`<hyperlink ref="${name}" r:id="rId${targets.length}"/>`);
      }
    }
    const heights = sheet.heights;
    const numbers = [...new Set([...rows.keys(), ...heights.keys()])].sort((a, b) => a - b);
    const data = numbers.map((r) => {
      const height = heights.get(r);
      const cells = [...(rows.get(r) ?? [])].sort((a, b) => a[0] - b[0]).map(([, xml]) => xml).join("");
      return `<row r="${r + 1}"${height ? ` ht="${Math.min(409, Math.round(height * 4) / 4)}" customHeight="1"` : ""}>${cells}</row>`;
    });
    // Widths are in digits of the default font, 7 pixels each.
    const cols = sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.min(255, Math.max(1, (w * 96) / 72 / 7)).toFixed(2)}" customWidth="1"/>`).join("");
    const area = `A1:${cellName(last.row, last.col)}`;
    zip.file(`xl/worksheets/sheet${n + 1}.xml`, [
      `${XML}<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="${area}"/>`,
      `<sheetViews><sheetView${sheet.rtl ? ' rightToLeft="1"' : ""}${n ? "" : ' tabSelected="1"'} workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>`,
      cols ? `<cols>${cols}</cols>` : "", `<sheetData>${data.join("")}</sheetData>`,
      merges.length ? `<mergeCells count="${merges.length}">${merges.join("")}</mergeCells>` : "",
      links.length ? `<hyperlinks>${links.join("")}</hyperlinks>` : "",
      `<pageMargins left="0.5" right="0.5" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup orientation="${sheet.landscape ? "landscape" : "portrait"}" fitToHeight="0"/>`,
      // Codes and numbers that stay text on purpose don't need a warning.
      `<ignoredErrors><ignoredError sqref="${area}" numberStoredAsText="1"/></ignoredErrors></worksheet>`,
    ].join(""));
    if (targets.length) zip.file(`xl/worksheets/_rels/sheet${n + 1}.xml.rels`, relationships(targets));
  });

  const list = (tag: string, item: string, parts: Parts) => (parts.list.length ? `<${tag} count="${parts.list.length}">${parts.list.map((xml) => (item ? `<${item}>${xml}</${item}>` : xml)).join("")}</${tag}>` : "");
  zip.file("xl/styles.xml", [
    `${XML}<styleSheet xmlns="${MAIN}">`,
    formats.list.length ? `<numFmts count="${formats.list.length}">${formats.list.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${escapeXml(f)}"/>`).join("")}</numFmts>` : "",
    list("fonts", "font", fonts), list("fills", "fill", fills), list("borders", "border", borders),
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>', list("cellXfs", "", looks),
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
  ].join(""));
  zip.file("xl/sharedStrings.xml", `${XML}<sst xmlns="${MAIN}" count="${stringCount}" uniqueCount="${strings.list.length}">${strings.list.map((xml) => `<si>${xml}</si>`).join("")}</sst>`);
  zip.file("xl/workbook.xml", `${XML}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", relationships([
    ...sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`),
    `<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/>`, `<Relationship Id="rId${sheets.length + 2}" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/>`,
  ]));
  zip.file("_rels/.rels", relationships([`<Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/>`]));
  const type = (part: string, kind: string) => `<Override PartName="/xl/${part}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${kind}+xml"/>`;
  zip.file("[Content_Types].xml", `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${type("workbook", "sheet.main")}${type("styles", "styles")}${type("sharedStrings", "sharedStrings")}${sheets.map((_, i) => type(`worksheets/sheet${i + 1}`, "worksheet")).join("")}</Types>`);
  return zip.save("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
}
