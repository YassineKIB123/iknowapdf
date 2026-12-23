import type { Rgba } from "./display-list";
import { hexToRgba } from "./ooxml";
import type { Cell, CellValue } from "./sheet-model";

/** Number, date and text formats: what Excel shows for a stored value. */

export interface Shown {
  text: string;
  /** Text at the left edge of the cell, before a "fill the gap" sign ("$     1,234.00"). */
  left?: string;
  color?: Rgba;
}

interface Ssf {
  format: (format: string | number, value: unknown, options?: { date1904?: boolean }) => string;
  is_date: (format: string) => boolean;
}
let ssf: Ssf;
export async function loadFormats(): Promise<void> {
  ssf ??= (await import("xlsx")).SSF as unknown as Ssf;
}

/** Formats every spreadsheet program knows by number. */
const BUILT_IN: Record<number, string> = {
  0: "General", 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 5: '"$"#,##0_);("$"#,##0)', 6: '"$"#,##0_);[Red]("$"#,##0)', 7: '"$"#,##0.00_);("$"#,##0.00)', 8: '"$"#,##0.00_);[Red]("$"#,##0.00)', 9: "0%", 10: "0.00%",
  11: "0.00E+00", 12: "# ?/?", 13: "# ??/??", 14: "SHORTDATE", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm AM/PM", 19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss", 22: "SHORTDATE h:mm", 37: "#,##0_);(#,##0)",
  38: "#,##0_);[Red](#,##0)", 39: "#,##0.00_);(#,##0.00)", 40: "#,##0.00_);[Red](#,##0.00)", 41: '_(* #,##0_);_(* (#,##0);_(* "-"_);_(@_)', 42: '_("$"* #,##0_);_("$"* (#,##0);_("$"* "-"_);_(@_)', 43: '_(* #,##0.00_);_(* (#,##0.00);_(* "-"??_);_(@_)',
  44: '_("$"* #,##0.00_);_("$"* (#,##0.00);_("$"* "-"??_);_(@_)', 45: "mm:ss", 46: "[h]:mm:ss", 47: "mm:ss.0", 48: "##0.0E+0", 49: "@",
};
export const builtInFormat = (id: number) => BUILT_IN[id] ?? (id >= 27 && id <= 36 ? "SHORTDATE" : "General");

const LANGUAGES: Record<number, string> = { 0x01: "ar", 0x04: "zh", 0x05: "cs", 0x06: "da", 0x07: "de", 0x08: "el", 0x0a: "es", 0x0b: "fi", 0x0c: "fr", 0x0d: "he", 0x0e: "hu", 0x10: "it", 0x11: "ja", 0x12: "ko", 0x13: "nl", 0x14: "nb", 0x15: "pl", 0x16: "pt", 0x18: "ro", 0x19: "ru", 0x1d: "sv", 0x1f: "tr", 0x22: "uk" };
const COLORS: Record<string, string> = { black: "000000", blue: "0000FF", cyan: "00FFFF", green: "00FF00", magenta: "FF00FF", red: "FF0000", white: "FFFFFF", yellow: "FFFF00" };
const PALETTE = "000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 800000 008000 000080 808000 800080 008080 C0C0C0 808080 9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF 000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333".split(" ");

/** Excel shows dates and decimal signs the way the computer is set up, so the reader's own settings are used. */
const regional = (() => {
  let found: { date: string; decimal: string; group: string } | null = null;
  return () => {
    if (found) return found;
    try {
      const language = navigator.language;
      const parts = new Intl.DateTimeFormat(language, { year: "numeric", month: "numeric", day: "numeric", calendar: "gregory", numberingSystem: "latn" }).formatToParts(new Date(2026, 2, 4));
      const padded = parts.find((p) => p.type === "day")?.value.length === 2;
      const date = parts.map((p) => (p.type === "year" ? "yyyy" : p.type === "month" ? (padded ? "mm" : "m") : p.type === "day" ? (padded ? "dd" : "d") : p.value.replace(/[\u200e\u200f\u061c]/g, "").replace(/[^/.\- ]/g, ""))).join("").trim();
      const numbers = new Intl.NumberFormat(language, { numberingSystem: "latn", useGrouping: true } as Intl.NumberFormatOptions).formatToParts(1234567.8);
      const sign = (type: string) => numbers.find((p) => p.type === type)?.value.replace(/\s/g, "\u00a0");
      found = { date: /yyyy/.test(date) ? date : "m/d/yyyy", decimal: sign("decimal") ?? ".", group: sign("group") ?? "," };
    } catch {
      found = { date: "m/d/yyyy", decimal: ".", group: "," };
    }
    return found;
  };
})();

const localNumber = (text: string) => {
  const { decimal, group } = regional();
  return decimal === "." && group === "," ? text : text.replace(/([.,])(?=\d)/g, (sign, _s, at: number) => (sign === "." ? decimal : /\d/.test(text[at - 1] ?? "") ? group : sign));
};

interface Section {
  format: string;
  color?: Rgba;
  test?: (n: number) => boolean;
}
interface Prepared {
  sections: Section[];
  date: boolean;
  language: string | null;
}
const prepared = new Map<string, Prepared>();

/** Marks in the prepared format: \u0001 = fill the gap, \u0002x = a space as wide as x. */
function prepare(format: string): Prepared {
  let done = prepared.get(format);
  if (done) return done;
  let source = format.replace(/SHORTDATE/g, regional().date);
  let language: string | null = null;
  source = source.replace(/\[\$-F800\].*/i, "dddd, mmmm d, yyyy").replace(/\[\$-F400\].*/i, "h:mm:ss AM/PM");
  source = source.replace(/\[\$([^\]-]*)(?:-([0-9A-Fa-f]+))?[^\]]*\]/g, (_, currency: string, code: string | undefined) => {
    const name = code ? LANGUAGES[parseInt(code, 16) & 0x3ff] : undefined;
    if (name) language = name;
    return currency ? `"${currency}"` : "";
  });
  const sections: Section[] = [{ format: "" }];
  for (let i = 0; i < source.length; i++) {
    const section = sections[sections.length - 1];
    const c = source[i];
    if (c === '"') {
      const end = source.indexOf('"', i + 1);
      section.format += end < 0 ? "" : source.slice(i, end + 1);
      i = end < 0 ? source.length : end;
    } else if (c === "\\") section.format += source.slice(i, ++i + 1);
    else if (c === "_") section.format += `"\u0002${source[++i] === '"' ? " " : (source[i] ?? "")}"`;
    else if (c === "*") {
      section.format += '"\u0001"';
      i++;
    } else if (c === ";") sections.push({ format: "" });
    else if (c === "[") {
      const end = source.indexOf("]", i);
      const tag = source.slice(i + 1, end < 0 ? undefined : end);
      i = end < 0 ? source.length : end;
      const color = COLORS[tag.toLowerCase()] ?? PALETTE[Number(/^colou?r ?(\d+)$/i.exec(tag)?.[1] ?? 0) - 1];
      const test = /^(<=|>=|<>|<|>|=)\s*(-?[\d.]+)$/.exec(tag);
      if (color) section.color = hexToRgba(color);
      else if (test) {
        const limit = Number(test[2]);
        const sign = test[1];
        section.test = (n) => (sign === "<" ? n < limit : sign === ">" ? n > limit : sign === "<=" ? n <= limit : sign === ">=" ? n >= limit : sign === "=" ? n === limit : n !== limit);
      } else if (/^(h+|m+|s+)$/i.test(tag)) section.format += `[${tag}]`;
    } else section.format += c;
  }
  done = { sections, date: false, language };
  try {
    done.date = ssf.is_date(sections[0].format);
  } catch {
    /* unknown codes: treated as a number format */
  }
  prepared.set(format, done);
  return done;
}

/** Month and day names in the language the format asks for. */
function localNames(format: string, value: number, language: string, date1904: boolean): string {
  const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(value + (date1904 ? 1462 : 0)) * 86400000);
  const name = (options: Intl.DateTimeFormatOptions) => `"${new Intl.DateTimeFormat(language, { ...options, timeZone: "UTC", calendar: "gregory" }).format(date)}"`;
  const hasDay = /d/i.test(format.replace(/"[^"]*"/g, ""));
  const month = (width: "long" | "short") => {
    if (!hasDay) return name({ month: width });
    const part = new Intl.DateTimeFormat(language, { day: "numeric", month: width, timeZone: "UTC", calendar: "gregory" }).formatToParts(date).find((p) => p.type === "month")?.value;
    return part ? `"${part}"` : name({ month: width });
  };
  return format.replace(/"[^"]*"|\\.|m{3,4}|d{3,4}/gi, (token) => (/^m/i.test(token) ? month(token.length === 4 ? "long" : "short") : /^d/i.test(token) ? name({ weekday: token.length === 4 ? "long" : "short" }) : token));
}

function general(n: number): string {
  try {
    return localNumber(ssf.format("General", n));
  } catch {
    return String(n);
  }
}

export function showValue(value: CellValue, format: string, date1904: boolean): Shown {
  if (value === null) return { text: "" };
  if (typeof value === "boolean") return { text: value ? "TRUE" : "FALSE" };
  if (/^general$/i.test(format) || format === "" || (typeof value === "string" && format === "@")) return { text: typeof value === "number" ? general(value) : value };
  const { sections, date, language } = prepare(format);
  let section: Section | undefined;
  let shown: CellValue = value;
  let minus = "";
  if (typeof value === "string") {
    section = sections.length > 3 ? sections[3] : sections.find((s) => /@/.test(s.format.replace(/"[^"]*"/g, "")));
    if (!section) return { text: value };
  } else {
    const numeric = sections.filter((s, i) => i < 3 && !(i > 0 && /@/.test(s.format.replace(/"[^"]*"/g, ""))));
    if (numeric.some((s) => s.test)) {
      section = numeric.find((s) => (s.test ? s.test(value) : true)) ?? numeric[numeric.length - 1];
      if (value < 0 && !date) [shown, minus] = [-value, /-|\(/.test(section.format) ? "" : "-"];
    } else if (value < 0 && numeric.length > 1) {
      section = numeric[1];
      shown = -value;
    } else {
      section = value === 0 && numeric.length > 2 ? numeric[2] : (numeric[0] ?? sections[0]);
      if (value < 0 && !date) [shown, minus] = [-value, "-"];
    }
  }
  if (section.format === "") return { text: "" };
  let text: string;
  if (/^general$/i.test(section.format)) text = typeof shown === "number" ? general(shown) : String(shown);
  else {
    try {
      const code = date && typeof shown === "number" && language ? localNames(section.format, shown, language, date1904) : section.format;
      text = ssf.format(code.replace(/general/gi, "0"), shown, { date1904 });
      if (typeof shown === "number" && !date) text = localNumber(text);
    } catch {
      text = typeof shown === "number" ? general(shown) : String(shown);
    }
  }
  text = minus + text;
  const [left, right] = text.split("\u0001");
  return right === undefined ? { text, color: section.color } : { left, text: right, color: section.color };
}

/** Shorter text for a plain number that is too wide for its cell: fewer decimals, like Excel. */
export function fitNumber(value: number, characters: number): string | null {
  for (let digits = 9; digits >= 0; digits--) {
    const text = localNumber(String(Number(value.toFixed(digits))));
    if (text.length <= characters && !/e/i.test(text)) return text;
  }
  return null;
}

export const isPlainNumber = (cell: Cell) => typeof cell.value === "number" && cell.shown === undefined && /^(general)?$/i.test(cell.style.format);
export const isDateFormat = (format: string) => !/^general$/i.test(format) && prepare(format).date;
