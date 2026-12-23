import type { Rgba } from "./display-list";
import { hexToRgba } from "./ooxml";
import { builtInFormat, loadFormats } from "./sheet-format";
import { DEFAULT_FONT, defaultPage, LAST_COLUMN, parseCell, parseRange, plainStyle } from "./sheet-model";
import type { Cell, CellBorder, CellFont, CellRange, CellStyle, Sheet, Workbook } from "./sheet-model";
import { digitWidth, INDEXED, mix, PATTERNS } from "./xlsx-read";

/**
 * Reads the old .xls format, and web pages or XML saved with that name. SheetJS reads the values;
 * fonts, colours, borders and page settings come straight from the file's records.
 */

interface OldLook {
  styles: CellStyle[];
  font: CellFont;
  /** By sheet, in file order. */
  sheets: { cells: Map<string, number>; patch: (sheet: Sheet) => void }[];
  skipped: number;
}

const LINE_STYLES = ["", "thin", "medium", "dashed", "dotted", "thick", "double", "hair", "mediumDashed", "dashDot", "mediumDashDot", "dashDotDot", "mediumDashDotDot", "slantDashDot"];
const FILL_PATTERNS = ["none", "solid", "mediumGray", "darkGray", "lightGray", "darkHorizontal", "darkVertical", "darkDown", "darkUp", "darkGrid", "darkTrellis", "lightHorizontal", "lightVertical", "lightDown", "lightUp", "lightGrid", "lightTrellis", "gray125", "gray0625"];
const HORIZONTAL = ["general", "left", "center", "right", "fill", "justify", "centerContinuous", "distributed"];
const VERTICAL = ["top", "center", "bottom", "justify", "distributed"];

function readRecords(stream: Uint8Array): OldLook | null {
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  if (u16(0) !== 0x809 || u16(4) !== 0x600) return null; // Excel 95 and older: values only
  const string = (at: number, length: number, wide: boolean) => {
    let out = "";
    for (let i = 0; i < length; i++) out += String.fromCharCode(wide ? u16(at + i * 2) : stream[at + i]);
    return out;
  };
  const palette = [...INDEXED];
  const color = (index: number): Rgba | null => (index === 64 || index === 0x7fff || index > 65 ? null : index === 65 ? [1, 1, 1, 1] : hexToRgba(palette[index] ?? "000000"));
  const fonts: { read: () => CellFont }[] = [];
  const formats = new Map<number, string>();
  const xfs: number[] = [];
  const starts: number[] = [];

  let at = 0;
  for (; at + 4 <= stream.length; ) {
    const [type, size] = [u16(at), u16(at + 2)];
    const p = at + 4;
    at = p + size;
    if (type === 0x0a) break;
    else if (type === 0x31) {
      const [height, flags, icv, weight, script, underline, length, wide] = [u16(p), u16(p + 2), u16(p + 4), u16(p + 6), u16(p + 8), stream[p + 10], stream[p + 14], (stream[p + 15] & 1) === 1];
      const name = string(p + 16, length, wide);
      fonts.push({ read: () => ({ name, size: height / 20, bold: weight >= 600, italic: (flags & 2) !== 0, strike: (flags & 8) !== 0, underline: underline === 0 ? null : (underline & 3) === 2 ? "double" : "single", color: color(icv), script: script === 1 ? "superscript" : script === 2 ? "subscript" : null }) });
    } else if (type === 0x41e) formats.set(u16(p), string(p + 5, u16(p + 2), (stream[p + 4] & 1) === 1));
    else if (type === 0x92) for (let i = 0; i < u16(p); i++) palette[8 + i] = [0, 1, 2].map((k) => stream[p + 2 + i * 4 + k].toString(16).padStart(2, "0")).join("").toUpperCase();
    else if (type === 0xe0) xfs.push(p);
    else if (type === 0x85) starts.push(u32(p));
    else if (type === 0x2f) return null;
  }

  // Font number 4 doesn't exist: later ones are counted from 5.
  const list = fonts.map((f) => f.read());
  const font = (index: number) => list[index > 4 ? index - 1 : index] ?? list[0] ?? DEFAULT_FONT;
  const styles = xfs.map((p): CellStyle => {
    const align = stream[p + 6];
    const turn = stream[p + 7];
    const more = stream[p + 8];
    const [a, b, c] = [u32(p + 10), u32(p + 14), u16(p + 18)];
    const line = (style: number, icv: number): CellBorder | undefined => (style ? { style: LINE_STYLES[style] ?? "thin", color: color(icv) ?? [0, 0, 0, 1] } : undefined);
    const borders: CellStyle["borders"] = {};
    const set = (side: keyof CellStyle["borders"], value: CellBorder | undefined) => value && (borders[side] = value);
    set("left", line(a & 15, (a >>> 16) & 127));
    set("right", line((a >>> 4) & 15, (a >>> 23) & 127));
    set("top", line((a >>> 8) & 15, b & 127));
    set("bottom", line((a >>> 12) & 15, (b >>> 7) & 127));
    const diagonal = line((b >>> 21) & 15, (b >>> 14) & 127);
    if (a & 0x40000000) set("down", diagonal);
    if (a & 0x80000000) set("up", diagonal);
    const share = PATTERNS[FILL_PATTERNS[b >>> 26] ?? "none"];
    const id = u16(p + 2);
    return {
      font: font(u16(p)), fill: share === undefined ? null : mix(color(c & 127) ?? [0, 0, 0, 1], color((c >>> 7) & 127) ?? [1, 1, 1, 1], share), borders, horizontal: HORIZONTAL[align & 7], vertical: VERTICAL[(align >>> 4) & 7] ?? "bottom",
      wrap: (align & 8) !== 0, shrink: (more & 16) !== 0, indent: more & 15, rotation: turn === 255 ? 255 : turn > 90 ? 90 - turn : turn, reading: more >>> 6, format: formats.get(id) ?? builtInFormat(id),
    };
  });
  const normal = font(xfs.length ? u16(xfs[0]) : 0);
  const digit = digitWidth(normal);
  const width = (units: number) => Math.trunc((units / 256) * digit + 0.5) * 0.75;

  let skipped = 0;
  const sheets = starts.map((start) => {
    const cells = new Map<string, number>();
    const edits: ((sheet: Sheet) => void)[] = [];
    let depth = 0;
    let fits = false;
    let landscape: boolean | null = null;
    for (let q = start; q + 4 <= stream.length; ) {
      const [type, size] = [u16(q), u16(q + 2)];
      const p = q + 4;
      q = p + size;
      if (type === 0x809) depth++;
      else if (type === 0x0a && --depth <= 0) break;
      if (depth > 1) continue; // charts inside the sheet
      const text = () => (size > 3 ? string(p + 3, u16(p), (stream[p + 2] & 1) === 1) : "");
      switch (type) {
        case 0x203: case 0xfd: case 0x201: case 0x27e: case 0x205: case 0x06: case 0x204: case 0xd6: cells.set(`${u16(p)}|${u16(p + 2)}`, u16(p + 4)); break;
        case 0xbd: for (let c = u16(p + 2), o = p + 4; o + 6 <= p + size - 2; c++, o += 6) cells.set(`${u16(p)}|${c}`, u16(o)); break;
        case 0xbe: for (let c = u16(p + 2), o = p + 4; o + 2 <= p + size - 2; c++, o += 2) cells.set(`${u16(p)}|${c}`, u16(o)); break;
        case 0x208: {
          const [row, height, flags] = [u16(p), u16(p + 6), u16(p + 12)];
          const xf = u16(p + 14) & 0xfff;
          edits.push((s) => {
            if (flags & 0x20) s.heights.set(row, { height: 0, fixed: true });
            else if (!(height & 0x8000) && height) s.heights.set(row, { height: (height & 0x7fff) / 20, fixed: (flags & 0x40) !== 0 });
            if (flags & 0x80 && styles[xf]) s.rowStyles.set(row, styles[xf]);
          });
          break;
        }
        case 0x7d: {
          const [from, to, units, xf, flags] = [u16(p), u16(p + 2), u16(p + 4), u16(p + 6), u16(p + 8)];
          edits.push((s) => {
            s.autoWidth = false;
            for (let c = from; c <= Math.min(to, 255); c++) {
              s.widths.set(c, flags & 1 ? 0 : width(units));
              if (styles[xf]) s.columnStyles.set(c, styles[xf]);
            }
          });
          break;
        }
        case 0x55: { const chars = u16(p); edits.push((s) => (s.defaultWidth = Math.ceil((chars * digit + 5) / 8) * 6)); break; }
        case 0x99: { const units = u16(p); edits.push((s) => { s.defaultWidth = width(units); s.autoWidth = false; }); break; }
        case 0x225: { const [flags, height] = [u16(p), u16(p + 2)]; edits.push((s) => { s.defaultHeight = height / 20 || s.defaultHeight; s.hideOtherRows = (flags & 2) !== 0; }); break; }
        case 0x23e: { const flags = u16(p); edits.push((s) => { s.gridlines = (flags & 2) !== 0; s.rtl = (flags & 0x40) !== 0; if (!(flags & 8)) [s.frozenRows, s.frozenColumns] = [0, 0]; }); break; }
        case 0x41: { const [x, y] = [u16(p), u16(p + 2)]; edits.push((s) => { [s.frozenRows, s.frozenColumns] = s.frozenRows === 0 && s.frozenColumns === 0 ? [y, x] : [s.frozenRows, s.frozenColumns]; }); break; }
        case 0x14: { const value = text(); edits.push((s) => (s.page.header = value)); break; }
        case 0x15: { const value = text(); edits.push((s) => (s.page.footer = value)); break; }
        case 0x26: case 0x27: case 0x28: case 0x29: { const [side, value] = [(["left", "right", "top", "bottom"] as const)[type - 0x26], view.getFloat64(p, true) * 72]; edits.push((s) => (s.page.margin[side] = value)); break; }
        case 0x81: fits = (u16(p) & 0x100) !== 0; break;
        case 0x83: { const on = u16(p) === 1; edits.push((s) => (s.page.centerX = on)); break; }
        case 0x84: { const on = u16(p) === 1; edits.push((s) => (s.page.centerY = on)); break; }
        case 0x2b: { const on = u16(p) === 1; edits.push((s) => (s.page.gridlines = on)); break; }
        case 0x1b: { const rows = Array.from({ length: u16(p) }, (_, i) => u16(p + 2 + i * 6)); edits.push((s) => (s.rowBreaks = rows)); break; }
        case 0x1a: { const columns = Array.from({ length: u16(p) }, (_, i) => u16(p + 2 + i * 6)); edits.push((s) => (s.columnBreaks = columns)); break; }
        case 0xa1: {
          const [paper, scale, first, w, h, flags] = [u16(p), u16(p + 2), u16(p + 4), u16(p + 6), u16(p + 8), u16(p + 10)];
          const [head, foot] = [view.getFloat64(p + 16, true) * 72, view.getFloat64(p + 24, true) * 72];
          const known = !(flags & 4);
          landscape = known && !(flags & 0x40) ? !(flags & 2) : null;
          const fitting = () => fits;
          edits.push((s) => {
            const { width: pw, height: ph } = defaultPage(known ? paper : null, landscape === null ? null : landscape ? "landscape" : "portrait");
            Object.assign(s.page, { width: pw, height: ph, orientation: landscape === null ? null : landscape ? "landscape" : "portrait", headerAt: head, footerAt: foot, overThenDown: (flags & 1) !== 0, firstNumber: flags & 0x80 ? first : null });
            if (fitting()) s.page.fit = { width: w, height: h };
            else if (known && scale && scale !== 100) s.page.scale = Math.min(4, Math.max(0.1, scale / 100));
          });
          break;
        }
        case 0x5d: if (u16(p) === 0x15 && (u16(p + 4) === 8 || u16(p + 4) === 5)) skipped++; break;
      }
    }
    return { cells, patch: (sheet: Sheet) => edits.forEach((edit) => edit(sheet)) };
  });
  return { styles, font: normal, sheets, skipped };
}

export async function readXls(file: File): Promise<{ book: Workbook; skipped: number }> {
  await loadFormats();
  const XLSX = await import("xlsx");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let source: ReturnType<typeof XLSX.read>;
  try {
    source = XLSX.read(bytes, { type: "array", cellStyles: true, cellNF: true, sheetStubs: true, dense: false });
  } catch (error) {
    if (/password|encrypt/i.test(String(error))) throw new Error("This Excel file is protected with a password. Open it, remove the password, save it, then convert it here.");
    throw new Error(`"${file.name}" is damaged or isn't a real .xls file, so it can't be opened.`);
  }
  let look: OldLook | null = null;
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) {
    try {
      const container = XLSX.CFB.read(bytes, { type: "array" });
      const stream = XLSX.CFB.find(container, "/Workbook")?.content;
      if (stream) look = readRecords(Uint8Array.from(stream as unknown as ArrayLike<number>));
    } catch {
      /* unusual file: values without colours are still useful */
    }
  }
  const date1904 = Boolean(source.Workbook?.WBProps?.date1904);
  const font = look?.font ?? { ...DEFAULT_FONT, name: "Arial", size: 10 };
  const plain = plainStyle(font);
  const sheets: Sheet[] = [];
  let total = 0;
  source.SheetNames.forEach((name, index) => {
    if (source.Workbook?.Sheets?.[index]?.Hidden) return;
    const from = source.Sheets[name];
    const own = look?.sheets[index];
    const rows = new Map<number, Map<number, Cell>>();
    const row = (r: number) => {
      let cells = rows.get(r);
      if (!cells) rows.set(r, (cells = new Map()));
      return cells;
    };
    for (const [ref, item] of Object.entries(from)) {
      const place = ref[0] === "!" ? null : parseCell(ref);
      if (!place) continue;
      const cell = item as { t?: string; v?: unknown; w?: string; z?: string; l?: { Target?: string } };
      const xf = own?.cells.get(`${place.r}|${place.c}`);
      const style = (xf !== undefined && look?.styles[xf]) || (cell.z && cell.z !== "General" ? { ...plain, format: String(cell.z) } : plain);
      const out: Cell = { value: null, style };
      if (cell.t === "n" && typeof cell.v === "number") out.value = cell.v;
      else if (cell.t === "d" && cell.v instanceof Date) [out.value, out.shown] = [0, cell.w ?? cell.v.toLocaleDateString()];
      else if (cell.t === "b") out.value = Boolean(cell.v);
      else if (cell.t === "e") [out.value, out.error] = [cell.w ?? "#ERROR!", true];
      else if (cell.t === "s" && cell.v !== undefined && cell.v !== "") out.value = String(cell.v).replace(/\r\n?/g, "\n");
      const link = cell.l?.Target;
      if (link && /^(https?|mailto|ftp|tel):/i.test(link)) out.link = link;
      row(place.r).set(place.c, out);
    }
    // Cells with colours or lines but no value.
    for (const [key, xf] of own?.cells ?? []) {
      const [r, c] = key.split("|").map(Number);
      if (!rows.get(r)?.has(c) && look?.styles[xf]) row(r).set(c, { value: null, style: look.styles[xf] });
    }
    for (const cells of rows.values()) total += cells.size;
    if (total > 400000) throw new Error("This workbook is too big to convert in the browser (more than 400,000 cells). Split it into smaller files, then try again.");
    const sheet: Sheet = {
      name, rows, widths: new Map(), defaultWidth: Math.ceil((8 * digitWidth(font) + 5) / 8) * 6, heights: new Map(), defaultHeight: Math.round((font.size * 1.15 + 1.3) / 0.75) * 0.75, hideOtherRows: false, columnStyles: new Map(), rowStyles: new Map(),
      merges: (from["!merges"] ?? []).map((m): CellRange => ({ r1: m.s.r, c1: m.s.c, r2: m.e.r, c2: m.e.c })), rtl: false, gridlines: true, frozenRows: 0, frozenColumns: 0, titleRows: null, titleColumns: null, printAreas: [], rowBreaks: [], columnBreaks: [],
      page: defaultPage(null, null), autoWidth: true, restyle: (_r, _c, _cell, style) => style, extras: () => null, styledAreas: [],
    };
    if (own) own.patch(sheet);
    else {
      from["!cols"]?.forEach((col, c) => {
        if (!col) return;
        const points = col.hidden ? 0 : col.wpx ? col.wpx * 0.75 : col.wch ? (col.wch * digitWidth(font) + 5) * 0.75 : undefined;
        if (points !== undefined) {
          sheet.widths.set(c, points);
          sheet.autoWidth = false;
        }
      });
      from["!rows"]?.forEach((r, i) => r && (r.hidden || r.hpt) && sheet.heights.set(i, { height: r.hidden ? 0 : r.hpt!, fixed: false }));
    }
    for (const n of source.Workbook?.Names ?? []) {
      if (n.Sheet !== index || !n.Ref) continue;
      const ranges = (n.Ref.match(/(?:'(?:[^']|'')*'|[^,'])+/g) ?? []).map((p) => parseRange(p.slice(p.lastIndexOf("!") + 1))).filter((r): r is CellRange => r !== null);
      if (/Print_Area$/i.test(n.Name)) sheet.printAreas = ranges;
      if (/Print_Titles$/i.test(n.Name))
        for (const r of ranges) {
          if (r.c2 >= 255 || r.c2 === LAST_COLUMN) sheet.titleRows = [r.r1, r.r2];
          else sheet.titleColumns = [r.c1, r.c2];
        }
    }
    sheets.push(sheet);
  });
  const value = (name: string, r: number, c: number) => sheets.find((s) => s.name === name)?.rows.get(r)?.get(c)?.value ?? null;
  return { book: { sheets, date1904, font, valueAt: value, title: source.Props?.Title || undefined }, skipped: look?.skipped ?? 0 };
}
