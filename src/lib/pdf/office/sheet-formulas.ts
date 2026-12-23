import { LAST_ROW, parseRange } from "./sheet-model";
import type { CellRange, CellValue } from "./sheet-model";
import { showValue } from "./sheet-format";

/**
 * A small formula calculator. Conditional formats need it, and so do files written by other programs
 * that store formulas without their results. Anything it doesn't know throws, and the caller leaves
 * the cell or rule alone.
 */

export interface FormulaWorld {
  valueAt: (sheet: string, row: number, column: number) => CellValue;
  /** Last row and column with data. */
  extent: (sheet: string) => { row: number; column: number };
  name: (name: string) => string | undefined;
  date1904: boolean;
}

interface Place {
  sheet: string;
  row: number;
  column: number;
  /** How far the formula was copied from the cell it was written for. */
  down: number;
  right: number;
}
class Area {
  constructor(readonly sheet: string, readonly range: CellRange, private readonly world: FormulaWorld) {}
  get rows() {
    return Math.min(this.range.r2, Math.max(this.range.r1, this.world.extent(this.sheet).row)) - this.range.r1 + 1;
  }
  get columns() {
    return Math.min(this.range.c2, Math.max(this.range.c1, this.world.extent(this.sheet).column)) - this.range.c1 + 1;
  }
  at = (row: number, column: number) => this.world.valueAt(this.sheet, this.range.r1 + row, this.range.c1 + column);
  *values(): Generator<CellValue> {
    const [rows, columns] = [this.rows, this.columns];
    for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) yield this.at(r, c);
  }
}
type Value = CellValue | Area;
type Node = (world: FormulaWorld, place: Place) => Value;
export type Formula = (world: FormulaWorld, place: Place) => CellValue;

/** #N/A and friends: unlike an unknown function, IFERROR can catch these. */
class CellError extends Error {}
const fail = (code: string): never => {
  throw new CellError(code);
};

const TOKEN = /\s*(?:("(?:[^"]|"")*")|((?:'(?:[^']|'')+'|[\p{L}\d_.]+)!)?(\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?(?![\p{L}\d_(.])|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}(?![\p{L}\d_(.])|\$?\d+:\$?\d+)|(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+)|([\p{L}_][\p{L}\d_.]*)|(<>|<=|>=|[-+*/^&=<>%(),;{}]))/uy;

const scalar = (v: Value): CellValue => (v instanceof Area ? (v.rows * v.columns <= 1 ? v.at(0, 0) : fail("#VALUE!")) : v);
const number = (v: Value): number => {
  const s = scalar(v);
  if (typeof s === "number") return s;
  if (s === null || s === "") return s === null ? 0 : fail("#VALUE!");
  if (typeof s === "boolean") return s ? 1 : 0;
  if (/^#(N\/A|REF|DIV|VALUE|NAME|NUM|NULL)/.test(s)) return fail(s);
  const n = Number(s.replace(/,/g, "").replace(/^\s*[$\u20ac\u00a3]/, ""));
  return Number.isFinite(n) ? n : fail("#VALUE!");
};
const text = (v: Value): string => {
  const s = scalar(v);
  return s === null ? "" : typeof s === "boolean" ? (s ? "TRUE" : "FALSE") : String(s);
};
const truth = (v: Value): boolean => {
  const s = scalar(v);
  return typeof s === "string" ? (/^true$/i.test(s) ? true : /^false$/i.test(s) ? false : fail("#VALUE!")) : Boolean(s);
};
const rank = (v: CellValue) => (typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2);
export function compareValues(a: CellValue, b: CellValue): number {
  const x = a ?? (typeof b === "string" ? "" : typeof b === "boolean" ? false : 0);
  const y = b ?? (typeof a === "string" ? "" : typeof a === "boolean" ? false : 0);
  if (rank(x) !== rank(y)) return rank(x) - rank(y);
  if (typeof x === "string") return x.localeCompare(y as string, undefined, { sensitivity: "accent" });
  return Number(x) - Number(y);
}
const flat = (args: Value[]): CellValue[] => args.flatMap((a) => (a instanceof Area ? [...a.values()] : [a]));
/** Numbers of the arguments: in cells only real numbers count, typed values are converted. */
const numbers = (args: Value[]): number[] => args.flatMap((a) => (a instanceof Area ? [...a.values()].map((v) => (typeof v === "string" && v.startsWith("#") ? number(v) : v)).filter((v): v is number => typeof v === "number") : [number(a)]));

/** Criteria such as ">=10", "Paid" or "A*". */
function matcher(criterion: Value): (v: CellValue) => boolean {
  const c = scalar(criterion);
  if (typeof c !== "string") return (v) => v === c;
  const [, sign, rest] = /^(<>|<=|>=|<|>|=)?([\s\S]*)$/.exec(c)!;
  const limit = rest !== "" && Number.isFinite(Number(rest)) ? Number(rest) : null;
  if (limit !== null) {
    return (v) => {
      const n = typeof v === "string" && v !== "" ? Number(v) : v;
      if (typeof n !== "number" || Number.isNaN(n)) return sign === "<>";
      return sign === "<" ? n < limit : sign === ">" ? n > limit : sign === "<=" ? n <= limit : sign === ">=" ? n >= limit : sign === "<>" ? n !== limit : n === limit;
    };
  }
  const pattern = new RegExp(`^${rest.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/~([*?])|\*|\?/g, (m, kept: string | undefined) => (kept ? `\\${kept}` : m === "*" ? "[\\s\\S]*" : "."))}$`, "i");
  return (v) => (sign === "<" || sign === ">" ? v !== null && (sign === "<" ? compareValues(v, rest) < 0 : compareValues(v, rest) > 0) : pattern.test(v === null ? "" : String(v)) !== (sign === "<>"));
}
/** Rows and columns where every range matches its criterion. */
function matching(pairs: Value[]): (index: number) => boolean {
  const tests: ((i: number) => boolean)[] = [];
  for (let i = 0; i + 1 < pairs.length; i += 2) {
    const list = flat([pairs[i]]);
    const test = matcher(pairs[i + 1]);
    tests.push((n) => test(list[n] ?? null));
  }
  return (n) => tests.every((t) => t(n));
}

const DAY = 86400000;
const toDate = (serial: number, world: FormulaWorld) => new Date(Date.UTC(1899, 11, 30) + Math.floor(serial + (world.date1904 ? 1462 : 0)) * DAY);
const toSerial = (ms: number, world: FormulaWorld) => (ms - Date.UTC(1899, 11, 30)) / DAY - (world.date1904 ? 1462 : 0);
const now = (world: FormulaWorld) => {
  const d = new Date();
  return toSerial(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()), world);
};
const round = (n: number, digits: number, how: (v: number) => number) => {
  const k = 10 ** digits;
  // 1.005 * 100 is 100.49999...: round what Excel shows, not what is stored.
  return (Math.sign(n) * how(Number((Math.abs(n) * k).toPrecision(14)))) / k;
};
const average = (list: number[]) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : fail("#DIV/0!"));

type Function_ = (args: Value[], world: FormulaWorld, place: Place) => Value;
const FUNCTIONS: Record<string, Function_> = {
  SUM: (a) => numbers(a).reduce((x, y) => x + y, 0),
  PRODUCT: (a) => numbers(a).reduce((x, y) => x * y, 1),
  AVERAGE: (a) => average(numbers(a)),
  MIN: (a) => numbers(a).reduce((x, y) => Math.min(x, y), Infinity),
  MAX: (a) => numbers(a).reduce((x, y) => Math.max(x, y), -Infinity),
  COUNT: (a) => flat(a).filter((v) => typeof v === "number").length,
  COUNTA: (a) => flat(a).filter((v) => v !== null).length,
  COUNTBLANK: (a) => flat(a).filter((v) => v === null || v === "").length,
  MEDIAN: (a) => { const n = numbers(a).sort((x, y) => x - y); return n.length ? (n[(n.length - 1) >> 1] + n[n.length >> 1]) / 2 : fail("#NUM!"); },
  LARGE: ([a, k]) => numbers([a]).sort((x, y) => y - x)[number(k) - 1] ?? fail("#NUM!"),
  SMALL: ([a, k]) => numbers([a]).sort((x, y) => x - y)[number(k) - 1] ?? fail("#NUM!"),
  RANK: ([v, a, up]) => { const n = number(v); return 1 + numbers([a]).filter((x) => (up !== undefined && number(up) ? x < n : x > n)).length; },
  STDEV: (a) => { const n = numbers(a); const m = average(n); return n.length > 1 ? Math.sqrt(n.reduce((s, x) => s + (x - m) ** 2, 0) / (n.length - 1)) : fail("#DIV/0!"); },
  SUBTOTAL: ([kind, ...a], w, p) => (FUNCTIONS[["", "AVERAGE", "COUNT", "COUNTA", "MAX", "MIN", "PRODUCT", "STDEV", "", "SUM"][number(kind) % 100] ?? ""] ?? fail("#VALUE!"))(a, w, p),
  SUMPRODUCT: (a) => { const lists = a.map((x) => flat([x])); return lists[0].reduce<number>((sum, _, i) => sum + lists.reduce((m, l) => m * (typeof l[i] === "number" ? (l[i] as number) : 0), 1), 0); },
  COUNTIF: (a) => { const m = matching(a); return flat([a[0]]).filter((_, i) => m(i)).length; },
  COUNTIFS: (a) => { const m = matching(a); return flat([a[0]]).filter((_, i) => m(i)).length; },
  SUMIF: ([r, c, s]) => { const m = matching([r, c]); return flat([s ?? r]).reduce<number>((t, v, i) => t + (m(i) && typeof v === "number" ? v : 0), 0); },
  SUMIFS: ([s, ...a]) => { const m = matching(a); return flat([s]).reduce<number>((t, v, i) => t + (m(i) && typeof v === "number" ? v : 0), 0); },
  AVERAGEIF: ([r, c, s]) => { const m = matching([r, c]); return average(flat([s ?? r]).filter((v, i): v is number => m(i) && typeof v === "number")); },
  ABS: ([a]) => Math.abs(number(a)),
  SIGN: ([a]) => Math.sign(number(a)),
  INT: ([a]) => Math.floor(number(a)),
  TRUNC: ([a, d]) => round(number(a), d === undefined ? 0 : number(d), Math.floor),
  ROUND: ([a, d]) => round(number(a), d === undefined ? 0 : number(d), Math.round),
  ROUNDUP: ([a, d]) => round(number(a), number(d ?? 0), Math.ceil),
  ROUNDDOWN: ([a, d]) => round(number(a), number(d ?? 0), Math.floor),
  CEILING: ([a, s]) => { const k = s === undefined ? 1 : number(s); return k ? Math.ceil(number(a) / k) * k : 0; },
  FLOOR: ([a, s]) => { const k = s === undefined ? 1 : number(s); return k ? Math.floor(number(a) / k) * k : 0; },
  MOD: ([a, b]) => { const d = number(b); return d ? number(a) - d * Math.floor(number(a) / d) : fail("#DIV/0!"); },
  SQRT: ([a]) => (number(a) < 0 ? fail("#NUM!") : Math.sqrt(number(a))),
  POWER: ([a, b]) => number(a) ** number(b),
  PI: () => Math.PI,
  NA: () => fail("#N/A"),
  EVEN: ([a]) => { const n = number(a); return Math.sign(n) * Math.ceil(Math.abs(n) / 2) * 2; },
  ISEVEN: ([a]) => Math.trunc(number(a)) % 2 === 0,
  ISODD: ([a]) => Math.trunc(number(a)) % 2 !== 0,
  AND: (a) => flat(a).filter((v) => v !== null).every(truth),
  OR: (a) => flat(a).filter((v) => v !== null).some(truth),
  XOR: (a) => flat(a).filter((v) => v !== null && truth(v)).length % 2 === 1,
  NOT: ([a]) => !truth(a),
  TRUE: () => true,
  FALSE: () => false,
  ISBLANK: ([a]) => scalar(a) === null,
  ISNUMBER: ([a]) => typeof scalar(a) === "number",
  ISTEXT: ([a]) => { const s = scalar(a); return typeof s === "string" && !/^#[A-Z/0!?]+$/.test(s); },
  ISNONTEXT: ([a]) => typeof scalar(a) !== "string",
  ISLOGICAL: ([a]) => typeof scalar(a) === "boolean",
  N: ([a]) => { const s = scalar(a); return typeof s === "string" ? 0 : Number(s ?? 0); },
  LEN: ([a]) => text(a).length,
  LEFT: ([a, n]) => text(a).slice(0, n === undefined ? 1 : number(n)),
  RIGHT: ([a, n]) => { const k = n === undefined ? 1 : number(n); return k > 0 ? text(a).slice(-k) : ""; },
  MID: ([a, s, n]) => text(a).substr(number(s) - 1, number(n)),
  UPPER: ([a]) => text(a).toUpperCase(),
  LOWER: ([a]) => text(a).toLowerCase(),
  PROPER: ([a]) => text(a).toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_, b: string, c: string) => b + c.toUpperCase()),
  TRIM: ([a]) => text(a).trim().replace(/ +/g, " "),
  REPT: ([a, n]) => text(a).repeat(Math.min(1000, Math.max(0, number(n)))),
  CONCATENATE: (a) => a.map(text).join(""),
  CONCAT: (a) => flat(a).map(text).join(""),
  TEXTJOIN: ([d, skip, ...a]) => flat(a).map(text).filter((t) => t !== "" || !truth(skip)).join(text(d)),
  TEXT: ([a, f], w) => showValue(scalar(a), text(f), w.date1904).text.replace(/\u0002./g, " "),
  VALUE: ([a]) => number(a),
  EXACT: ([a, b]) => text(a) === text(b),
  SEARCH: ([n, h, s]) => { const from = s === undefined ? 0 : number(s) - 1; const at = text(h).toLowerCase().indexOf(text(n).toLowerCase(), from); return at < 0 ? fail("#VALUE!") : at + 1; },
  FIND: ([n, h, s]) => { const at = text(h).indexOf(text(n), s === undefined ? 0 : number(s) - 1); return at < 0 ? fail("#VALUE!") : at + 1; },
  SUBSTITUTE: ([a, from, to]) => (text(from) ? text(a).split(text(from)).join(text(to)) : text(a)),
  CHAR: ([a]) => String.fromCharCode(number(a)),
  ROW: ([a], _, p) => (a instanceof Area ? a.range.r1 : p.row) + 1,
  COLUMN: ([a], _, p) => (a instanceof Area ? a.range.c1 : p.column) + 1,
  ROWS: ([a]) => (a instanceof Area ? a.range.r2 - a.range.r1 + 1 : 1),
  COLUMNS: ([a]) => (a instanceof Area ? a.range.c2 - a.range.c1 + 1 : 1),
  TODAY: (_, w) => Math.floor(now(w)),
  NOW: (_, w) => now(w),
  DATE: ([y, m, d], w) => toSerial(Date.UTC(number(y) + (number(y) < 1900 ? 1900 : 0), number(m) - 1, number(d)), w),
  YEAR: ([a], w) => toDate(number(a), w).getUTCFullYear(),
  MONTH: ([a], w) => toDate(number(a), w).getUTCMonth() + 1,
  DAY: ([a], w) => toDate(number(a), w).getUTCDate(),
  WEEKDAY: ([a, k], w) => { const d = toDate(number(a), w).getUTCDay(); const kind = k === undefined ? 1 : number(k); return kind === 1 ? d + 1 : kind === 2 ? ((d + 6) % 7) + 1 : (d + 6) % 7; },
  EDATE: ([a, m], w) => { const d = toDate(number(a), w); const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + number(m) + 1, 0)).getUTCDate(); return toSerial(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + number(m), Math.min(d.getUTCDate(), last)), w); },
  EOMONTH: ([a, m], w) => { const d = toDate(number(a), w); return toSerial(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + number(m) + 1, 0), w); },
  CHOOSE: ([n, ...a]) => a[number(n) - 1] ?? fail("#VALUE!"),
  INDEX: ([a, r, c]) => {
    if (!(a instanceof Area)) return a;
    const [row, column] = c === undefined && a.range.r1 === a.range.r2 ? [1, number(r)] : [number(r), c === undefined ? 1 : number(c)];
    return row < 1 || column < 1 || row > a.range.r2 - a.range.r1 + 1 || column > a.range.c2 - a.range.c1 + 1 ? fail("#REF!") : a.at(row - 1, column - 1);
  },
  MATCH: ([v, a, kind]) => 1 + lookup(scalar(v), flat([a]), kind === undefined ? 1 : number(kind)),
  VLOOKUP: ([v, a, n, near]) => {
    if (!(a instanceof Area)) return fail("#N/A");
    const keys = Array.from({ length: a.rows }, (_, i) => a.at(i, 0));
    return a.at(lookup(scalar(v), keys, near === undefined || truth(near) ? 1 : 0), number(n) - 1);
  },
  HLOOKUP: ([v, a, n, near]) => {
    if (!(a instanceof Area)) return fail("#N/A");
    const keys = Array.from({ length: a.columns }, (_, i) => a.at(0, i));
    return a.at(number(n) - 1, lookup(scalar(v), keys, near === undefined || truth(near) ? 1 : 0));
  },
};
FUNCTIONS["_XLFN.CONCAT"] = FUNCTIONS.CONCAT;
FUNCTIONS["_XLFN.TEXTJOIN"] = FUNCTIONS.TEXTJOIN;
FUNCTIONS["RANK.EQ"] = FUNCTIONS["_XLFN.RANK.EQ"] = FUNCTIONS.RANK;
FUNCTIONS["STDEV.S"] = FUNCTIONS["_XLFN.STDEV.S"] = FUNCTIONS.STDEV;
FUNCTIONS.AVERAGEIFS = ([s, ...a]) => { const m = matching(a); return average(flat([s]).filter((v, i): v is number => m(i) && typeof v === "number")); };

function lookup(value: CellValue, list: CellValue[], kind: number): number {
  let found = -1;
  if (kind === 0) {
    const test = typeof value === "string" ? matcher(value) : (v: CellValue) => v === value;
    found = list.findIndex((v) => v !== null && test(v));
  } else for (let i = 0; i < list.length; i++) if (list[i] !== null && rank(list[i]) === rank(value) && (kind > 0 ? compareValues(list[i], value) <= 0 : compareValues(list[i], value) >= 0)) found = i;
  return found < 0 ? fail("#N/A") : found;
}

const compiled = new Map<string, Formula | null>();

/** Prepares a formula; null when it can't be read. */
export function compileFormula(source: string): Formula | null {
  let done = compiled.get(source);
  if (done === undefined) {
    try {
      const node = parse(source.replace(/^=/, ""));
      done = (world, place) => scalar(node(world, place));
    } catch {
      done = null;
    }
    compiled.set(source, done);
  }
  return done;
}

/** Result of a formula, an error code such as #N/A, or undefined when it uses something unknown. */
export function calculate(source: string, world: FormulaWorld, place: Place): CellValue | undefined {
  try {
    const value = compileFormula(source)?.(world, place);
    return typeof value === "number" && !Number.isFinite(value) ? "#NUM!" : value === null ? 0 : value;
  } catch (error) {
    return error instanceof CellError ? error.message : undefined;
  }
}

function parse(source: string): Node {
  const tokens: { kind: "text" | "ref" | "number" | "name" | "sign"; value: string; sheet?: string }[] = [];
  TOKEN.lastIndex = 0;
  const body = source.trimEnd();
  while (TOKEN.lastIndex < body.length) {
    const m = TOKEN.exec(body);
    if (!m) throw new Error("Unknown formula");
    if (m[1] !== undefined) tokens.push({ kind: "text", value: m[1].slice(1, -1).replace(/""/g, '"') });
    else if (m[3] !== undefined) tokens.push({ kind: "ref", value: m[3], sheet: m[2]?.slice(0, -1).replace(/^'|'$/g, "").replace(/''/g, "'") });
    else if (m[4] !== undefined) tokens.push({ kind: "number", value: m[4] });
    else if (m[5] !== undefined) tokens.push({ kind: "name", value: m[5] });
    else tokens.push({ kind: "sign", value: m[6] });
  }
  let at = 0;
  const peek = (...signs: string[]) => tokens[at]?.kind === "sign" && signs.includes(tokens[at].value);
  const take = (sign: string) => {
    if (!peek(sign)) throw new Error(`Expected ${sign}`);
    at++;
  };

  const reference = (token: { value: string; sheet?: string }): Node => {
    const range = parseRange(token.value);
    if (!range) throw new Error("Unknown reference");
    const ends = token.value.split(":");
    const loose = (part: string, column: boolean) => (column ? /^[A-Za-z]/.test(part) : !/\$\d/.test(part) && /\d/.test(part));
    const [a, b] = [ends[0], ends[1] ?? ends[0]];
    return (world, place) => {
      const move = (v: number, by: number, free: boolean) => (free ? v + by : v);
      const whole = range.r2 === LAST_ROW;
      return new Area(token.sheet ?? place.sheet, {
        r1: move(range.r1, place.down, !whole && loose(a, false)), r2: move(range.r2, place.down, !whole && loose(b, false)),
        c1: move(range.c1, place.right, loose(a, true)), c2: move(range.c2, place.right, loose(b, true)),
      }, world);
    };
  };

  const primary = (): Node => {
    const token = tokens[at++];
    if (!token) throw new Error("Unexpected end");
    if (token.kind === "text") return () => token.value;
    if (token.kind === "number") return () => Number(token.value);
    if (token.kind === "ref") return reference(token);
    if (token.kind === "sign") {
      if (token.value === "(") {
        const inner = compare();
        take(")");
        return inner;
      }
      throw new Error("Unexpected sign");
    }
    if (!peek("(")) {
      if (/^(true|false)$/i.test(token.value)) return () => /^true$/i.test(token.value);
      return (world, place) => {
        const target = world.name(token.value);
        if (!target) throw new Error("Unknown name");
        return parse(target)(world, { ...place, down: 0, right: 0 });
      };
    }
    at++;
    const args: (Node | null)[] = [];
    if (!peek(")")) {
      do {
        args.push(peek(",", ";", ")") ? null : compare());
      } while (peek(",", ";") && ++at);
    }
    take(")");
    const name = token.value.toUpperCase();
    const run = (n: Node | null | undefined, w: FormulaWorld, p: Place): Value => (n ? n(w, p) : null);
    if (name === "IF") return (w, p) => (truth(run(args[0], w, p)) ? run(args[1], w, p) : args.length > 2 ? run(args[2], w, p) : false);
    const caught = (w: FormulaWorld, p: Place): { value: Value } | { code: string } => {
      try {
        const value = scalar(run(args[0], w, p));
        return typeof value === "string" && /^#(N\/A|REF!|DIV\/0!|VALUE!|NAME\?|NUM!|NULL!)$/.test(value) ? { code: value } : { value };
      } catch (error) {
        if (error instanceof CellError) return { code: error.message };
        throw error;
      }
    };
    if (name === "IFERROR") return (w, p) => { const r = caught(w, p); return "code" in r ? run(args[1], w, p) : r.value; };
    if (name === "IFNA" || name === "_XLFN.IFNA") return (w, p) => { const r = caught(w, p); return "code" in r ? (r.code === "#N/A" ? run(args[1], w, p) : fail(r.code)) : r.value; };
    if (name === "ISERROR") return (w, p) => "code" in caught(w, p);
    if (name === "ISERR") return (w, p) => { const r = caught(w, p); return "code" in r && r.code !== "#N/A"; };
    if (name === "ISNA") return (w, p) => { const r = caught(w, p); return "code" in r && r.code === "#N/A"; };
    const fn = FUNCTIONS[name];
    if (!fn) throw new Error(`Unknown function ${name}`);
    return (w, p) => fn(args.map((a) => run(a, w, p)), w, p);
  };
  const postfix = (): Node => {
    let node = primary();
    while (peek("%")) {
      at++;
      const inner = node;
      node = (w, p) => number(inner(w, p)) / 100;
    }
    return node;
  };
  const unary = (): Node => {
    if (peek("-")) { at++; const n = unary(); return (w, p) => -number(n(w, p)); }
    if (peek("+")) { at++; return unary(); }
    return postfix();
  };
  const binary = (next: () => Node, signs: string[], apply: (sign: string, a: Value, b: Value) => Value): (() => Node) => () => {
    let left = next();
    while (peek(...signs)) {
      const sign = tokens[at++].value;
      const [a, b] = [left, next()];
      left = (w, p) => apply(sign, a(w, p), b(w, p));
    }
    return left;
  };
  const power = binary(unary, ["^"], (_, a, b) => number(a) ** number(b));
  const times = binary(power, ["*", "/"], (sign, a, b) => (sign === "*" ? number(a) * number(b) : number(b) === 0 ? fail("#DIV/0!") : number(a) / number(b)));
  const plus = binary(times, ["+", "-"], (sign, a, b) => (sign === "+" ? number(a) + number(b) : number(a) - number(b)));
  const join = binary(plus, ["&"], (_, a, b) => text(a) + text(b));
  const compare = binary(join, ["=", "<>", "<", ">", "<=", ">="], (sign, a, b) => {
    const d = compareValues(scalar(a), scalar(b));
    return sign === "=" ? d === 0 : sign === "<>" ? d !== 0 : sign === "<" ? d < 0 : sign === ">" ? d > 0 : sign === "<=" ? d <= 0 : d >= 0;
  });
  const node = compare();
  if (at < tokens.length) throw new Error("Unexpected end of formula");
  return node;
}
