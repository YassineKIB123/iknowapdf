/** Reads the text of a table cell as a number, amount, percentage or date, and how it was written. */

export interface CellValue {
  value: number;
  /** Excel number format that shows the value the way the PDF did. */
  format: string;
}

export interface ValueStyle {
  /** "1.234,56" instead of "1,234.56". */
  commaDecimals: boolean;
  /** Which comes first in 03/04/2026; undefined when the document doesn't tell. */
  dayFirst?: boolean;
}

const CODES = "USD|EUR|GBP|MAD|RUB|JPY|CNY|INR|CAD|AUD|NZD|CHF|SAR|AED|EGP|DZD|TND|QAR|KWD|BRL|MXN|ARS|CLP|COP|PEN|TRY|PLN|CZK|HUF|RON|SEK|NOK|DKK|UAH|KZT|ZAR|NGN|KES|SGD|HKD|KRW|THB|IDR|MYR|PHP|VND|PKR|ILS|DH|Dhs?|RM|kr|z\u0142";
const SIGNS = "US\\$|CA?\\$|A\\$|R\\$|[$\u20ac\u00a3\u00a5\u20b9\u20bd\u20a9\u20ba\u20b4\u20aa\u20ab\u20a6]";
const NUMBER = new RegExp(`^(\\()?\\s*([-\u2212\u2013+])?\\s*(?:(${SIGNS}|(?:${CODES})(?=[\\s\\d]))(\\s*))?([-\u2212\u2013+])?\\s*(\\d(?:[\\d.,\u2019' ]*\\d)?|[.,]\\d+)(?:(\\s*)(%|${SIGNS}|(?:${CODES})\\b))?\\s*(\\))?$`);
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const SLASHED = /^(\d{1,2})([/-])(\d{1,2})\2(\d{4})$/;

const tidy = (text: string) => text.replace(/[\u00a0\u202f\u2009\s]+/g, " ").trim();

/** Looks through all cells for what is certain, to read the ones that aren't. */
export function readValueStyle(texts: Iterable<string>): ValueStyle {
  let commas = 0;
  let points = 0;
  let dayFirst = 0;
  let monthFirst = 0;
  for (const raw of texts) {
    const text = tidy(raw);
    const date = SLASHED.exec(text);
    if (date) {
      if (Number(date[1]) > 12) dayFirst++;
      else if (Number(date[3]) > 12) monthFirst++;
      continue;
    }
    if (!NUMBER.test(text)) continue;
    const digits = text.replace(/[^\d.,]/g, "");
    if (/^\d{1,3}(\.\d{3})+,\d+$/.test(digits) || /^\d+,(\d{1,2}|\d{4,})$/.test(digits) || /^\d{1,3}(\.\d{3}){2,}$/.test(digits)) commas++;
    else if (/^\d{1,3}(,\d{3})+\.\d+$/.test(digits) || /^\d*\.(\d{1,2}|\d{4,})$/.test(digits) || /^\d{1,3}(,\d{3}){2,}$/.test(digits)) points++;
  }
  return { commaDecimals: commas > points, dayFirst: dayFirst === monthFirst ? undefined : dayFirst > monthFirst };
}

function serial(year: number, month: number, day: number): number | null {
  if (year < 1901 || year > 2200 || month < 1 || month > 12 || day < 1) return null;
  const time = Date.UTC(year, month - 1, day);
  return new Date(time).getUTCDate() === day ? Math.round(time / 86_400_000) + 25569 : null;
}

function readDate(text: string, style: ValueStyle): CellValue | null {
  const found = (year: string, month: number, day: string, format: string): CellValue | null => {
    const value = serial(Number(year), month, Number(day));
    return value === null ? null : { value, format };
  };
  let m = /^(\d{4})([-/.])(\d{2})\2(\d{2})$/.exec(text);
  if (m) return found(m[1], Number(m[3]), m[4], `yyyy${m[2] === "-" ? "\\-" : m[2] === "/" ? "\\/" : "."}mm${m[2] === "-" ? "\\-" : m[2] === "/" ? "\\/" : "."}dd`);
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text);
  if (m) return found(m[3], Number(m[2]), m[1], `${m[1].length > 1 ? "dd" : "d"}.${m[2].length > 1 ? "mm" : "m"}.yyyy`);
  m = SLASHED.exec(text);
  if (m) {
    const [first, last] = [Number(m[1]), Number(m[3])];
    const dayFirst = first > 12 ? true : last > 12 ? false : first === last ? (style.dayFirst ?? false) : style.dayFirst;
    if (dayFirst === undefined) return null;
    const mark = m[2] === "-" ? "\\-" : "\\/";
    const part = (letter: string, digits: string) => (digits.length > 1 ? letter + letter : letter);
    return dayFirst ? found(m[4], last, m[1], `${part("d", m[1])}${mark}${part("m", m[3])}${mark}yyyy`) : found(m[4], first, m[3], `${part("m", m[1])}${mark}${part("d", m[3])}${mark}yyyy`);
  }
  const named = (name: string) => {
    const key = name.toLowerCase().replace(/\.$/, "");
    const at = MONTHS.findIndex((month) => month === key || (key.length >= 3 && month.slice(0, 3) === key) || (key === "sept" && month === "september"));
    return at < 0 ? null : { month: at + 1, format: MONTHS[at] === key && key.length > 3 ? "mmmm" : "mmm" };
  };
  m = /^(\d{1,2})([ -])([A-Za-z]{3,9}\.?)([ -])(\d{4})$/.exec(text);
  if (m) {
    const month = named(m[3]);
    const mark = m[2] === "-" ? "\\-" : " ";
    return month && m[2] === m[4] ? found(m[5], month.month, m[1], `${m[1].startsWith("0") ? "dd" : "d"}${mark}${month.format}${mark}yyyy`) : null;
  }
  m = /^([A-Za-z]{3,9}\.?) (\d{1,2}),? (\d{4})$/.exec(text);
  if (m) {
    const month = named(m[1]);
    return month ? found(m[3], month.month, m[2], `${month.format} ${m[2].startsWith("0") ? "dd" : "d"}, yyyy`) : null;
  }
  return null;
}

/** Null when the cell should stay text: words, codes with leading zeros, long account numbers, unclear dates. */
export function readValue(raw: string, style: ValueStyle): CellValue | null {
  const text = tidy(raw);
  if (!text || text.length > 40 || !/\d/.test(text)) return null;
  const date = readDate(text, style);
  if (date) return date;
  const m = NUMBER.exec(text);
  if (!m) return null;
  const [, open, signA, before = "", beforeGap = "", signB, body, afterGap = "", after = "", close] = m;
  if (Boolean(open) !== Boolean(close) || (signA && signB) || (before && after && after !== "%")) return null;
  const [decimal, group] = style.commaDecimals ? [",", "."] : [".", ","];
  const parts = body.split(decimal);
  if (parts.length > 2) return null;
  let [whole] = parts;
  const fraction = parts[1] ?? "";
  if (!/^\d*$/.test(fraction)) return null;
  // Thousands: groups of three, all with the same mark.
  let grouped = false;
  if (!/^\d*$/.test(whole)) {
    const mark = /[^\d]/.exec(whole)![0];
    const other = mark === group ? group : " '".includes(mark) ? mark : null;
    if (!other) return null;
    const groups = whole.split(other);
    if (groups[0].length > 3 || !groups[0] || groups.slice(1).some((g) => !/^\d{3}$/.test(g))) return null;
    whole = groups.join("");
    grouped = true;
  }
  if (/^0\d/.test(whole) || whole.length + fraction.length > 15) return null;
  const sign = signA || signB;
  const negative = Boolean(open) || (sign !== undefined && sign !== "+");
  let value = Number(`${whole || "0"}.${fraction || "0"}`);
  if (!Number.isFinite(value) || (open && !value)) return null;
  let format = `${grouped ? "#,##0" : "0"}${fraction ? `.${"0".repeat(fraction.length)}` : ""}`;
  if (after === "%") {
    value = Number((value / 100).toPrecision(15));
    format += "%";
  }
  if (before) format = `"${before}${beforeGap}"${format}`;
  if (after && after !== "%") format += `"${afterGap}${after}"`;
  if (open) format = `${format}_);(${format})`;
  else if (sign === "+") format = `+${format};-${format}`;
  return { value: negative ? -value : value, format };
}
