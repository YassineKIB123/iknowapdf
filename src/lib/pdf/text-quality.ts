/**
 * Detects PDF text layers that look fine to the eye but extract as gibberish.
 *
 * Some PDFs (TeX/Omega Arabic, old Hindi "Kruti Dev" style fonts, many scanned-then-"OCR'd"
 * files) use fonts with no ToUnicode map. The page renders correctly, but every text extractor
 * (pdf.js, Acrobat copy/paste) gets the raw glyph codes: Latin-1 symbols such as "¿ × ¾ ¹",
 * empty strings, private-use or control characters. Pages like that must be OCR'd instead.
 */

export interface TextLayerItem {
  str?: string;
  fontName?: string;
  width?: number;
}

/** Legacy fonts that map non-Latin glyphs onto plain ASCII letters (undetectable from the text). */
const LEGACY_FONT_NAMES = /kruti|chanakya|devlys|walkman-chanakya|shree-dev|agra|krishna|aps-dv/i;

/** Math and symbol fonts: signs such as "×" and "·" are what they are for. */
const SYMBOL_FONT_NAMES = /^(cm(sy|mi|ex|bsy|mib)|ms[ab]m|eu[frs][mb]|stmary|rsfs|symbol|wingdings|webdings|zapfdingbats|.*math)/i;

/** Minimum number of characters a font must draw on a page before it is judged. */
const MIN_FONT_CHARS = 12;
/** Share of a font's characters that may be suspicious before its text counts as broken. */
const MAX_BAD_SHARE = 0.3;

function badness(ch: string): number {
  const cp = ch.codePointAt(0) ?? 0;
  if (cp === 0xfffd) return 1;
  if (cp >= 0xe000 && cp <= 0xf8ff) return 1; // private use area
  if (cp < 0x20 || (cp >= 0x7f && cp <= 0x9f)) return 1; // control characters
  if (cp >= 0xa1 && cp <= 0xbf) return 1; // Latin-1 symbols: ¡ ¢ £ ¿ ¾ ¹ ...
  if (cp === 0xd7 || cp === 0xf7) return 1; // × ÷
  // Accented capitals are rare in real text, but they are what broken fonts mostly produce.
  if (cp >= 0xc0 && cp <= 0xde) return 0.6;
  if (cp >= 0xdf && cp <= 0xff) return 0.25; // accented lowercase: common in French, German ...
  return 0;
}

/** Scripts as blocks of code points. Real text in one font keeps to one or two of them. */
const SCRIPT_BLOCKS = [0x80, 0x250, 0x300, 0x370, 0x400, 0x530, 0x590, 0x600, 0x700, 0x900, 0x980, 0xa00, 0xa80, 0xb00, 0xb80, 0xc00, 0xc80, 0xd00, 0xd80, 0xe00, 0xe80, 0xf00, 0x1000, 0x10a0, 0x1100, 0x1e00, 0x2000, 0x2e80];
const scriptOf = (cp: number) => SCRIPT_BLOCKS.findIndex((end) => cp < end);

/**
 * True when at least one font on the page draws enough text and most of it is gibberish.
 * `fontNames` (optional) maps pdf.js font ids to their PostScript names for the legacy-font check.
 */
export function isGarbledTextLayer(items: TextLayerItem[], fontNames?: Map<string, string>): boolean {
  const stats = new Map<string, { total: number; bad: number; scripts: Map<number, number> }>();
  for (const item of items) {
    const font = item.fontName || "";
    let s = stats.get(font);
    if (!s) stats.set(font, (s = { total: 0, bad: 0, scripts: new Map() }));
    const str = item.str ?? "";
    // pdf.js returns "" for a glyph it couldn't map to any character.
    if (str === "" && (item.width ?? 0) > 0) {
      s.total++;
      s.bad++;
      continue;
    }
    for (const ch of str) {
      if (/\s/.test(ch)) continue;
      s.total++;
      s.bad += badness(ch);
      const cp = ch.codePointAt(0)!;
      if (/\p{L}/u.test(ch)) s.scripts.set(scriptOf(cp), (s.scripts.get(scriptOf(cp)) ?? 0) + 1);
    }
  }
  for (const [font, s] of stats) {
    if (s.total < MIN_FONT_CHARS) continue;
    const name = fontNames?.get(font);
    if (name && SYMBOL_FONT_NAMES.test(name)) continue;
    if (s.bad / s.total > MAX_BAD_SHARE) return true;
    // Glyph numbers read as characters land in Greek, Cyrillic, Armenian, Arabic, Telugu ... at once.
    const scripts = [...s.scripts.values()].sort((a, b) => b - a);
    const letters = scripts.reduce((a, b) => a + b, 0);
    if (letters >= 30 && scripts.length >= 5 && scripts.slice(2).reduce((a, b) => a + b, 0) > letters * 0.2) return true;
    if (name && LEGACY_FONT_NAMES.test(name)) return true;
  }
  return false;
}
