/**
 * Fonts for documents converted to PDF. They are self-hosted open fonts with the same letter widths
 * as the common Office fonts (Arial, Times New Roman, Courier New, Calibri, Cambria), so lines break
 * where they did in the original. The browser lays the page out with the same files that are embedded.
 * See /public/fonts/office-1/LICENSES.txt. The folder is versioned: never change files in place.
 */

const FONT_BASE = "/fonts/office-1";

interface FamilyFiles {
  file: string;
  italic: boolean;
  bold: boolean;
  /** Natural line height divided by font size, and how much of it is above the baseline. */
  lineHeight: number;
  ascent?: number;
}

const FAMILIES: Record<string, FamilyFiles> = {
  IKSans: { file: "IKSans", bold: true, italic: true, lineHeight: 1.149, ascent: 0.938 },
  IKSerif: { file: "IKSerif", bold: true, italic: true, lineHeight: 1.149, ascent: 0.934 },
  IKMono: { file: "IKMono", bold: true, italic: true, lineHeight: 1.133, ascent: 0.833 },
  IKHumanist: { file: "IKHumanist", bold: true, italic: true, lineHeight: 1.2207, ascent: 0.971 },
  IKBook: { file: "IKBook", bold: true, italic: true, lineHeight: 1.172, ascent: 0.95 },
  IKArabic: { file: "NotoSansArabic", bold: true, italic: false, lineHeight: 1.6 },
  IKNaskh: { file: "NotoNaskhArabic", bold: true, italic: false, lineHeight: 1.6 },
  IKDeva: { file: "NotoSansDevanagari", bold: true, italic: false, lineHeight: 1.3 },
  IKSymbols: { file: "IKSymbols", bold: false, italic: false, lineHeight: 1.164 },
};

const ARABIC = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufefc]/;
const DEVANAGARI = /[\u0900-\u097f\ua8e0-\ua8ff]/;
// Letters every text font here has; anything else may need a second font.
const BASIC = /^[\t\n\r\u0020-\u024f\u02c6\u02da\u02dc\u2010-\u2026\u2030\u2039\u203a\u20ac\u2122]*$/;

/** What the document itself says about its fonts: "roman", "swiss" or "modern" per name. */
let declared = new Map<string, string>();
export const declareFonts = (families: Map<string, string>) => (declared = families);

/** Picks the look-alike for a font name used in a document. */
export function familyFor(name: string | undefined): string {
  const n = (name ?? "").toLowerCase();
  if (/century gothic|futura|avant garde/.test(n)) return "IKSans";
  if (/courier|consol|mono|menlo|lucida c|source code|typewriter/.test(n)) return "IKMono";
  if (/calibri|carlito|candara|corbel|gill|optima|lato|aptos narrow|arial narrow|tw cen/.test(n)) return "IKHumanist";
  if (/cambria|caladea|constantia|georgia|rockwell|bookman|century|merriweather|playfair|lora/.test(n)) return "IKBook";
  if (/sans/.test(n)) return "IKSans";
  if (/times|serif|garamond|palatino|book antiqua|baskerville|bodoni|didot|minion|tinos|(new|cg) ?roman|goudy|caslon|sabon|perpetua|naskh|traditional arabic|simplified arabic|mincho|song|simsun|batang/.test(n)) return "IKSerif";
  const kind = declared.get(n);
  return kind === "roman" ? "IKSerif" : kind === "modern" ? "IKMono" : "IKSans";
}

/** CSS font-family list for a document font: the look-alike, then fonts for other scripts and symbols. */
export const fontStack = (name: string | undefined) => familyStack(familyFor(name));

/** The same for one of the look-alikes itself. */
export function familyStack(family: string): string {
  const arabic = family === "IKSerif" || family === "IKBook" ? "IKNaskh" : "IKArabic";
  // Caladea has no Cyrillic or Greek; the other serif does.
  return [...new Set([family, ...(family === "IKBook" ? ["IKSerif"] : []), "IKSans", arabic, "IKDeva", "IKSymbols"])].join(", ") + ", sans-serif";
}

export const naturalLineHeight = (name: string | undefined) => FAMILIES[familyFor(name)].lineHeight;
export const fontAscent = (name: string | undefined) => FAMILIES[familyFor(name)].ascent ?? 0.93;

export interface FontFile {
  key: string;
  family: string;
  bold: boolean;
  italic: boolean;
  bytes: ArrayBuffer;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  font: any;
  /** Set for a font that is already in the PDF being edited: its id there. */
  own?: string;
}

const cache = new Map<string, Promise<FontFile>>();

/** fontkit plus the one global its compiled code needs (used for Devanagari and similar scripts) but doesn't ship. */
export async function loadFontkit() {
  const scope = globalThis as unknown as { regeneratorRuntime?: unknown };
  scope.regeneratorRuntime ??= {
    mark: (generator: unknown) => generator,
    wrap: (step: (context: object) => unknown) => {
      const context = { prev: 0, next: 0, done: false, stop: () => void (context.done = true) };
      return {
        next: () => {
          const value = context.done ? undefined : step(context);
          return { value, done: context.done };
        },
      };
    },
  };
  return (await import("@pdf-lib/fontkit")).default;
}

function loadFile(family: string, bold: boolean, italic: boolean): Promise<FontFile> {
  const info = FAMILIES[family];
  const b = bold && info.bold;
  const i = italic && info.italic;
  const style = b && i ? "BoldItalic" : b ? "Bold" : i ? "Italic" : "Regular";
  const key = `${info.file}-${style}`;
  let pending = cache.get(key);
  if (!pending) {
    pending = (async () => {
      const [response, fontkit] = await Promise.all([fetch(`${FONT_BASE}/${key}.ttf`), loadFontkit()]);
      if (!response.ok) throw new Error("A font needed for this document could not be loaded. Check your connection and try again.");
      const bytes = await response.arrayBuffer();
      return { key, family, bold: b, italic: i, bytes, font: fontkit.create(new Uint8Array(bytes)) };
    })();
    cache.set(key, pending);
    pending.catch(() => cache.delete(key));
  }
  return pending;
}

/** The fonts of one layout document (an iframe), shared between the browser's layout and the PDF. */
export class DocumentFonts {
  private faces = new Map<string, FontFile>();
  private pick = new Map<string, FontFile | null>();
  private added: [string, FontFace][] = [];

  constructor(private readonly document: Document) {}

  /** Loads what the text of `root` needs. Call before measuring anything. */
  async prepare(root: Element): Promise<void> {
    const view = this.document.defaultView!;
    const wanted = new Set<string>();
    const walker = this.document.createTreeWalker(root, 4 /* text nodes */);
    const seen = new Map<Element, string>();
    while (walker.nextNode()) {
      const text = walker.currentNode.textContent ?? "";
      const parent = walker.currentNode.parentElement;
      if (!parent || !text.trim()) continue;
      let style = seen.get(parent);
      if (!style) {
        const cs = view.getComputedStyle(parent);
        style = `${cs.fontFamily.split(",")[0].replace(/["']/g, "").trim()}|${Number(cs.fontWeight) >= 600}|${cs.fontStyle !== "normal"}|${/IKNaskh/.test(cs.fontFamily)}`;
        seen.set(parent, style);
      }
      const [family, bold, italic, naskh] = style.split("|");
      const add = (f: string) => FAMILIES[f] && wanted.add(`${f}|${bold}|${italic}`);
      // A font of the document itself is only used for letters it has.
      if (this.faces.get(`${family}|false|false`)?.own) continue;
      add(FAMILIES[family] ? family : "IKSans");
      if (!BASIC.test(text)) {
        if (family !== "IKSans") add("IKSans");
        if (family === "IKBook") add("IKSerif");
        add("IKSymbols");
        if (ARABIC.test(text)) add(naskh === "true" ? "IKNaskh" : "IKArabic");
        if (DEVANAGARI.test(text)) add("IKDeva");
      }
    }
    await Promise.all(
      [...wanted].map(async (entry) => {
        const [family, bold, italic] = entry.split("|");
        const file = await loadFile(family, bold === "true", italic === "true");
        const id = `${family}|${file.bold}|${file.italic}`;
        if (this.faces.has(id)) return;
        this.faces.set(id, file);
        // The iframe has its own font list, so the page's fonts are left alone.
        const Face = (view as unknown as { FontFace: typeof FontFace }).FontFace;
        const face = new Face(family, file.bytes.slice(0), { weight: file.bold ? "700" : "400", style: file.italic ? "italic" : "normal" });
        await face.load();
        this.document.fonts.add(face);
      })
    );
    this.pick.clear();
    await this.document.fonts.ready;
  }

  /** Adds a font that isn't one of ours, for every style. */
  async add(file: FontFile): Promise<void> {
    const id = `${file.family}|false|false`;
    if (this.faces.has(id)) return;
    this.faces.set(id, file);
    this.pick.clear();
    const Face = (this.document.defaultView as unknown as { FontFace: typeof FontFace }).FontFace;
    const face = new Face(file.family, file.bytes.slice(0));
    await face.load();
    this.document.fonts.add(face);
    this.added.push([id, face]);
  }

  /** Takes the fonts of `add` out of the document again. */
  release() {
    for (const [id, face] of this.added.splice(0)) {
      this.document.fonts.delete(face);
      this.faces.delete(id);
    }
    this.pick.clear();
  }

  /** The loaded file CSS matching uses for this family and style, or null when the family isn't ours. */
  face(family: string, bold: boolean, italic: boolean): FontFile | null {
    const id = `${family}|${bold}|${italic}`;
    let found = this.pick.get(id);
    if (found === undefined) {
      found =
        this.faces.get(id) ??
        this.faces.get(`${family}|${bold}|false`) ??
        this.faces.get(`${family}|false|${italic}`) ??
        this.faces.get(`${family}|false|false`) ??
        [...this.faces.values()].find((f) => f.family === family) ??
        null;
      this.pick.set(id, found);
    }
    return found;
  }
}
