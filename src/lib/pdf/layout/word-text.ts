/** Runs of text for Word: joined lines, fonts, letter widths, direction. */
import { docFont, TextRuler, type DocFont } from "./doc-fonts";
import type { Line, ListMark, Paragraph } from "./page-layout";
import { PAGE_FIELD, PAGES_FIELD } from "./running-text";
import { toRuns, type TextStyle, type Unit } from "./text-pieces";

export const escapeXml = (text: string) =>
  text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const RTL_SPLIT = /([\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc][\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\s\p{P}\p{M}]*)/u;
const CJK = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;
const LETTER = /\p{L}/u;
/** Joined, stacked and full-width letters can't be measured one by one. */
const COMPLEX = /[\u0590-\u1cff\u2e80-\udfff\uf900-\ufdff\ufe00-\uffef]/;
/** Characters every look-alike font has. */
const MEASURABLE = /^[\u0021-\u024f\u0370-\u052f\u2010-\u2026]+$/;

/** Words of the document, to tell a hyphen that belongs to a word from one at a line end. */
export type Vocabulary = Set<string>;

const wordBefore = (text: string) => /[\p{L}\p{M}'\u2019]+$/u.exec(text)?.[0] ?? "";
const wordAfter = (text: string) => /^[\p{L}\p{M}'\u2019]+/u.exec(text)?.[0] ?? "";

/** What goes between two lines of one paragraph: a space, nothing, a hidden hyphen or a place to break. */
export function lineJoint(before: string, after: string, vocabulary: Vocabulary, link?: string): "space" | "none" | "hyphen" | "break" {
  const end = before.trimEnd();
  // A web address goes on without a space, but may still end a line there.
  const token = /\S+$/.exec(end)?.[0] ?? "";
  if ((link && token.length > 3 && link.includes(token + (/^\S+/.exec(after.trimStart())?.[0] ?? " ").replace(/[).,;]+$/, ""))) || (/^[("']?(https?:\/\/|www\.)\S*[-/._=&?%~:]$/i.test(token) && !/\w\.$/.test(token)) || /\S\/$/.test(end)) return "break";
  const last = end.at(-1) ?? "";
  const next = after.trimStart()[0] ?? "";
  // "CIFAR-10" has no natural place to break.
  if (/[-\u2010]/.test(last) && /\d/.test(next) && /[\p{L}\d]/u.test(end.at(-2) ?? "")) return "break";
  if (/[-\u2010\u00ad]/.test(last) && LETTER.test(end.at(-2) ?? "")) {
    if (last !== "\u00ad" && !/\p{Ll}/u.test(next)) return "none";
    const a = wordBefore(end.slice(0, -1)).toLowerCase();
    const b = wordAfter(after.trimStart()).toLowerCase();
    if (last !== "\u00ad" && !vocabulary.has(a + b) && (vocabulary.has(`${a}-${b}`) || /^[\p{L}\p{M}]+-\p{L}/u.test(after.trimStart()) || /\p{L}-[\p{L}\p{M}]+-$/u.test(end))) return "none";
    // "sequence-aligned": two words of the document that never stand together without a hyphen.
    if (last !== "\u00ad" && !vocabulary.has(a + b) && a.length > 3 && b.length > 3 && vocabulary.has(a) && vocabulary.has(b)) return "none";
    return "hyphen";
  }
  // "152-layer"
  if (/[-\u2010]/.test(last) && /\d/.test(end.at(-2) ?? "") && LETTER.test(next)) return "none";
  if (/[\u2013\u2014]/.test(last) && before.endsWith(last)) return "none";
  if (CJK.test(last) && CJK.test(next)) return "none";
  return "space";
}

/** Units of the first line that make up a list mark, and whether they are a piece of their own. */
export function markPieces(line: Line, mark: ListMark): { pieces: number; units: number } {
  const [first] = line.pieces;
  if (first.text.trim() === mark.text) return { pieces: 1, units: line.pieces.length > 1 ? first.units.length + 1 : 0 };
  if (!first.text.startsWith(mark.text)) return { pieces: 0, units: 0 };
  let length = 0;
  let count = 0;
  while (count < first.units.length && (length < mark.text.length || !first.units[count].text.trim())) length += first.units[count++].text.length;
  return { pieces: 0, units: count < first.units.length ? count : 0 };
}

/** Marks a soft hyphen in the text of a run. */
export const SOFT_HYPHEN = "\u00ad";
/** Lets a line end without a space. */
const BREAK = "\u200b";

/** How a line is kept as it was: extra room per letter in twentieths of a point, or a line break after it. */
export interface LineFit {
  change: number;
  cut?: boolean;
}

/** Every line of a paragraph as one list of units; "\t" separates pieces, "\n" is a line break. `skip` leaves out the list mark. */
export function paragraphUnits(p: Paragraph, vocabulary: Vocabulary, skip = 0, fits?: LineFit[]): Unit[] {
  const units: Unit[] = [];
  p.lines.forEach((line, i) => {
    const pieces = p.rtl && line.pieces.length > 1 ? [...line.pieces].reverse() : line.pieces;
    let own: Unit[] = [];
    pieces.forEach((piece, k) => {
      if (k) {
        const { style } = own[own.length - 1];
        const plain = style.highlight || style.underline || style.strike || style.script ? { ...style, highlight: undefined, underline: undefined, strike: undefined, script: undefined } : style;
        own.push({ text: "\t", x0: 0, x1: 0, style: plain });
      }
      own.push(...piece.units);
    });
    if (!i && skip) own = own.slice(skip);
    if (!own.length) return;
    const change = fits?.[i]?.change ?? 0;
    if (change) {
      const styles = new Map<TextStyle, TextStyle>();
      own = own.map((u) => {
        if (!styles.has(u.style)) styles.set(u.style, { ...u.style, fit: change });
        return { ...u, style: styles.get(u.style)! };
      });
    }
    const last = units[units.length - 1];
    if (last) {
      const joint = lineJoint(units.slice(-80).map((u) => u.text).join(""), own.slice(0, 80).map((u) => u.text).join(""), vocabulary, last.style.link === own[0].style.link ? last.style.link : undefined);
      if (fits?.[i - 1]?.cut) units.push({ text: "\n", x0: 0, x1: 0, style: last.style });
      else if (joint === "hyphen") last.text = last.text.replace(/[-\u2010\u00ad]$/, "") + SOFT_HYPHEN;
      else if (joint === "break") units.push({ text: BREAK, x0: 0, x1: 0, style: last.style });
      else if (joint === "space") units.push({ text: " ", x0: 0, x1: 0, style: last.style.script ? own[0].style : last.style });
    }
    units.push(...own.map((u) => ({ ...u })));
  });
  return units;
}

/** Plain text of a paragraph. Pieces are separated by tabs. */
export const paragraphText = (p: Paragraph, vocabulary: Vocabulary) => paragraphUnits(p, vocabulary).map((u) => u.text).join("").replace(/[\u00ad\u200b]/g, "");

/** Office sizes come in half points. */
export const halfPoints = (size: number) => Math.max(2, Math.round(size * 2));

export interface Measure {
  width: number;
  characters: number;
  /** Width of the first word, up to where a line could end. */
  word: number;
  spaces: number;
  /** Width of a space after the line. */
  space: number;
}

interface Width {
  scale: number;
  /** Width in Word divided by width in the PDF, for letters. */
  ratio: number;
}

/** Fonts of a document: which ones, how wide, and what the base look is. */
export class WordFonts {
  private widths = new Map<string, Width>();
  private ruler = new TextRuler();
  private measured = new Map<string, number | null>();
  used = new Map<string, DocFont>();
  base: { font: DocFont; size: number; color: string } = { font: docFont({ name: "Arial", bold: false, italic: false, kind: "sans-serif", type3: false }), size: 22, color: "#000000" };

  /** `scaling`: whether letters may be made wider or narrower. PowerPoint can't. */
  constructor(private readonly scaling = true) {}

  private id = (s: TextStyle) => `${s.font.name}|${s.font.kind}|${s.font.bold}|${s.font.italic}`;

  /** Compares letter widths in the PDF with the font that will be used. */
  async prepare(paragraphs: Paragraph[]): Promise<void> {
    const { ruler } = this;
    const samples = new Map<string, { style: TextStyle; words: Map<string, number> }>();
    const looks = new Map<string, number>();
    const sizes = new Map<string, number>();
    const colors = new Map<string, number>();
    for (const p of paragraphs) {
      for (const line of p.lines) {
        for (const piece of line.pieces) {
          let word = "";
          let start = 0;
          let previous: Unit | null = null;
          const flush = () => {
            if (previous && word.length >= 3 && piece.ocr === undefined && MEASURABLE.test(word)) {
              const id = this.id(previous.style);
              let sample = samples.get(id);
              if (!sample) samples.set(id, (sample = { style: previous.style, words: new Map() }));
              if (sample.words.size < 400) sample.words.set(word, (Math.abs(previous.x1 - start) - previous.style.tracking * word.length) / (halfPoints(previous.style.size) / 2));
            }
            word = "";
          };
          for (const u of piece.units) {
            const font = docFont(u.style.font);
            this.used.set(font.name, font);
            looks.set(font.name, (looks.get(font.name) ?? 0) + u.text.length);
            const size = `${font.name}|${halfPoints(u.style.size)}`;
            if (!u.style.script) sizes.set(size, (sizes.get(size) ?? 0) + u.text.length);
            colors.set(u.style.color, (colors.get(u.style.color) ?? 0) + u.text.length);
            if (!u.text.trim() || u.style.script || (previous && this.id(previous.style) !== this.id(u.style)) || piece.rtl) flush();
            if (u.text.trim() && !u.style.script && !piece.rtl) {
              if (!word) start = u.x0;
              word += u.text;
              previous = u;
            }
          }
          flush();
        }
      }
    }
    const top = <T>(m: Map<T, number>) => [...m].sort((a, b) => b[1] - a[1])[0]?.[0];
    const name = top(looks);
    if (name) {
      this.base.font = this.used.get(name)!;
      const own = [...sizes].filter(([key]) => key.startsWith(`${name}|`)).sort((a, b) => b[1] - a[1])[0];
      if (own) this.base.size = Number(own[0].slice(name.length + 1));
      this.base.color = top(colors) ?? "#000000";
    }
    await ruler.load([...samples.values()].flatMap(({ style }) => {
      const { look } = docFont(style.font);
      return look ? [{ look, bold: style.font.bold, italic: style.font.italic }] : [];
    }));
    for (const [id, { style, words }] of samples) {
      const { look } = docFont(style.font);
      let pdf = 0;
      let word = 0;
      for (const [text, width] of words) {
        const own = ruler.width(text, look, style.font.bold, style.font.italic);
        if (own === null || !(width > 0)) continue;
        pdf += width;
        word += own;
      }
      if (!word || !pdf) continue;
      const wanted = pdf / word;
      const scale = !this.scaling || Math.abs(wanted - 1) < 0.015 ? 100 : Math.round(Math.min(1.3, Math.max(0.75, wanted)) * 100);
      this.widths.set(id, { scale, ratio: scale / 100 / wanted });
    }
  }

  dispose() {
    this.ruler.dispose();
  }

  width(style: TextStyle): Width {
    return this.widths.get(this.id(style)) ?? { scale: 100, ratio: 1 };
  }

  /** Measures a line as Word will set it, with ordinary spaces. `skip` leaves out units of a list mark. */
  natural(line: Line, skip = 0): Measure {
    let width = 0;
    let characters = 0;
    let word = -1;
    let spaces = 0;
    let left = skip;
    // The letters of one word in one style.
    let part: Unit[] = [];
    const flush = () => {
      if (part.length) width += this.partWidth(part);
      part = [];
    };
    for (const piece of line.pieces) {
      for (const u of piece.units) {
        if (left-- > 0) continue;
        const space = u.text === " ";
        const last = part[part.length - 1];
        const ends = word < 0 && last && /[-\u2010\u2013\u2014]/.test(last.text) && LETTER.test(u.text);
        if (space || ends || (last && last.style !== u.style)) flush();
        if (word < 0 && (space || ends)) word = width;
        if (space) {
          const own = this.space(u.style);
          width += own;
          spaces += own;
        } else part.push(u);
        characters += u.text.length;
      }
      flush();
      if (left > 0) left--; // the tab after a mark
    }
    const style = line.pieces[line.pieces.length - 1]?.units.at(-1)?.style;
    return { width, characters, spaces, word: word < 0 ? width : word, space: style ? this.space(style) : 0 };
  }

  private space(style: TextStyle): number {
    return (docFont(style.font).space * this.width(style).scale * halfPoints(style.size)) / 200 + style.tracking;
  }

  /** Width of letters in Word: measured with the look-alike font, or else taken from the PDF. */
  private partWidth(part: Unit[]): number {
    const { style } = part[0];
    const { scale, ratio } = this.width(style);
    const text = part.map((u) => u.text).join("");
    if (!style.script && !COMPLEX.test(text)) {
      const id = `${this.id(style)}|${text}`;
      let own = this.measured.get(id);
      if (own === undefined) this.measured.set(id, (own = this.ruler.width(text, docFont(style.font).look, style.font.bold, style.font.italic)));
      if (own !== null) return (own * scale * halfPoints(style.size)) / 200 + style.tracking * text.length;
    }
    return part.reduce((sum, u) => sum + Math.max(0, u.x1 - u.x0) * ratio, 0);
  }

  properties(style: TextStyle, options: { size: number; rtl: boolean }): string {
    const font = docFont(style.font);
    const { scale } = this.width(style);
    const size = halfPoints(style.script ? options.size : style.size);
    const spacing = Math.round(style.tracking * 20) + (style.fit ?? 0);
    const parts: string[] = [];
    if (font.name !== this.base.font.name) parts.push(`<w:rFonts w:ascii="${escapeXml(font.name)}" w:hAnsi="${escapeXml(font.name)}" w:eastAsia="${escapeXml(font.name)}" w:cs="${escapeXml(font.name)}"/>`);
    if (style.font.bold) parts.push("<w:b/><w:bCs/>");
    if (style.font.italic) parts.push("<w:i/><w:iCs/>");
    if (style.strike) parts.push("<w:strike/>");
    if (style.color !== this.base.color) parts.push(`<w:color w:val="${style.color.slice(1).toUpperCase()}"/>`);
    if (spacing) parts.push(`<w:spacing w:val="${spacing}"/>`);
    if (scale !== 100) parts.push(`<w:w w:val="${scale}"/>`);
    if (size !== this.base.size) parts.push(`<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`);
    if (style.underline) parts.push('<w:u w:val="single"/>');
    if (style.highlight) parts.push(`<w:shd w:val="clear" w:color="auto" w:fill="${style.highlight.slice(1).toUpperCase()}"/>`);
    if (style.script) parts.push(`<w:vertAlign w:val="${style.script === "super" ? "superscript" : "subscript"}"/>`);
    if (options.rtl) parts.push("<w:rtl/>");
    return parts.length ? `<w:rPr>${parts.join("")}</w:rPr>` : "";
  }

  private content(text: string, fontName: string): string {
    let out = "";
    let plain = "";
    const flush = () => {
      if (plain) out += `<w:t${/^\s|\s$|\s{2}/.test(plain) ? ' xml:space="preserve"' : ""}>${escapeXml(plain)}</w:t>`;
      plain = "";
    };
    for (const ch of text) {
      if (ch === "\t") {
        flush();
        out += "<w:tab/>";
      } else if (ch === "\n") {
        flush();
        out += "<w:br/>";
      } else if (ch === SOFT_HYPHEN) {
        flush();
        out += "<w:softHyphen/>";
      } else if (ch === PAGE_FIELD || ch === PAGES_FIELD) {
        flush();
        out += `<w:fldChar w:fldCharType="begin"/><w:instrText xml:space="preserve"> ${ch === PAGE_FIELD ? "PAGE" : "NUMPAGES"} </w:instrText><w:fldChar w:fldCharType="separate"/><w:t>1</w:t><w:fldChar w:fldCharType="end"/>`;
      } else if (ch >= "\uf000" && ch <= "\uf0ff") {
        flush();
        out += `<w:sym w:font="${/wingdings|webdings/i.test(fontName) ? fontName.match(/wingdings ?[23]?|webdings/i)![0] : "Symbol"}" w:char="${ch.charCodeAt(0).toString(16).toUpperCase()}"/>`;
      } else plain += ch;
    }
    flush();
    return out;
  }

  /** `<w:r>` elements. `link` returns the relationship id of an address. */
  runs(units: Unit[], options: { size: number }, link: (url: string) => string): string {
    let out = "";
    let previous = "";
    for (const run of toRuns(units)) {
      let xml = "";
      for (const part of run.text.split(RTL_SPLIT)) {
        if (!part) continue;
        const rtl = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/.test(part);
        const start = `<w:r>${this.properties(run.style, { ...options, rtl })}`;
        const content = this.content(part, run.style.font.name);
        // Runs that look the same become one.
        if (start === previous && !run.style.link && !xml && out.endsWith("</w:r>")) out = `${out.slice(0, -"</w:r>".length)}${content}</w:r>`;
        else xml += `${start}${content}</w:r>`;
        previous = run.style.link ? "" : start;
      }
      out += run.style.link ? `<w:hyperlink r:id="${link(run.style.link)}">${xml}</w:hyperlink>` : xml;
    }
    return out;
  }
}

export function buildVocabulary(paragraphs: Paragraph[]): Vocabulary {
  const words: Vocabulary = new Set();
  for (const p of paragraphs) {
    for (const l of p.lines) {
      for (const piece of l.pieces) {
        for (const [word] of piece.text.toLowerCase().matchAll(/[\p{L}\p{M}'\u2019]+(?:-[\p{L}\p{M}'\u2019]+)*/gu)) {
          words.add(word);
          const parts = word.split("-");
          for (let i = 1; i < parts.length; i++) words.add(`${parts[i - 1]}-${parts[i]}`);
        }
      }
    }
  }
  return words;
}
