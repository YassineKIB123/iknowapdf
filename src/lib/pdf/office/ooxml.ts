import type JSZip from "jszip";
import type { Rgba } from "./display-list";

/** Reading helpers shared by the Word, Excel and PowerPoint converters. */

export const emu = (value: string | number | null | undefined) => (Number(value) || 0) / 12700;
export const twips = (value: string | number | null | undefined) => (Number(value) || 0) / 20;

/** Attribute by local name, whatever its prefix (w:val, r:id, val). */
export function attr(element: Element | undefined | null, name: string): string | null {
  if (!element) return null;
  const direct = element.getAttribute(name);
  if (direct !== null) return direct;
  for (const a of element.attributes) if (a.localName === name) return a.value;
  return null;
}

export const kids = (element: Element | undefined | null, name?: string): Element[] =>
  element ? [...element.children].filter((c) => !name || c.localName === name) : [];

/** First child matching each name in turn: kid(sp, "spPr", "xfrm", "off"). */
export function kid(element: Element | undefined | null, ...path: string[]): Element | undefined {
  let current: Element | undefined = element ?? undefined;
  for (const name of path) {
    if (!current) return undefined;
    let next: Element | undefined;
    for (let c = current.firstElementChild; c; c = c.nextElementSibling)
      if (c.localName === name) {
        next = c;
        break;
      }
    current = next;
  }
  return current;
}

/** Any descendant with this name. */
export const find = (root: Document | Element | undefined | null, name: string): Element | undefined => root?.getElementsByTagNameNS("*", name)[0];
export const findAll = (root: Document | Element | undefined | null, name: string): Element[] => (root ? [...root.getElementsByTagNameNS("*", name)] : []);

/** On/off property: present means on unless it says otherwise. */
export const isOn = (element: Element | undefined, fallback = false): boolean => (element ? !/^(0|false|off|none)$/.test(attr(element, "val") ?? "1") : fallback);

export interface Relationship {
  target: string;
  external: boolean;
  type: string;
}

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", jfif: "image/jpeg", gif: "image/gif", bmp: "image/bmp", webp: "image/webp", svg: "image/svg+xml", ico: "image/x-icon", avif: "image/avif" };

export class OfficePackage {
  private parts = new Map<string, Promise<Document | null>>();
  private relations = new Map<string, Promise<Map<string, Relationship>>>();
  private urls = new Map<string, Promise<string | null>>();
  /** Pictures in formats browsers can't read (WMF, EMF, TIFF). */
  skippedImages = new Set<string>();

  private constructor(readonly zip: JSZip, private readonly names: Map<string, string>) {}

  static async open(file: File, kind: { name: string; modern: string; old: string }): Promise<OfficePackage> {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes[0] === 0xd0 && bytes[1] === 0xcf) {
      // The old binary format, or a new file wrapped in encryption.
      const text = new TextDecoder("utf-16le").decode(bytes.subarray(0, Math.min(bytes.length & ~1, 200000)));
      if (text.includes("EncryptedPackage")) throw new Error(`This ${kind.name} file is protected with a password. Open it, remove the password, save it, then convert it here.`);
      throw new Error(`This file is in the old .${kind.old} format. Open it in ${kind.name} or LibreOffice, save it as .${kind.modern}, then convert that file.`);
    }
    try {
      const zip = await (await import("jszip")).default.loadAsync(bytes);
      const names = new Map(Object.keys(zip.files).map((n) => [n.toLowerCase(), n]));
      if (!names.has("[content_types].xml")) throw new Error();
      return new OfficePackage(zip, names);
    } catch {
      throw new Error(`"${file.name}" is damaged or isn't a real .${kind.modern} file, so it can't be opened.`);
    }
  }

  private entry(part: string) {
    const name = this.names.get(part.toLowerCase());
    return name ? this.zip.file(name) : null;
  }
  has = (part: string) => this.names.has(part.toLowerCase());
  list = (pattern: RegExp) => [...this.names.values()].filter((n) => pattern.test(n));

  xml(part: string | undefined): Promise<Document | null> {
    if (!part) return Promise.resolve(null);
    let pending = this.parts.get(part);
    if (!pending) {
      pending = (async () => {
        const text = await this.entry(part)?.async("string");
        if (!text) return null;
        const doc = new DOMParser().parseFromString(text, "application/xml");
        return doc.getElementsByTagName("parsererror").length > 0 ? null : doc;
      })();
      this.parts.set(part, pending);
    }
    return pending;
  }

  rels(part: string): Promise<Map<string, Relationship>> {
    let pending = this.relations.get(part);
    if (!pending) {
      pending = (async () => {
        const doc = await this.xml(part.includes("/") ? part.replace(/([^/]+)$/, "_rels/$1.rels") : `_rels/${part}.rels`);
        const map = new Map<string, Relationship>();
        for (const rel of kids(doc?.documentElement, "Relationship")) {
          const target = rel.getAttribute("Target") ?? "";
          const external = rel.getAttribute("TargetMode") === "External";
          map.set(rel.getAttribute("Id") ?? "", { target: external ? target : resolvePart(part, target), external, type: (rel.getAttribute("Type") ?? "").split("/").pop() ?? "" });
        }
        return map;
      })();
      this.relations.set(part, pending);
    }
    return pending;
  }

  /** First related part of a type, e.g. "theme". */
  async related(part: string, type: string): Promise<string | undefined> {
    for (const rel of (await this.rels(part)).values()) if (rel.type === type && !rel.external) return rel.target;
    return undefined;
  }

  image(part: string): Promise<string | null> {
    let pending = this.urls.get(part);
    if (!pending) {
      pending = (async () => {
        const data = await this.entry(part)?.async("uint8array");
        if (!data) return null;
        let type = MIME[part.split(".").pop()?.toLowerCase() ?? ""];
        // Trust the contents over the name.
        if (data[0] === 0xff && data[1] === 0xd8) type = "image/jpeg";
        else if (data[0] === 0x89 && data[1] === 0x50) type = "image/png";
        if (!type) {
          const { metafileToPng } = await import("./metafile");
          const picture = await metafileToPng(data);
          if (picture) return URL.createObjectURL(picture);
          this.skippedImages.add(part);
          return null;
        }
        return URL.createObjectURL(new Blob([data as unknown as BlobPart], { type }));
      })();
      this.urls.set(part, pending);
    }
    return pending;
  }

  /** Keeps an edited copy of a picture until the file is done. */
  keep(key: string, make: () => Promise<string | null>): Promise<string | null> {
    let pending = this.urls.get(key);
    if (!pending) this.urls.set(key, (pending = make()));
    return pending;
  }

  dispose() {
    for (const url of this.urls.values()) url.then((u) => u && URL.revokeObjectURL(u)).catch(() => {});
  }
}

function resolvePart(from: string, target: string): string {
  const url = new URL(target, `https://package.invalid/${from}`);
  try {
    return decodeURIComponent(url.pathname.slice(1));
  } catch {
    return url.pathname.slice(1);
  }
}

// ---------------------------------------------------------------------------
// Theme and colours
// ---------------------------------------------------------------------------

export interface Theme {
  colors: Record<string, string>;
  major: string;
  minor: string;
  /** Format scheme lists, for shapes that refer to a style by number. */
  fills: Element[];
  lines: Element[];
  backgrounds: Element[];
}

export function readTheme(doc: Document | null): Theme {
  const theme: Theme = {
    colors: { dk1: "000000", lt1: "FFFFFF", dk2: "1F497D", lt2: "EEECE1", accent1: "4F81BD", accent2: "C0504D", accent3: "9BBB59", accent4: "8064A2", accent5: "4BACC6", accent6: "F79646", hlink: "0000FF", folHlink: "800080" },
    major: "Calibri Light", minor: "Calibri", fills: [], lines: [], backgrounds: [],
  };
  const elements = kid(doc?.documentElement, "themeElements");
  for (const entry of kids(kid(elements, "clrScheme"))) {
    const color = entry.firstElementChild;
    const value = color && (color.localName === "sysClr" ? (attr(color, "lastClr") ?? (attr(color, "val") === "window" ? "FFFFFF" : "000000")) : attr(color, "val"));
    if (value) theme.colors[entry.localName] = value;
  }
  theme.major = attr(kid(elements, "fontScheme", "majorFont", "latin"), "typeface") || theme.major;
  theme.minor = attr(kid(elements, "fontScheme", "minorFont", "latin"), "typeface") || theme.minor;
  const formats = kid(elements, "fmtScheme");
  theme.fills = kids(kid(formats, "fillStyleLst"));
  theme.lines = kids(kid(formats, "lnStyleLst"));
  theme.backgrounds = kids(kid(formats, "bgFillStyleLst"));
  return theme;
}

export type ColorScheme = (name: string) => string | undefined;

const PRESET_COLORS: Record<string, string> = { black: "000000", white: "FFFFFF", red: "FF0000", green: "008000", lime: "00FF00", blue: "0000FF", yellow: "FFFF00", cyan: "00FFFF", aqua: "00FFFF", magenta: "FF00FF", fuchsia: "FF00FF", gray: "808080", grey: "808080", silver: "C0C0C0", orange: "FFA500", purple: "800080", navy: "000080", maroon: "800000", teal: "008080", olive: "808000", brown: "A52A2A", pink: "FFC0CB", gold: "FFD700", ltGray: "D3D3D3", dkGray: "A9A9A9", dkBlue: "00008B", dkRed: "8B0000", dkGreen: "006400", ltBlue: "ADD8E6", ltGreen: "90EE90" };

export function hexToRgba(hex: string, alpha = 1): Rgba {
  const h = hex.replace("#", "").padStart(6, "0").slice(-6);
  return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255, alpha];
}
export const cssColor = (c: Rgba) => `rgba(${c.slice(0, 3).map((v) => Math.round(v * 255)).join(",")},${Math.round(c[3] * 1000) / 1000})`;

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toSrgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** Mixes a colour with white the way Office does. amount 1 = unchanged. */
export const tintColor = (c: Rgba, amount: number): Rgba => [...([c[0], c[1], c[2]].map((v) => toSrgb(toLinear(v) * amount + (1 - amount))) as [number, number, number]), c[3]];

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number) => {
    const x = ((t % 1) + 1) % 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [channel(h + 1 / 3), channel(h), channel(h - 1 / 3)];
}

/** Colour of an element that holds one (solidFill, fgClr, gs...), with its tints, shades and transparency applied. */
export function readColor(holder: Element | undefined | null, scheme: ColorScheme, placeholder?: Rgba | null): Rgba | null {
  const node = holder && [...holder.children].find((c) => /Clr$/.test(c.localName));
  if (!node) return null;
  let color: Rgba;
  const val = attr(node, "val") ?? "";
  if (node.localName === "srgbClr") color = hexToRgba(val);
  else if (node.localName === "schemeClr") {
    if (val === "phClr") color = placeholder ? [...placeholder] : [0, 0, 0, 1];
    else color = hexToRgba(scheme(val) ?? "000000");
  } else if (node.localName === "sysClr") color = hexToRgba(attr(node, "lastClr") ?? (/window$/i.test(val) ? "FFFFFF" : "000000"));
  else if (node.localName === "prstClr") color = hexToRgba(PRESET_COLORS[val] ?? "000000");
  else if (node.localName === "scrgbClr") color = [...(["r", "g", "b"].map((k) => toSrgb(Number(attr(node, k)) / 100000)) as [number, number, number]), 1];
  else if (node.localName === "hslClr") color = [...hslToRgb(Number(attr(node, "hue")) / 21600000, Number(attr(node, "sat")) / 100000, Number(attr(node, "lum")) / 100000), 1];
  else return null;

  // Between a:gamma and a:invGamma, shades and tints work on the screen values.
  let screen = false;
  for (const change of node.children) {
    const v = Number(attr(change, "val")) / 100000;
    const hsl = (edit: (c: [number, number, number]) => void) => {
      const c = rgbToHsl(color[0], color[1], color[2]);
      edit(c);
      color = [...hslToRgb(c[0], clamp(c[1]), clamp(c[2])), color[3]];
    };
    const each = (f: (c: number) => number) => (color = [clamp(f(color[0])), clamp(f(color[1])), clamp(f(color[2])), color[3]]);
    switch (change.localName) {
      case "alpha": color[3] = clamp(v); break;
      case "alphaMod": color[3] = clamp(color[3] * v); break;
      case "lumMod": hsl((c) => (c[2] *= v)); break;
      case "lumOff": hsl((c) => (c[2] += v)); break;
      case "satMod": hsl((c) => (c[1] *= v)); break;
      case "satOff": hsl((c) => (c[1] += v)); break;
      case "hueOff": hsl((c) => (c[0] += Number(attr(change, "val")) / 21600000)); break;
      case "gamma": screen = true; break;
      case "invGamma": screen = false; break;
      case "shade": each((c) => (screen ? c * v : toSrgb(toLinear(c) * v))); break;
      case "tint": each((c) => (screen ? c * v + (1 - v) : toSrgb(toLinear(c) * v + (1 - v)))); break;
      case "inv": each((c) => 1 - c); break;
      case "gray": { const y = color[0] * 0.299 + color[1] * 0.587 + color[2] * 0.114; each(() => y); break; }
    }
  }
  return color;
}

// ---------------------------------------------------------------------------
// Symbol fonts
// ---------------------------------------------------------------------------

const SYMBOL = "\u0020\u0021\u2200\u0023\u2203\u0025\u0026\u220b\u0028\u0029\u2217\u002b\u002c\u2212\u002e\u002f0123456789:;<=>?\u2245\u0391\u0392\u03a7\u0394\u0395\u03a6\u0393\u0397\u0399\u03d1\u039a\u039b\u039c\u039d\u039f\u03a0\u0398\u03a1\u03a3\u03a4\u03a5\u03c2\u03a9\u039e\u03a8\u0396[\u2234]\u22a5_\u203e\u03b1\u03b2\u03c7\u03b4\u03b5\u03c6\u03b3\u03b7\u03b9\u03d5\u03ba\u03bb\u03bc\u03bd\u03bf\u03c0\u03b8\u03c1\u03c3\u03c4\u03c5\u03d6\u03c9\u03be\u03c8\u03b6{|}\u223c";
const SYMBOL_HIGH: Record<number, string> = { 0xa0: "\u20ac", 0xa1: "\u03d2", 0xa2: "\u2032", 0xa3: "\u2264", 0xa4: "\u2044", 0xa5: "\u221e", 0xa6: "\u0192", 0xa7: "\u2663", 0xa8: "\u2666", 0xa9: "\u2665", 0xaa: "\u2660", 0xab: "\u2194", 0xac: "\u2190", 0xad: "\u2191", 0xae: "\u2192", 0xaf: "\u2193", 0xb0: "\u00b0", 0xb1: "\u00b1", 0xb2: "\u2033", 0xb3: "\u2265", 0xb4: "\u00d7", 0xb5: "\u221d", 0xb6: "\u2202", 0xb7: "\u2022", 0xb8: "\u00f7", 0xb9: "\u2260", 0xba: "\u2261", 0xbb: "\u2248", 0xbc: "\u2026", 0xc5: "\u2295", 0xc6: "\u2205", 0xc7: "\u2229", 0xc8: "\u222a", 0xc9: "\u2283", 0xca: "\u2287", 0xcc: "\u2282", 0xcd: "\u2286", 0xce: "\u2208", 0xcf: "\u2209", 0xd0: "\u2220", 0xd1: "\u2207", 0xd2: "\u00ae", 0xd3: "\u00a9", 0xd4: "\u2122", 0xd5: "\u220f", 0xd6: "\u221a", 0xd7: "\u22c5", 0xd8: "\u00ac", 0xd9: "\u2227", 0xda: "\u2228", 0xdb: "\u21d4", 0xdc: "\u21d0", 0xdd: "\u21d1", 0xde: "\u21d2", 0xdf: "\u21d3", 0xe5: "\u2211", 0xf2: "\u222b" };
const WINGDINGS: Record<number, string> = { 0x21: "\u270f", 0x22: "\u2702", 0x28: "\u260e", 0x29: "\u2706", 0x2a: "\u2709", 0x36: "\u231b", 0x37: "\u2328", 0x3e: "\u2707", 0x3f: "\u270d", 0x41: "\u270c", 0x45: "\u261c", 0x46: "\u261e", 0x47: "\u261d", 0x48: "\u261f", 0x4a: "\u263a", 0x4c: "\u2639", 0x52: "\u263c", 0x54: "\u2744", 0x6c: "\u25cf", 0x6d: "\u274d", 0x6e: "\u25a0", 0x6f: "\u25a1", 0x71: "\u2751", 0x72: "\u2752", 0x74: "\u29eb", 0x75: "\u25c6", 0x76: "\u2756", 0x77: "\u2b25", 0x78: "\u2327", 0x9e: "\u00b7", 0x9f: "\u2022", 0xa0: "\u25aa", 0xa1: "\u25cb", 0xa4: "\u25c9", 0xa6: "\u25cb", 0xa7: "\u25aa", 0xa8: "\u25fb", 0xaa: "\u2726", 0xab: "\u2605", 0xac: "\u2736", 0xb2: "\u2727", 0xd8: "\u27a2", 0xdc: "\u27b2", 0xdf: "\u2190", 0xe0: "\u2192", 0xe1: "\u2191", 0xe2: "\u2193", 0xe8: "\u2794", 0xef: "\u21e6", 0xf0: "\u21e8", 0xf1: "\u21e7", 0xf2: "\u21e9", 0xfb: "\u2717", 0xfc: "\u2713", 0xfd: "\u2612", 0xfe: "\u2611" };

/** Text in Symbol, Wingdings and similar fonts as real characters. In other fonts only the private symbol codes change. */
export function fromSymbolFont(text: string, font: string | undefined): string {
  const wingdings = /wingdings|webdings|zapf/i.test(font ?? "");
  const plain = !isSymbolFont(font);
  return [...text]
    .map((char) => {
      let code = char.codePointAt(0)!;
      if (code >= 0xf000 && code <= 0xf0ff) code -= 0xf000;
      else if (code > 0xff || plain) return char;
      if (code < 0x21) return char;
      if (wingdings) return WINGDINGS[code] ?? "\u2022";
      return SYMBOL_HIGH[code] ?? SYMBOL[code - 0x20] ?? "\u2022";
    })
    .join("");
}
export const isSymbolFont = (font: string | undefined) => /^(symbol|wingdings|webdings|zapf ?dingbats)/i.test(font ?? "");

/** 1 → "i", "a", "01"... for list labels and page numbers. */
export function formatNumber(n: number, format: string | null | undefined): string {
  const roman = () => {
    let left = n;
    let out = "";
    for (const [v, s] of [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]] as const) for (; left >= v; left -= v) out += s;
    return out || String(n);
  };
  const letters = () => (n > 0 ? String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.floor((n - 1) / 26) + 1) : String(n));
  switch (format) {
    case "lowerRoman": case "romanLcPeriod": return roman();
    case "upperRoman": return roman().toUpperCase();
    case "lowerLetter": return letters();
    case "upperLetter": return letters().toUpperCase();
    case "decimalZero": return String(n).padStart(2, "0");
    case "ordinal": return n + (n % 100 > 10 && n % 100 < 14 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th"));
    case "arabicAlpha": case "arabicAbjad": { const abc = "\u0623\u0628\u062c\u062f\u0647\u0648\u0632\u062d\u0637\u064a\u0643\u0644\u0645\u0646\u0633\u0639\u0641\u0635\u0642\u0631\u0634\u062a\u062b\u062e\u0630\u0636\u0638\u063a"; return abc[(n - 1) % 28]; }
    case "russianLower": case "russianUpper": { const c = "\u0430\u0431\u0432\u0433\u0434\u0435\u0436\u0437\u0438\u043a\u043b\u043c\u043d\u043e\u043f\u0440\u0441\u0442\u0443\u0444\u0445\u0446\u0447\u0448\u0449\u044d\u044e\u044f"[(n - 1) % 28]; return format === "russianUpper" ? c.toUpperCase() : c; }
    case "numberInDash": return `- ${n} -`;
    case "none": return "";
    default: return String(n);
  }
}
