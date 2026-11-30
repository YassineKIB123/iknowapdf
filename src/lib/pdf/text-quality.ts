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

/**
 * True when at least one font on the page draws enough text and most of it is gibberish.
 * `fontNames` (optional) maps pdf.js font ids to their PostScript names for the legacy-font check.
 */
export function isGarbledTextLayer(items: TextLayerItem[], fontNames?: Map<string, string>): boolean {
  const stats = new Map<string, { total: number; bad: number }>();
  for (const item of items) {
    const font = item.fontName || "";
    let s = stats.get(font);
    if (!s) stats.set(font, (s = { total: 0, bad: 0 }));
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
    }
  }
  for (const [font, s] of stats) {
    if (s.total < MIN_FONT_CHARS) continue;
    if (s.bad / s.total > MAX_BAD_SHARE) return true;
    const name = fontNames?.get(font);
    if (name && LEGACY_FONT_NAMES.test(name)) return true;
  }
  return false;
}
