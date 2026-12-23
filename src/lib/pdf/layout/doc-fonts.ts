/**
 * Font names for Word, Excel and PowerPoint. PDFs name fonts the PostScript way ("ArialMT",
 * "NimbusRomNo9L-Regu"); Office needs the family name, and a font people have.
 */
import type { PdfFont } from "./page-content";

export interface DocFont {
  name: string;
  /** The look-alike used to measure it, or null when its widths are the PDF's own. */
  look: string | null;
  /** Natural line height divided by size, and how much of it is above the baseline. */
  lineHeight: number;
  ascent: number;
  /** Width of a space divided by size. */
  space: number;
  kind: "roman" | "swiss" | "modern";
  /** The font to use when this one isn't installed. */
  fallback?: string;
}

const known = (name: string, look: string | null, lineHeight: number, ascent: number, space: number, kind: DocFont["kind"], fallback?: string): DocFont => ({ name, look, lineHeight, ascent, space, kind, fallback });

const ARIAL = known("Arial", "IKSans", 1.149, 0.905, 0.278, "swiss");
const TIMES = known("Times New Roman", "IKSerif", 1.149, 0.891, 0.25, "roman");
const COURIER = known("Courier New", "IKMono", 1.133, 0.833, 0.6, "modern");
const CALIBRI = known("Calibri", "IKHumanist", 1.2207, 0.952, 0.226, "swiss");
const CAMBRIA = known("Cambria", "IKBook", 1.172, 0.95, 0.22, "roman");

/** Lowercase PostScript names without style words, with the Office family they stand for. */
const FAMILIES: [RegExp, DocFont][] = [
  [/^arialnarrow/, known("Arial Narrow", null, 1.149, 0.936, 0.228, "swiss", "Arial")],
  [/^arialblack/, known("Arial Black", null, 1.41, 1.1, 0.333, "swiss", "Arial")],
  [/^arialunicode/, known("Arial Unicode MS", null, 1.34, 1.07, 0.278, "swiss", "Arial")],
  [/^(arial|helvetica|nimbussan|liberationsans|freesans|texgyreheros|swiss|arimo|albany|cmss|lmsans|sfss)/, ARIAL],
  [/^(times|nimbusrom|liberationserif|freeserif|tinos|texgyretermes|thorndale|dutch|cm(r|b|ti|sl|csc|u|bx|mi|sy|ex|mib|fib|dunh)|ms[ab]m|eu[frse][mx]|rsfs|lmmath|(r?mt|tx|px)(mi|sy|ex)|lmroman|sfrm|sfbx|sfti|computermodern|ptmr|stix|xits|newtx|txr)/, TIMES],
  [/^(courier|nimbusmon|liberationmono|freemono|cousine|cumberland|cmtt|lmmono|sftt|texgyrecursor)/, COURIER],
  [/^(calibri|carlito)/, CALIBRI],
  [/^(cambria|caladea)/, CAMBRIA],
  [/^georgia/, known("Georgia", null, 1.136, 0.917, 0.241, "roman")],
  [/^(verdana|dejavusans(?!mono)|bitstreamverasans(?!mono))/, known("Verdana", null, 1.215, 1.005, 0.352, "swiss")],
  [/^(consolas|dejavusansmono|bitstreamverasansmono|menlo|inconsolata)/, known("Consolas", null, 1.17, 0.915, 0.55, "modern", "Courier New")],
  [/^tahoma/, known("Tahoma", null, 1.207, 1, 0.313, "swiss")],
  [/^trebuchet/, known("Trebuchet MS", null, 1.161, 0.939, 0.301, "swiss")],
  [/^(palatino|bookantiqua|texgyrepagella|urwpalladio)/, known("Palatino Linotype", null, 1.35, 1.05, 0.25, "roman", "Times New Roman")],
  [/^(garamond|ebgaramond|cormorant|adobegaramond|agaramond)/, known("Garamond", null, 1.125, 0.862, 0.25, "roman", "Times New Roman")],
  [/^(centuryschoolbook|newcenturyschlbk|texgyreschola|centuryschl)/, known("Century Schoolbook", null, 1.2, 0.985, 0.278, "roman", "Times New Roman")],
  [/^(bookman|urwbookman)/, known("Bookman Old Style", null, 1.17, 0.93, 0.32, "roman", "Times New Roman")],
  [/^(centurygothic|avantgarde|urwgothic|texgyreadventor)/, known("Century Gothic", null, 1.226, 1.006, 0.277, "swiss", "Arial")],
  [/^segoeuisymbol/, known("Segoe UI Symbol", null, 1.33, 1.079, 0.274, "swiss", "MS Gothic")],
  [/^segoeui/, known("Segoe UI", null, 1.33, 1.079, 0.274, "swiss", "Arial")],
  [/^(aptos)/, known("Aptos", null, 1.28, 0.94, 0.25, "swiss", "Calibri")],
  [/^candara/, known("Candara", null, 1.22, 0.952, 0.21, "swiss", "Calibri")],
  [/^constantia/, known("Constantia", null, 1.22, 0.952, 0.25, "roman", "Cambria")],
  [/^corbel/, known("Corbel", null, 1.22, 0.952, 0.21, "swiss", "Calibri")],
  [/^comicsans/, known("Comic Sans MS", null, 1.394, 1.102, 0.3, "swiss")],
  [/^impact/, known("Impact", null, 1.22, 1.009, 0.18, "swiss")],
  [/^gillsans/, known("Gill Sans MT", null, 1.16, 0.918, 0.28, "swiss", "Arial")],
  [/^franklingothic/, known("Franklin Gothic Book", null, 1.133, 0.91, 0.3, "swiss", "Arial")],
  [/^(simsun|adobesongstd|stsong|songti|notoserifcjksc|sourcehanserif)/, known("SimSun", null, 1.15, 0.859, 0.5, "roman")],
  [/^(simhei|adobeheitistd|stheiti|notosanscjksc|sourcehansans)/, known("SimHei", null, 1.15, 0.859, 0.5, "swiss")],
  [/^(microsoftyahei|msyh)/, known("Microsoft YaHei", null, 1.32, 1.058, 0.3, "swiss")],
  [/^(msmincho|kozmin|heiseimin|ryumin|hiraginomincho|notoserifcjkjp)/, known("MS Mincho", null, 1, 0.859, 0.5, "roman")],
  [/^(msgothic|mspgothic|kozgo|heiseikaku|gothicbbb|hiraginokaku|hiraginosans|notosanscjkjp|meiryo)/, known("MS Gothic", null, 1, 0.859, 0.5, "modern")],
  [/^(malgun|hygothic|hysmyeongjo|batang|gulim|dotum|notosanscjkkr)/, known("Malgun Gothic", null, 1.33, 1.088, 0.35, "swiss")],
  [/^(mingliu|pmingliu|adobemingstd|kaiti)/, known("PMingLiU", null, 1.2, 0.8, 0.5, "roman")],
];

/** Families people often have or get with a document; kept under their own name. */
const KEEP = /^(opensans|roboto|lato|montserrat|poppins|inter|sourcesans|sourceserif|sourcecode|noto|raleway|oswald|merriweather|nunito|ubuntu|ptsans|ptserif|playfair|worksans|rubik|karla|barlow|firasans|firacode|ibmplex|dmsans|dmserif|manrope|mulish|quicksand|josefin|cabin|bitter|crimson|libre|lora|arvo|exo|titillium|dosis|heebo|cairo|amiri|tajawal|almarai|scheherazade|sakkalmajalla|arabictypesetting|simplifiedarabic|traditionalarabic|geezapro|avenir|futura|frutiger|optima|myriad|minion|univers|proxima|gotham|din|baskerville|didot|bodoni|rockwell|perpetua|lucida|sitka|bahnschrift|leelawadee|nirmala|mangal|kokila|aparajita|sylfaen|gadugi|ebrima|berlinsans|broadway|cooperblack|copperplate|papyrus|brushscript|bradley|edwardian|harlow|jokerman|kristen|magneto|mistral|monotypecorsiva|stencil|vladimir|centaur|californian|calisto|goudy|highertower|maiandra|elephant|engravers|eras|felix|footlight|twcen)/;

const STYLE = /[-_, ]*(bold|semibold|demibold|demi|extrabold|ultrabold|black|heavy|medium|medi|regular|regu|roman|book|light|extralight|ultralight|thin|hairline|italic|ital|oblique|obli|reguital|mediital|condensed|cond|narrow|extended|bdit|bdcn|psmt|mt|ps|std|pro|display|text|subset|[0-9]+pt)$/i;

const cache = new Map<string, DocFont>();

export function docFont(font: PdfFont): DocFont {
  const id = `${font.name}|${font.kind}`;
  let found = cache.get(id);
  if (found) return found;
  const raw = font.name.replace(/^CIDFont\+/, "");
  const plain = raw.toLowerCase().replace(/[^a-z0-9]/g, "");
  found = font.type3 ? undefined : FAMILIES.find(([pattern]) => pattern.test(plain))?.[1];
  if (!found) {
    let base = raw.replace(/\s+/g, "");
    for (let i = 0; i < 4; i++) base = base.replace(STYLE, "");
    const kind = font.kind === "monospace" || /mono|code|typewriter/i.test(raw) ? "modern" : font.kind === "serif" || (/serif|roman|mincho|song/i.test(raw) && !/sans/i.test(raw)) ? "roman" : "swiss";
    const nearest = kind === "modern" ? COURIER : kind === "roman" ? TIMES : ARIAL;
    if (KEEP.test(plain) && base.length >= 3) {
      // "SourceSansPro" is written "Source Sans Pro" in Office.
      const pretty = base.replace(/[-_]/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]{2,})([A-Z][a-z])/g, "$1 $2").replace(/^PTS/, "PT S").trim();
      found = known(/^(Source Sans|Source Serif|Source Code)$/.test(pretty) ? `${pretty} Pro` : pretty, null, 1.25, 0.97, nearest.space, kind, nearest.name);
    } else found = nearest;
  }
  cache.set(id, found);
  return found;
}

/** Measures text with the look-alike fonts, to correct letter widths that differ from the PDF's. */
export class TextRuler {
  private context: CanvasRenderingContext2D | null = null;
  private faces: FontFace[] = [];
  private ready = new Set<string>();

  async load(fonts: Iterable<{ look: string; bold: boolean; italic: boolean }>): Promise<void> {
    const wanted = new Map<string, { look: string; bold: boolean; italic: boolean }>();
    for (const f of fonts) wanted.set(this.key(f.look, f.bold, f.italic), f);
    await Promise.all(
      [...wanted].map(async ([key, { look, bold, italic }]) => {
        if (this.ready.has(key)) return;
        const file = `${look}-${bold && italic ? "BoldItalic" : bold ? "Bold" : italic ? "Italic" : "Regular"}`;
        try {
          const face = new FontFace(key, `url(/fonts/office-1/${file}.ttf)`);
          await face.load();
          document.fonts.add(face);
          this.faces.push(face);
          this.ready.add(key);
        } catch {
          // Without the font the PDF's own widths are used.
        }
      })
    );
    this.context = document.createElement("canvas").getContext("2d");
    // Word sets letters without kerning.
    if (this.context) this.context.fontKerning = "none";
  }

  private key = (look: string, bold: boolean, italic: boolean) => `ruler-${look}${bold ? "-b" : ""}${italic ? "-i" : ""}`;

  /** Width at size 1, or null when it can't be measured. */
  width(text: string, look: string | null, bold: boolean, italic: boolean): number | null {
    if (!look || !this.context) return null;
    const key = this.key(look, bold, italic);
    if (!this.ready.has(key)) return null;
    // A character the font lacks comes from the next font in the list, and changes with it.
    this.context.font = `100px "${key}", monospace`;
    const { width } = this.context.measureText(text);
    this.context.font = `100px "${key}", serif`;
    return Math.abs(this.context.measureText(text).width - width) < 0.01 ? width / 100 : null;
  }

  dispose() {
    for (const face of this.faces) document.fonts.delete(face);
    this.faces = [];
    this.ready.clear();
  }
}
