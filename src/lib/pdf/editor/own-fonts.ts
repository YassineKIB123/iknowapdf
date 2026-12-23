/**
 * The fonts inside the PDF, to go on writing in them. A font in a PDF often holds only the letters
 * the document uses: everything here first checks that a letter is really there.
 */
import type { FontFile } from "../office/fonts";
import { loadFontkit } from "../office/fonts";

/* eslint-disable @typescript-eslint/no-explicit-any -- pdf.js and fontkit objects have no types. */

interface CodeEntry {
  code: number;
  /** Where pdf.js put the glyph in its converted copy of the font. */
  place: number;
  width: number;
}

export interface OwnFont {
  id: string;
  file: FontFile;
  has: (char: string) => boolean;
}

/** Number of bytes a character code takes in the page's text. */
export function codeLength(font: any, code: number): number {
  if (!font?.composite) return 1;
  const ranges: number[][] | undefined = font.cMap?.codespaceRanges;
  for (let n = 1; ranges && n <= 4; n++) {
    const list = ranges[n - 1] ?? [];
    for (let k = 0; k + 1 < list.length; k += 2) if (code >= list[k] && code <= list[k + 1]) return n;
  }
  return 2;
}

const hexOf = (code: number, bytes: number) => code.toString(16).padStart(bytes * 2, "0");

export class OwnFonts {
  private fonts = new Map<string, Promise<OwnFont | null>>();
  private ready = new Map<string, OwnFont | null>();
  private seen = new Map<string, Map<number, any>>();
  /** Tells fonts that are already loaded about letters found on other pages. */
  private learn = new Map<string, (glyph: any) => void>();

  constructor(private readonly objectOf: (id: string) => any) {}

  /** Remembers which characters a page uses. `glyphs` are pdf.js glyphs. */
  see(id: string, glyphs: Iterable<any>) {
    let known = this.seen.get(id);
    if (!known) this.seen.set(id, (known = new Map()));
    for (const g of glyphs) {
      if (!g || typeof g !== "object" || known.has(g.originalCharCode)) continue;
      known.set(g.originalCharCode, g);
      this.learn.get(id)?.(g);
    }
  }

  load(id: string): Promise<OwnFont | null> {
    let pending = this.fonts.get(id);
    if (!pending) {
      pending = this.build(id)
        .catch(() => null)
        .then((font) => {
          this.ready.set(id, font);
          return font;
        });
      this.fonts.set(id, pending);
    }
    return pending;
  }

  /** The font when it was loaded and can be used. */
  get = (id: string): OwnFont | null => this.ready.get(id) ?? null;

  private async build(id: string): Promise<OwnFont | null> {
    const font = id ? this.objectOf(id) : null;
    if (!font?.data || font.missingFile || font.isType3Font || font.vertical || font.disableFontFace) return null;
    const bytes: ArrayBuffer = new Uint8Array(font.data).buffer;
    const outlines = (await loadFontkit()).create(new Uint8Array(bytes)) as any;
    const seen = this.seen.get(id) ?? new Map<number, any>();

    const byChar = new Map<string, CodeEntry[]>();
    const add = (char: unknown, entry: CodeEntry) => {
      if (typeof char !== "string" || !char || [...char].length !== 1) return;
      const list = byChar.get(char);
      if (!list) byChar.set(char, [entry]);
      else if (!list.some((e) => e.code === entry.code)) list.push(entry);
    };
    const addSeen = (g: any) => add(g.unicode, { code: g.originalCharCode, place: g.fontChar.codePointAt(0) ?? g.originalCharCode, width: g.width });
    for (const g of seen.values()) addSeen(g);
    // Letters the font has although this document hasn't used them yet.
    const map: unknown = font.toUnicode?._map;
    const plain = !font.composite || /^Identity/.test(font.cMap?.name ?? "") || font.cMap?._map === undefined;
    if (map && plain) {
      for (const key of Object.keys(map as object)) {
        const code = Number(key);
        const width = font.widths?.[code];
        if (seen.has(code) || typeof width !== "number" || width <= 0) continue;
        add((map as Record<string, string>)[key], { code, place: font.toFontChar?.[code] || code, width });
      }
    }

    const glyphAt = (codePoint: number) => (outlines.hasGlyphForCodePoint(codePoint) ? outlines.glyphForCodePoint(codePoint) : null);
    const checked = new Map<string, { code: string; width: number; glyph: any } | null>();
    const find = (char: string) => {
      let found = checked.get(char);
      if (found !== undefined) return found;
      found = null;
      // The browser shows the glyph under the letter itself: it must be the one the PDF code stands for.
      const shown = glyphAt(char.codePointAt(0)!);
      if (shown && (!char.trim() || shown.path.commands.length > 0)) {
        for (const entry of byChar.get(char) ?? []) {
          const real = glyphAt(entry.place);
          if (real && real.id === shown.id) {
            found = { code: hexOf(entry.code, codeLength(font, entry.code)), width: entry.width, glyph: shown };
            break;
          }
        }
      }
      checked.set(char, found);
      return found;
    };

    this.learn.set(id, (g) => {
      addSeen(g);
      checked.delete(g.unicode);
    });

    const units = outlines.unitsPerEm || 1000;
    const layout = (text: string) => {
      const chars = [...text].map(find).filter((c) => c !== null);
      return {
        // Widths in the PDF decide where its pen goes, widths in the file where the browser draws.
        glyphs: chars.map((c) => ({ id: c.glyph.id, code: c.code, advanceWidth: (c.width * units) / 1000 })),
        positions: chars.map((c) => ({ xAdvance: c.glyph.advanceWidth, yAdvance: 0, xOffset: 0, yOffset: 0 })),
      };
    };
    const file: FontFile = {
      key: `own:${id}`, family: id, bold: false, italic: true, bytes, own: id,
      font: { unitsPerEm: units, hhea: { ascent: outlines.hhea?.ascent ?? units * 0.9 }, hasGlyphForCodePoint: (c: number) => find(String.fromCodePoint(c)) !== null, layout },
    };
    return { id, file, has: (char) => find(char) !== null };
  }
}
