/**
 * Writes the pages of a PDF as a Word document. Running text becomes paragraphs that flow, with real
 * lists, tables, columns, headings and links, spaced so every page keeps its content. Slides and
 * forms become a picture of the page with editable text boxes on top.
 */
import type { EncodedImage } from "./draw-part";
import { docFont, type DocFont } from "./doc-fonts";
import { OfficePackage } from "./office-package";
import type { Box } from "./page-content";
import { isRunning, type Block, type Columns, type Figure, type Line, type ListMark, type Paragraph, type RuleLine, type Table, type TableCell } from "./page-layout";
import { paragraphsOf, type PdfPage } from "./read-pages";
import type { Edge } from "./ruled-tables";
import type { Unit } from "./text-pieces";
import { findRunningText, type RunningText } from "./running-text";
import { groupTexts } from "./text-groups";
import { buildVocabulary, escapeXml, halfPoints, lineJoint, markPieces, paragraphUnits, WordFonts, type LineFit, type Measure, type Vocabulary } from "./word-text";

const tw = (points: number) => Math.round(points * 20);
const emu = (points: number) => Math.round(points * 12700);

/** One `<w:p>`, kept open so later content can add to it. */
interface Item {
  kind: "p";
  style?: string;
  pageBreak?: boolean;
  before: number;
  after: number;
  /** Line height: 240ths of the natural height, or twentieths of a point when exact. */
  line: number;
  exact: boolean;
  start: number;
  end: number;
  /** First line, relative to `start`. */
  first: number;
  align?: string;
  rtl?: boolean;
  tabs?: string;
  list?: number;
  border?: string;
  shade?: string;
  /** Section that ends with this paragraph. */
  section?: string;
  /** Text size of the paragraph mark, in half points. */
  mark?: number;
  runs: string;
}
interface Raw {
  kind: "raw";
  xml: string;
}
type Content = Item | Raw;

/** A line and what follows it in the paragraph. */
interface FitLine extends Measure {
  joint: ReturnType<typeof lineJoint>;
  /** Width of the word that must stay on the next line, and the room between. */
  next?: number;
  gap: number;
}

/** The area content is laid out in. */
interface Frame {
  left: number;
  right: number;
  /** Bottom of a table cell; content must not grow past it. */
  bottom?: number;
}

const DIMENSIONS = (font: DocFont, size: number) => ({ line: font.lineHeight * size, ascent: font.ascent * size });

function paragraphXml(p: Item): string {
  const props: string[] = [];
  if (p.style) props.push(`<w:pStyle w:val="${p.style}"/>`);
  if (p.pageBreak) props.push("<w:pageBreakBefore/>");
  if (p.list) props.push(`<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${p.list}"/></w:numPr>`);
  if (p.border) props.push(`<w:pBdr>${p.border}</w:pBdr>`);
  if (p.shade) props.push(`<w:shd w:val="clear" w:color="auto" w:fill="${p.shade}"/>`);
  if (p.tabs) props.push(`<w:tabs>${p.tabs}</w:tabs>`);
  if (p.rtl) props.push("<w:bidi/>");
  const spacing = [p.before ? `w:before="${p.before}"` : "", p.after ? `w:after="${p.after}"` : "", p.exact || p.line !== 240 ? `w:line="${p.line}" w:lineRule="${p.exact ? "exact" : "auto"}"` : ""].filter(Boolean);
  if (spacing.length) props.push(`<w:spacing ${spacing.join(" ")}/>`);
  if (p.start || p.end || p.first) props.push(`<w:ind${p.start || p.list ? ` w:left="${p.start}"` : ""}${p.end ? ` w:right="${p.end}"` : ""}${p.first < 0 ? ` w:hanging="${-p.first}"` : p.first ? ` w:firstLine="${p.first}"` : p.list ? ' w:firstLine="0"' : ""}/>`);
  if (p.align) props.push(`<w:jc w:val="${p.align}"/>`);
  if (p.mark) props.push(`<w:rPr><w:sz w:val="${p.mark}"/><w:szCs w:val="${p.mark}"/></w:rPr>`);
  if (p.section) props.push(p.section);
  return `<w:p>${props.length ? `<w:pPr>${props.join("")}</w:pPr>` : ""}${p.runs}</w:p>`;
}

/** An empty paragraph of an exact height, to make room or carry something. */
const spacer = (height: number, extra: Partial<Item> = {}): Item => ({ kind: "p", before: 0, after: 0, line: Math.max(1, Math.min(31680, Math.round(height))), exact: true, start: 0, end: 0, first: 0, mark: 2, runs: "", ...extra });

const edgeXml = (side: string, edge: Edge | undefined) =>
  edge ? `<w:${side} w:val="${edge.dashed ? "dashed" : "single"}" w:sz="${Math.max(2, Math.min(96, Math.round(edge.width * 8)))}" w:space="0" w:color="${edge.color.slice(1).toUpperCase()}"/>` : "";

/** Lays blocks out below each other and keeps track of where Word will put them. */
class Flow {
  items: Content[] = [];
  /** Height reached, in twentieths of a point from the top of the page. */
  y: number;
  /** Things placed on the page itself, waiting for a paragraph to hang on. */
  anchors: string[] = [];
  pageBreak = false;

  constructor(private readonly doc: WordDocument, private readonly page: PdfPage, readonly frame: Frame, top: number, private readonly inBox = false) {
    this.y = tw(top);
  }

  private last(): Item | null {
    const item = this.items[this.items.length - 1];
    return item?.kind === "p" ? item : null;
  }

  push(item: Item) {
    // Apps disagree about space above the first paragraph of a page.
    if (this.pageBreak && item.before > 50) {
      const { before } = item;
      item.before = 0;
      this.push(spacer(before));
    }
    if (this.pageBreak) item.pageBreak = true;
    this.pageBreak = false;
    if (this.anchors.length) item.runs = this.anchors.splice(0).join("") + item.runs;
    this.items.push(item);
  }

  /** Moves down to `target` before something that has no spacing of its own. */
  private gap(target: number, needsParagraph = false) {
    const room = tw(target) - this.y;
    const last = this.last();
    if (last && !this.pageBreak && !needsParagraph) {
      if (room > 0) {
        last.after += room;
        this.y += room;
      }
      return;
    }
    const height = Math.max(20, room);
    this.push(spacer(height));
    this.y += height;
  }

  add(blocks: Block[]) {
    const sorted = blocks;
    sorted.forEach((block, i) => {
      const next = sorted.slice(i + 1).find((b) => b.top > block.top + 1);
      if (block.kind === "text") this.text(block, next?.kind === "text" ? next.lines[0].y - next.size * 0.8 : next?.top);
      else if (block.kind === "table") this.table(block);
      else if (block.kind === "rule") this.rule(block);
      else if (block.kind === "columns") this.sideBySide(block);
      else {
        // Pictures next to each other: the first takes the room, the others hang beside it.
        const beside = sorted.slice(0, i).some((b) => b.kind === "figure" && Math.min(b.bottom, block.bottom) - Math.max(b.top, block.top) > Math.min(b.bottom - b.top, block.bottom - block.top) * 0.5);
        this.figure(block, beside);
      }
    });
  }

  private text(p: Paragraph, below: number | undefined) {
    const { fonts, vocabulary } = this.doc;
    const { frame } = this;
    const heading = this.inBox ? undefined : this.doc.headings.get(p);
    const mark = p.list && !heading ? p.list : undefined;
    const lineMark = mark ? markPieces(p.lines[0], mark) : { pieces: 0, units: 0 };
    let units = paragraphUnits(p, vocabulary, lineMark.units);
    if (!units.length) units = paragraphUnits(p, vocabulary);

    // Line height.
    const styles = units.filter((u) => u.text.trim() && !u.style.script).map((u) => u.style);
    const lead = styles[0] ?? units[0].style;
    let tallest = { line: 0, ascent: 0 };
    let certain = true;
    for (const s of new Set(styles.length ? styles : [lead])) {
      const font = docFont(s.font);
      if (font.fallback) certain = false;
      const own = DIMENSIONS(font, halfPoints(s.size) / 2);
      if (own.line > tallest.line) tallest = own;
    }
    const count = p.lines.length;
    const pitch = count > 1 ? (p.lines[count - 1].y - p.lines[0].y) / (count - 1) : p.leading;
    let line = Math.round((pitch / tallest.line) * 240);
    let exact = count > 1 && (!certain || line < 226);
    if (count === 1) line = 240;
    let height = exact ? tw(pitch) : (tallest.line * 20 * line) / 240;
    let ascent = exact ? tw(pitch) * 0.8 : tallest.ascent * 20;
    let top = p.lines[0].y * 20 - ascent;
    const limit = Math.min(below ?? Infinity, frame.bottom ?? Infinity) * 20;
    const start = Math.max(top, this.y);
    if (start + height * count > limit + 6 && limit > start) {
      // Not enough room for ordinary line spacing.
      const largest = Math.max(...(styles.length ? styles : [lead]).map((s) => s.size));
      const tight = Math.max(largest * 20, count > 1 ? tw(pitch) * 0.95 : 0, (limit - start) / count);
      if (tight < height) {
        exact = true;
        height = Math.floor(tight);
        ascent = height * 0.8;
        top = p.lines[0].y * 20 - ascent;
      }
    }
    if (exact) line = height = Math.round(height);

    const before = Math.max(0, Math.round(top - this.y));
    const item: Item = { kind: "p", before, after: 0, line, exact, start: 0, end: 0, first: 0, runs: "", rtl: p.rtl || undefined };
    this.y += before + Math.round(height * count);

    // Indents and alignment. In right-to-left paragraphs the start is on the right.
    const x0 = Math.min(...p.lines.map((l) => l.x0));
    const x1 = Math.max(...p.lines.map((l) => l.x1));
    const width = frame.right - frame.left;
    if (p.align === "center") {
      item.align = "center";
      const middle = (x0 + x1) / 2;
      const offset = middle - (frame.left + frame.right) / 2;
      const { least, most } = this.reach(this.measure(p, 0));
      let whole = Math.min(middle - frame.left, frame.right - middle) * 2;
      if (whole > most) whole = least + Math.min((most - least) * 0.6, p.size * 3);
      whole = Math.max(whole, least + 1);
      if (whole < width - 3 || Math.abs(offset) > 1.5) {
        item.start = tw(middle - whole / 2 - frame.left);
        item.end = tw(frame.right - middle - whole / 2);
      }
    } else if (p.rtl) {
      const left = p.align === "justify" ? x0 : frame.left;
      if (p.align === "justify") item.align = "both";
      else if (p.align === "left") item.align = "right";
      const right = count > 1 ? Math.max(...p.lines.slice(1).map((l) => l.x1)) : p.lines[0].x1;
      if (p.align !== "left") {
        item.start = tw(frame.right - right);
        item.first = tw(right - p.lines[0].x1);
      } else item.end = tw(p.lines[0].x0 - frame.left);
      if (p.align !== "left") item.end = tw(left - frame.left);
    } else if (p.align === "right") {
      item.align = "right";
      item.end = tw(frame.right - x1);
    } else {
      if (p.align === "justify") {
        item.align = "both";
        item.end = tw(frame.right - x1);
      }
      item.start = tw(p.left - frame.left);
      item.first = tw(p.lines[0].x0 - p.left);
    }
    // Rounding noise.
    if (Math.abs(item.start) < 8) item.start = 0;
    if (Math.abs(item.end) < 8) item.end = 0;
    if (Math.abs(item.first) < 8) item.first = 0;

    if (mark && lineMark.units) {
      item.list = this.doc.listFor(mark, lead, p);
      const body = p.body ?? p.left;
      if (p.rtl) {
        item.start = tw(frame.right - body);
        item.first = -tw(p.lines[0].x1 - body);
      } else {
        item.start = tw(p.left - frame.left);
        item.first = tw(p.lines[0].x0 - p.left);
        if (Math.abs(body - p.left) > 2) item.tabs = `<w:tab w:val="left" w:pos="${tw(body - frame.left)}"/>`;
      }
    }
    if (p.tabs.length && !item.tabs) {
      const stops = p.tabs
        .map((t) => ({ ...t, at: p.rtl ? tw(frame.right - t.x) : tw(Math.min(t.x, Math.max(frame.right, x1)) - frame.left) }))
        .sort((a, b) => a.at - b.at)
        .filter((t, i, all) => t.at > 0 && (!i || t.at > all[i - 1].at));
      item.tabs = stops.map((t) => `<w:tab w:val="${t.align}"${t.leader ? ' w:leader="dot"' : ""} w:pos="${t.at}"/>`).join("");
      if (p.tabs[p.tabs.length - 1].leader && p.tabs.length === p.lines[0].pieces.length) units.push({ ...units[units.length - 1], text: "\t" });
    }

    const fits = this.fit(p, item, lineMark.units);
    if (fits.some((f) => f.change || f.cut)) units = paragraphUnits(p, vocabulary, lineMark.units, fits);
    item.runs = fonts.runs(units, { size: p.size }, this.doc.link);
    if (heading) item.style = `Heading${heading}`;
    this.push(item);
  }

  /** The lines as Word will set them, with what it takes to move the next word up: its width and the gap before it. */
  private measure(p: Paragraph, skip: number, first = 0): FitLine[] {
    const lines = p.lines.map((line, i) => this.doc.fonts.natural(line, i ? 0 : skip));
    const text = (line: Line) => line.pieces.map((piece) => piece.text).join(" ");
    const linkOf = (line: Line, end: 0 | -1) => line.pieces.at(end)?.units.at(end)?.style.link;
    return p.lines.map((line, i) => {
      const own = lines[i];
      const next = lines[i + 1];
      const joint = next ? lineJoint(text(p.lines[i]), text(p.lines[i + 1]), this.doc.vocabulary, linkOf(line, -1) === linkOf(p.lines[i + 1], 0) ? linkOf(line, -1) : undefined) : "space";
      return { ...own, width: own.width + (i ? 0 : first), next: next?.word, gap: joint === "space" ? own.space : joint === "hyphen" ? -p.size * 0.33 : 0, joint };
    });
  }

  /** The narrowest width that keeps every line whole, and the widest that keeps the next word off it. */
  private reach(lines: FitLine[]): { least: number; most: number } {
    return {
      least: Math.max(0, ...lines.map((l) => l.width)),
      most: Math.min(Infinity, ...lines.map((l) => (l.next === undefined ? Infinity : l.width + l.gap + l.next))),
    };
  }

  /** Sets the end of the lines, and what else it takes, so they break where they did in the PDF. */
  private fit(p: Paragraph, item: Item, skip: number): LineFit[] {
    if (p.tabs.length) return [];
    const { frame } = this;
    const width = frame.right - frame.left;
    const lines = this.measure(p, skip, skip ? 0 : item.first / 20);
    const { least, most } = this.reach(lines);
    const single = lines.length === 1;
    // Lines that end early on purpose keep their break; lines that are a little too long get closer letters.
    const settle = (room: number) =>
      lines.map((l) => ({
        change: l.width > room ? -Math.min(14, Math.ceil(((l.width - room) / l.characters) * 20)) : 0,
        cut: l.joint === "space" && l.next !== undefined && l.width + l.gap + l.next < room + 0.6,
      }));
    const room = width - (item.start + item.end) / 20;
    if (p.align === "center") return settle(room);
    if (p.align === "right" && !p.rtl) {
      if (least + 0.3 > room) item.start = tw(room - least - 0.5);
      return settle(Math.max(room, least));
    }
    if (p.align === "justify") return this.justify(p, item, room, lines);
    let target = room;
    if (!single && room > most - 0.6) target = least + Math.max(1.2, Math.min((most - least) * 0.6, p.size * 1.5));
    else if (room < least + 1) target = Math.min(least + 1, room + 4);
    if (target !== room) item.end += tw(room - target);
    return settle(target);
  }

  /**
   * Word shrinks spaces by up to a quarter when that lets one more word into a justified line. Finds the
   * smallest change in letter spacing that keeps each line as it is.
   */
  private justify(p: Paragraph, item: Item, room: number, lines: FitLine[]): LineFit[] {
    let best = { cost: Infinity, nudge: 0, fits: [] as LineFit[] };
    for (const nudge of [0, 0.5, -0.5, 1, -1]) {
      const wide = room + nudge;
      let cost = Math.abs(nudge) * 3;
      const fits = lines.map((l, i): LineFit => {
        const last = i === lines.length - 1;
        // Most the letters may be apart so the line still fits, least so the next word doesn't.
        // Spaces don't shrink for part of a word.
        const loose = ((wide + (last || l.joint === "hyphen" ? 0 : l.spaces * 0.2) - l.width) / l.characters) * 20;
        const tight = l.next === undefined ? -Infinity : ((wide + 0.3 - l.gap - l.next + (l.spaces + Math.max(0, l.gap)) * 0.26 - l.width) / l.characters) * 20;
        let change = 0;
        if (tight > 0) change = Math.min(Math.ceil(tight), Math.max(0, Math.floor(loose)));
        else if (loose < 0) change = Math.floor(loose);
        change = Math.max(-14, Math.min(18, change));
        cost += Math.abs(change) + (change > loose || change < tight ? 40 : 0);
        return { change };
      });
      if (cost < best.cost) best = { cost, nudge, fits };
    }
    item.end -= tw(best.nudge);
    return best.fits;
  }

  private rule(r: RuleLine) {
    const { frame } = this;
    const size = Math.max(2, Math.min(96, Math.round(r.width * 8)));
    const top = tw(r.y - r.width / 2) - 20;
    const before = Math.max(0, top - this.y);
    this.push(spacer(20, {
      before, start: tw(r.x0 - frame.left), end: tw(frame.right - r.x1),
      border: `<w:bottom w:val="single" w:sz="${size}" w:space="0" w:color="${r.color.slice(1).toUpperCase()}"/>`,
    }));
    this.y += before + 20 + Math.round(size * 2.5);
  }

  private figure(f: Figure, beside: boolean) {
    const image = this.page.images.get(f);
    if (!image) return;
    if (beside || f.box.height < 9 || f.box.width < 9 || (this.frame.bottom !== undefined && f.box.width > this.frame.right - this.frame.left + 4)) {
      this.anchors.push(this.doc.anchoredPicture(image, f.box, false));
      return;
    }
    const { frame } = this;
    const width = frame.right - frame.left;
    const middle = f.box.x + f.box.width / 2 - (frame.left + frame.right) / 2;
    const centered = Math.abs(middle) < Math.max(3, width * 0.015) && f.box.width < width * 0.97;
    const before = Math.max(0, tw(f.box.y) - this.y);
    this.push({
      kind: "p", before, after: 0, line: 240, exact: false, first: 0, mark: 2, align: centered ? "center" : undefined,
      start: centered ? 0 : tw(f.box.x - frame.left), end: Math.min(0, tw(frame.right - f.box.x - f.box.width)), runs: this.doc.inlinePicture(image, f.box),
    });
    this.y += before + tw(f.box.height) + 8;
  }

  private table(t: Table) {
    this.gap(t.ys[0], !this.last() || this.pageBreak);
    this.items.push({ kind: "raw", xml: this.doc.tableXml(t, this.frame, this.page) });
    this.y += t.ys.slice(1).reduce((sum, y, i) => sum + tw(y - t.ys[i]), 0);
  }

  /** Short blocks next to each other, as a table without lines. */
  private sideBySide(c: Columns) {
    const bounds = c.columns.map((column) => column.x0);
    const end = Math.max(this.frame.right, c.columns[c.columns.length - 1].x1);
    const table: Table = {
      kind: "table", xs: [...bounds, end], ys: [c.top, c.bottom], ruled: false, top: c.top, bottom: c.bottom,
      box: { x: bounds[0], y: c.top, width: end - bounds[0], height: c.bottom - c.top },
      cells: c.columns.map((column, i) => ({ row: 0, col: i, rowSpan: 1, colSpan: 1, blocks: column.blocks, borders: {}, box: { x: bounds[i], y: c.top, width: (bounds[i + 1] ?? end) - bounds[i], height: c.bottom - c.top } })),
    };
    this.table(table);
  }

  /** The last paragraph, for section settings. Tables can't hold them. */
  closing(): Item {
    if (this.anchors.length || this.pageBreak || !this.last() || this.last()!.section) this.push(spacer(20));
    return this.last()!;
  }

  xml(): string {
    if (this.anchors.length || !this.last()) this.push(spacer(20));
    return this.items.map((i) => (i.kind === "raw" ? i.xml : paragraphXml(i))).join("");
  }
}

const FORMATS: Record<ListMark["kind"], string> = { bullet: "bullet", decimal: "decimal", lowerLetter: "lowerLetter", upperLetter: "upperLetter", lowerRoman: "lowerRoman", upperRoman: "upperRoman" };

const NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing" mc:Ignorable="wp14"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

interface Margins {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

class WordDocument {
  fonts = new WordFonts();
  vocabulary: Vocabulary = new Set();
  headings = new Map<Paragraph, number>();
  private relations: string[] = [];
  private links = new Map<string, string>();
  private media: { name: string; image: EncodedImage }[] = [];
  private pictures = new Map<EncodedImage, string>();
  private headerParts: { name: string; xml: string; type: "header" | "footer" }[] = [];
  private abstracts = new Map<string, { id: number; xml: string }>();
  private lists: { abstract: number; start?: number }[] = [];
  private running = new Map<string, { id: number; value: number; bottom: number }>();
  private drawings = 0;

  private relation(type: string, target: string, external = false): string {
    const id = `rId${this.relations.length + 10}`;
    this.relations.push(`<Relationship Id="${id}" Type="${REL}/${type}" Target="${escapeXml(target)}"${external ? ' TargetMode="External"' : ""}/>`);
    return id;
  }

  link = (url: string): string => {
    let id = this.links.get(url);
    if (!id) this.links.set(url, (id = this.relation("hyperlink", url, true)));
    return id;
  };

  private pictureId(image: EncodedImage): string {
    let id = this.pictures.get(image);
    if (!id) {
      const name = `image${this.media.length + 1}.${image.type === "jpeg" ? "jpg" : "png"}`;
      this.media.push({ name, image });
      this.pictures.set(image, (id = this.relation("image", `media/${name}`)));
    }
    return id;
  }

  private graphic(image: EncodedImage, box: Box): string {
    const id = ++this.drawings;
    return `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="Picture ${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${this.pictureId(image)}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(box.width)}" cy="${emu(box.height)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`;
  }

  inlinePicture(image: EncodedImage, box: Box): string {
    const graphic = this.graphic(image, box);
    return `<w:r><w:rPr><w:sz w:val="2"/></w:rPr><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${emu(box.width)}" cy="${emu(box.height)}"/><wp:docPr id="${this.drawings}" name="Picture ${this.drawings}"/><wp:cNvGraphicFramePr/>${graphic}</wp:inline></w:drawing></w:r>`;
  }

  private anchor(box: Box, behind: boolean, order: number, graphic: string, name: string): string {
    return `<wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${order}" behindDoc="${behind ? 1 : 0}" locked="0" layoutInCell="0" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>${emu(box.x)}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>${emu(box.y)}</wp:posOffset></wp:positionV><wp:extent cx="${emu(box.width)}" cy="${emu(box.height)}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="${this.drawings}" name="${name} ${this.drawings}"/><wp:cNvGraphicFramePr/>${graphic}</wp:anchor>`;
  }

  anchoredPicture(image: EncodedImage, box: Box, behind: boolean): string {
    const graphic = this.graphic(image, box);
    return `<w:r><w:drawing>${this.anchor(box, behind, behind ? this.drawings : 1000 + this.drawings, graphic, "Picture")}</w:drawing></w:r>`;
  }

  textBox(box: Box, content: string, turn = 0, wrap = true): string {
    const id = ++this.drawings;
    const vertical = turn === 270 || turn === -90 ? ' vert="vert270"' : turn === 90 ? ' vert="vert"' : "";
    const rotation = !vertical && turn ? ` rot="${Math.round((((turn % 360) + 360) % 360) * 60000)}"` : "";
    const shape = `<a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr><a:xfrm${rotation}><a:off x="0" y="0"/><a:ext cx="${emu(box.width)}" cy="${emu(box.height)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></wps:spPr><wps:txbx><w:txbxContent>${content}</w:txbxContent></wps:txbx><wps:bodyPr${vertical} wrap="${wrap ? "square" : "none"}" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:noAutofit/></wps:bodyPr></wps:wsp></a:graphicData></a:graphic>`;
    return `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing>${this.anchor(box, false, 5000 + id, shape, "Text Box")}</w:drawing></mc:Choice></mc:AlternateContent></w:r>`;
  }

  /** The numbering to use: goes on with the list above when the number does. */
  listFor(mark: ListMark, style: Unit["style"], p: Paragraph): number {
    const size = halfPoints(p.size);
    const font = docFont(style.font).name;
    const symbol = mark.kind === "bullet" ? mark.text : mark.pattern;
    const [markUnit] = p.lines[0].pieces[0].units;
    const color = markUnit.style.color;
    const bold = markUnit.style.font.bold;
    const look = `${mark.kind}|${symbol}|${font}|${size}|${color}|${bold}`;
    let abstract = this.abstracts.get(look);
    if (!abstract) {
      const id = this.abstracts.size + 1;
      const bullet = mark.kind === "bullet";
      const character = bullet && /[\uf000-\uf0ff]/.test(symbol) ? "\u2022" : symbol;
      const text = bullet ? character : mark.pattern.replace("%", "%1");
      const run = `<w:rPr>${bullet ? '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial" w:hint="default"/>' : ""}${bold ? "<w:b/><w:bCs/>" : "<w:b w:val=\"0\"/><w:bCs w:val=\"0\"/>"}<w:i w:val="0"/><w:iCs w:val="0"/><w:color w:val="${color.slice(1).toUpperCase()}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr>`;
      abstract = { id, xml: `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${FORMATS[mark.kind]}"/><w:lvlText w:val="${escapeXml(text)}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="360" w:hanging="360"/></w:pPr>${run}</w:lvl></w:abstractNum>` };
      this.abstracts.set(look, abstract);
    }
    const key = `${look}|${Math.round((p.rtl ? p.lines[0].x1 : p.lines[0].x0) / 6)}`;
    const before = this.running.get(key);
    if (mark.kind === "bullet") {
      if (before) return before.id;
      this.lists.push({ abstract: abstract.id });
      this.running.set(key, { id: this.lists.length, value: 0, bottom: 0 });
      return this.lists.length;
    }
    if (before && before.value + 1 === mark.value) {
      before.value = mark.value;
      return before.id;
    }
    this.lists.push({ abstract: abstract.id, start: mark.value });
    this.running.set(key, { id: this.lists.length, value: mark.value, bottom: 0 });
    return this.lists.length;
  }

  tableXml(t: Table, frame: Frame, page: PdfPage): string {
    const columns = t.xs.length - 1;
    const rows = t.ys.length - 1;
    // The usual distance between cell borders and text becomes the table's cell margin.
    const insets = { left: [] as number[], right: [] as number[] };
    for (const c of t.cells) {
      for (const b of c.blocks) {
        if (b.kind !== "text") continue;
        const x0 = Math.min(...b.lines.map((l) => l.x0));
        const x1 = Math.max(...b.lines.map((l) => l.x1));
        if (b.align === "left" || b.align === "justify") insets.left.push(x0 - c.box.x);
        if (b.align === "right" || b.align === "justify") insets.right.push(c.box.x + c.box.width - x1);
      }
    }
    const inset = (values: number[]) => (values.length ? Math.max(0, Math.min(7.2, Math.floor(Math.min(...values) * 10) / 10)) : 0);
    const left = inset(insets.left);
    const right = inset(insets.right.length ? insets.right : insets.left.map((v) => Math.min(v, 5.4)));

    const grid: (TableCell | "covered" | null)[][] = Array.from({ length: rows }, () => Array(columns).fill(null));
    for (const c of t.cells) for (let r = c.row; r < c.row + c.rowSpan && r < rows; r++) for (let k = c.col; k < c.col + c.colSpan && k < columns; k++) grid[r][k] = r === c.row && k === c.col ? c : "covered";
    const widths = t.xs.slice(1).map((x, i) => tw(x) - tw(t.xs[i]));
    let xml = `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/>${tw(t.xs[0] - frame.left) ? `<w:tblInd w:w="${tw(t.xs[0] - frame.left)}" w:type="dxa"/>` : ""}<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="${tw(left)}" w:type="dxa"/><w:right w:w="${tw(right)}" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>`;
    for (let r = 0; r < rows; r++) {
      const height = tw(t.ys[r + 1]) - tw(t.ys[r]);
      xml += `<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="${Math.max(1, height)}" w:hRule="atLeast"/></w:trPr>`;
      for (let k = 0; k < columns; ) {
        const own = grid[r][k];
        if (own === null || own === "covered") {
          // Part of a cell that started higher up, or a hole in the table.
          const host = own ? t.cells.find((c) => c.row < r && r < c.row + c.rowSpan && c.col === k) : undefined;
          const span = host?.colSpan ?? 1;
          xml += this.cellXml(host ?? null, host ? "continue" : null, widths.slice(k, k + span).reduce((a, b) => a + b, 0), span, height, { left, right }, page);
          k += span;
          continue;
        }
        xml += this.cellXml(own, own.rowSpan > 1 ? "restart" : null, widths.slice(k, k + own.colSpan).reduce((a, b) => a + b, 0), own.colSpan, height, { left, right }, page);
        k += own.colSpan;
      }
      xml += "</w:tr>";
    }
    return `${xml}</w:tbl>`;
  }

  private cellXml(cell: TableCell | null, merge: "restart" | "continue" | null, width: number, span: number, rowHeight: number, inset: { left: number; right: number }, page: PdfPage): string {
    const props = [`<w:tcW w:w="${width}" w:type="dxa"/>`];
    if (span > 1) props.push(`<w:gridSpan w:val="${span}"/>`);
    if (merge) props.push(`<w:vMerge${merge === "restart" ? ' w:val="restart"' : ""}/>`);
    if (cell) {
      const b = cell.borders;
      const borders = edgeXml("top", b.top) + edgeXml("left", b.left) + edgeXml("bottom", b.bottom) + edgeXml("right", b.right);
      if (borders) props.push(`<w:tcBorders>${borders}</w:tcBorders>`);
      if (cell.shade) props.push(`<w:shd w:val="clear" w:color="auto" w:fill="${cell.shade.slice(1).toUpperCase()}"/>`);
      // Text that needs the room the cell margins take gets it.
      const need = Math.max(0, ...cell.blocks.map((b) => (b.kind === "text" && !b.tabs.length ? Math.max(...b.lines.map((l) => this.fonts.natural(l).width)) + 1.2 : 0)));
      const missing = need - (cell.box.width - inset.left - inset.right);
      if (missing > 0) {
        const centered = cell.blocks.every((b) => b.kind !== "text" || b.align === "center");
        const right = Math.max(0, inset.right - (centered ? missing / 2 : missing));
        const left = Math.max(0, inset.left - (centered ? missing / 2 : missing - (inset.right - right)));
        inset = { left, right };
        props.push(`<w:tcMar><w:left w:w="${tw(left)}" w:type="dxa"/><w:right w:w="${tw(right)}" w:type="dxa"/></w:tcMar>`);
      }
    }
    const empty = () => paragraphXml(spacer(Math.max(20, Math.min(rowHeight, this.fonts.base.size * 10 * 1.15))));
    if (!cell || merge === "continue" || !cell.blocks.length) return `<w:tc><w:tcPr>${props.join("")}</w:tcPr>${empty()}</w:tc>`;

    const { box } = cell;
    const frame: Frame = { left: box.x + inset.left, right: box.x + box.width - inset.right, bottom: box.y + box.height };
    const top = Math.min(...cell.blocks.map((b) => (b.kind === "text" ? b.lines[0].y - b.size * 0.9 : b.top)));
    const bottom = Math.max(...cell.blocks.map((b) => (b.kind === "text" ? b.lines[b.lines.length - 1].y + b.size * 0.24 : b.bottom)));
    const above = top - box.y;
    const below = box.y + box.height - bottom;
    let start = box.y;
    if (cell.blocks.every((b) => b.kind === "text") && above > 1.5) {
      if (Math.abs(above - below) < Math.max(2.2, box.height * 0.04)) {
        props.push('<w:vAlign w:val="center"/>');
        start = top;
      } else if (above > below * 1.6 + 3) {
        props.push('<w:vAlign w:val="bottom"/>');
        start = top;
      }
    }
    const flow = new Flow(this, page, frame, start);
    flow.add(cell.blocks);
    // Vertically centered text brings its own room.
    const [first] = flow.items;
    if (start !== box.y && first?.kind === "p") first.before = 0;
    return `<w:tc><w:tcPr>${props.join("")}</w:tcPr>${flow.xml()}</w:tc>`;
  }

  /** Text boxes for a page that keeps every text in its place. */
  fixedPage(page: PdfPage): string[] {
    const parts: string[] = [];
    if (page.background) parts.push(this.anchoredPicture(page.background, { x: 0, y: 0, width: page.width, height: page.height }, true));
    if (page.illegible) return parts;
    for (const group of groupTexts(page.layout)) {
      const lines = group.blocks.flatMap((b) => b.lines);
      const size = Math.max(...lines.map((l) => l.size));
      const single = lines.length === 1;
      const slack = single ? Math.max(2, (group.box.width || 1) * 0.05) : 0;
      const align = group.blocks[0].align;
      const box: Box = {
        x: group.box.x - (align === "right" ? slack * 2 : align === "center" ? slack : 0), y: group.box.y - size * 0.3,
        width: group.box.width + slack * 2, height: group.box.height + size * 0.9,
      };
      const flow = new Flow(this, page, { left: box.x, right: box.x + box.width }, box.y, true);
      flow.add(group.blocks);
      parts.push(this.textBox(box, flow.xml(), 0, !single));
    }
    return [...parts, ...this.turnedText(page)];
  }

  /** Text at an angle, such as a stamp in the margin. */
  turnedText(page: PdfPage): string[] {
    return page.layout.turned.flatMap(({ angle, pieces }) =>
      pieces.map((piece) => {
        const line: Line = { pieces: [piece], x0: piece.x0, x1: piece.x1, y: piece.y, size: piece.size };
        const width = (piece.x1 - piece.x0) * 1.04 + 4;
        const height = piece.size * 1.35;
        // Coordinates run along the text: turn the middle of the box back onto the page.
        const turn = (angle * Math.PI) / 180;
        const [u, v] = [(piece.x0 + piece.x1) / 2, piece.y - piece.size * 0.3];
        const x = u * Math.cos(turn) - v * Math.sin(turn);
        const y = u * Math.sin(turn) + v * Math.cos(turn);
        const upright = Math.abs(angle % 180) === 90;
        const [w, h] = upright ? [height, width] : [width, height];
        const units = piece.units;
        const runs = this.fonts.runs(units, { size: line.size }, this.link);
        const item: Item = { kind: "p", before: 0, after: 0, line: 240, exact: false, start: 0, end: 0, first: 0, align: "center", runs };
        return this.textBox({ x: x - w / 2, y: y - h / 2, width: w, height: h }, paragraphXml(item), angle, false);
      })
    );
  }

  addHeader(type: "header" | "footer", xml: string): string {
    const name = `${type}${this.headerParts.length + 1}.xml`;
    this.headerParts.push({ name, type, xml: `${XML}<w:${type === "header" ? "hdr" : "ftr"} ${NS}>${xml}</w:${type === "header" ? "hdr" : "ftr"}>` });
    return this.relation(type, name);
  }

  async save(body: string, evenAndOdd: boolean): Promise<Blob> {
    const zip = new OfficePackage();
    const types = [
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>', '<Default Extension="xml" ContentType="application/xml"/>',
      '<Default Extension="png" ContentType="image/png"/>', '<Default Extension="jpg" ContentType="image/jpeg"/>',
      ...[["document", "document.main"], ["styles", "styles"], ["settings", "settings"], ["fontTable", "fontTable"], ["numbering", "numbering"]].map(([part, type]) => `<Override PartName="/word/${part}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${type}+xml"/>`),
      ...this.headerParts.map((h) => `<Override PartName="/word/${h.name}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${h.type}+xml"/>`),
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
    ];
    zip.file("[Content_Types].xml", `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${types.join("")}</Types>`);
    const relationships = (list: string) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list}</Relationships>`;
    zip.file("_rels/.rels", relationships(`<Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>`));
    const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
    zip.file("docProps/core.xml", `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`);
    const fixed = ["styles", "settings", "fontTable", "numbering"].map((part, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${part}" Target="${part}.xml"/>`).join("");
    const own = fixed + this.relations.join("");
    zip.file("word/_rels/document.xml.rels", relationships(own));
    for (const h of this.headerParts) {
      zip.file(`word/${h.name}`, h.xml);
      zip.file(`word/_rels/${h.name}.rels`, relationships(this.relations.filter((r) => !/\/(header|footer)"/.test(r)).join("")));
    }
    zip.file("word/document.xml", `${XML}<w:document ${NS}><w:body>${body}</w:body></w:document>`);
    zip.file("word/styles.xml", this.styles());
    zip.file("word/settings.xml", `${XML}<w:settings ${NS}><w:zoom w:percent="100"/><w:defaultTabStop w:val="720"/>${evenAndOdd ? "<w:evenAndOddHeaders/>" : ""}<w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`);
    zip.file("word/fontTable.xml", `${XML}<w:fonts ${NS}>${[...this.fonts.used.values()].map((f) => `<w:font w:name="${escapeXml(f.name)}">${f.fallback ? `<w:altName w:val="${escapeXml(f.fallback)}"/>` : ""}<w:family w:val="${f.kind}"/><w:pitch w:val="${f.kind === "modern" ? "fixed" : "variable"}"/></w:font>`).join("")}</w:fonts>`);
    zip.file("word/numbering.xml", `${XML}<w:numbering ${NS}>${[...this.abstracts.values()].map((a) => a.xml).join("")}${this.lists.map((l, i) => `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${l.abstract}"/>${l.start === undefined ? "" : `<w:lvlOverride w:ilvl="0"><w:startOverride w:val="${l.start}"/></w:lvlOverride>`}</w:num>`).join("")}</w:numbering>`);
    for (const { name, image } of this.media) zip.file(`word/media/${name}`, image.bytes);
    return zip.save("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  }

  private styles(): string {
    const { font, size, color } = this.fonts.base;
    const name = escapeXml(font.name);
    const heading = (level: number) => `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:outlineLvl w:val="${level - 1}"/></w:pPr></w:style>`;
    return `${XML}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${name}" w:hAnsi="${name}" w:eastAsia="${name}" w:cs="${name}"/>${color === "#000000" ? "" : `<w:color w:val="${color.slice(1).toUpperCase()}"/>`}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:widowControl w:val="0"/><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>${[1, 2, 3, 4].map(heading).join("")}</w:styles>`;
  }

  /** Larger or bold short lines are headings, by size. */
  findHeadings(pages: PdfPage[]) {
    const body = this.fonts.base.size / 2;
    const candidates: { p: Paragraph; size: number }[] = [];
    for (const page of pages) {
      if (page.fixed || page.ocr) continue;
      const visit = (blocks: Block[]) => {
        blocks.forEach((b) => {
          if (b.kind === "columns") b.columns.forEach((c) => visit(c.blocks));
          if (b.kind !== "text" || b.lines.length > 3 || b.tabs.length) return;
          const text = b.lines.map((l) => l.pieces.map((q) => q.text).join(" ")).join(" ");
          if (text.length > 160 || !/\p{L}{2}/u.test(text)) return;
          const units = b.lines.flatMap((l) => l.pieces.flatMap((q) => q.units)).filter((u) => u.text.trim());
          const bold = units.every((u) => u.style.font.bold);
          if (b.size >= body * 1.14 || (bold && b.size >= body * 0.97 && b.lines.length <= 2 && !/[.,;:]$/.test(text.trim()) && (!b.list || b.list.kind !== "bullet"))) candidates.push({ p: b, size: Math.round(b.size * 2) / 2 + (bold ? 0.25 : 0) });
        });
      };
      visit(page.layout.blocks);
    }
    const levels = [...new Set(candidates.map((c) => c.size))].sort((a, b) => b - a);
    for (const { p, size } of candidates) this.headings.set(p, Math.min(4, levels.indexOf(size) + 1));
  }
}


export async function writeWord(pages: PdfPage[]): Promise<Blob> {
  const doc = new WordDocument();
  const paragraphs = pages.flatMap((p) => paragraphsOf(p.layout));
  doc.vocabulary = buildVocabulary(paragraphs);
  await doc.fonts.prepare(paragraphs.length ? paragraphs : []);
  const running: RunningText = findRunningText(pages);
  doc.findHeadings(pages);

  // Margins: where the content of all pages of one kind starts and ends.
  const sizeOf = (p: PdfPage) => `${Math.round(p.width)}x${Math.round(p.height)} ${running.applies(p)}`;
  const margins = new Map<string, Margins>();
  for (const size of new Set(pages.map(sizeOf))) {
    const own = pages.filter((p) => sizeOf(p) === size);
    const { width, height } = own[0];
    const bounds = own.filter((p) => !p.fixed).flatMap((p) => {
      const blocks = running.body(p);
      if (!blocks.length) return [];
      const spans = blocks.map(spanOf);
      return [{ left: Math.min(...spans.map((s) => s[0])), right: Math.max(...spans.map((s) => s[1])), top: Math.min(...blocks.map((b) => (b.kind === "text" ? b.lines[0].y - b.size * 0.95 : b.top))), bottom: Math.max(...blocks.map((b) => b.bottom)) }];
    });
    if (!bounds.length) {
      margins.set(size, { left: 36, right: 36, top: 36, bottom: 20 });
      continue;
    }
    const left = Math.max(0, Math.min(...bounds.map((b) => b.left)));
    const right = Math.max(0, width - Math.max(...bounds.map((b) => b.right)));
    const top = Math.max(0, Math.min(...bounds.map((b) => b.top)));
    const bottom = height - Math.max(...bounds.map((b) => b.bottom));
    // Room for small differences in line height, so nothing slips to the next page.
    margins.set(size, { left, right: Math.min(right, Math.max(left, 18)), top, bottom: Math.max(10, Math.min(bottom - 28, bottom * 0.6)) });
  }

  const body: string[] = [];
  let open: { flow: Flow; section: string } | null = null;
  const settings = (page: PdfPage, type: "nextPage" | "continuous", columns = "", refs = "") => {
    const m = margins.get(sizeOf(page))!;
    const far = 0.5;
    return `<w:sectPr>${refs}<w:type w:val="${type}"/><w:pgSz w:w="${tw(page.width)}" w:h="${tw(page.height)}"${page.width > page.height ? ' w:orient="landscape"' : ""}/><w:pgMar w:top="${tw(m.top)}" w:right="${tw(m.right)}" w:bottom="${tw(m.bottom)}" w:left="${tw(m.left)}" w:header="${tw(running.headerTop ?? far)}" w:footer="${tw(running.footerBottom ?? far)}" w:gutter="0"/>${refs && running.firstNumber !== undefined && running.applies(page) ? `<w:pgNumType w:start="${running.firstNumber + page.number - 1}"/>` : ""}${columns || '<w:cols w:space="720"/>'}</w:sectPr>`;
  };
  const close = () => {
    if (!open) return;
    open.flow.closing().section = open.section;
    body.push(open.flow.xml());
    open = null;
  };

  const refs = headerReferences(doc, pages, running, (page) => margins.get(sizeOf(page))!);
  let previous: PdfPage | null = null;
  for (const page of pages) {
    const m = margins.get(sizeOf(page))!;
    const frame: Frame = { left: m.left, right: page.width - m.right };
    const ownRefs = !previous || running.applies(page) !== running.applies(previous) ? (running.applies(page) ? refs.on : previous ? refs.off : "") : "";
    const fresh = !previous || sizeOf(previous) !== sizeOf(page) || Boolean(ownRefs);
    if (fresh) close();
    let flow: Flow;
    if (open) {
      flow = (open as { flow: Flow }).flow;
      flow.pageBreak = true;
      flow.y = tw(m.top);
    } else {
      flow = new Flow(doc, page, frame, m.top);
      open = { flow, section: settings(page, "nextPage", "", ownRefs) };
    }
    previous = page;
    if (page.fixed) {
      flow.anchors.push(...doc.fixedPage(page));
      flow.push(spacer(20));
      continue;
    }
    // Pictures behind or beside the text hang on the first paragraph.
    for (const f of page.layout.floats) {
      const image = page.images.get(f);
      if (image) flow.anchors.push(doc.anchoredPicture(image, f.box, true));
    }
    flow.anchors.push(...doc.turnedText(page));

    const pageFlow = new Flow(doc, page, frame, m.top);
    pageFlow.pageBreak = flow.pageBreak;
    pageFlow.anchors = flow.anchors;
    flow.anchors = [];
    flow.pageBreak = false;
    let current = pageFlow;
    const merge = () => {
      flow.items.push(...current.items);
      flow.anchors.push(...current.anchors);
      flow.pageBreak = current.pageBreak;
      flow.y = current.y;
    };
    let plain: Block[] = [];
    const blocks = running.body(page);
    let first = true;
    for (const block of blocks) {
      if (block.kind !== "columns" || !isRunning(block)) {
        plain.push(block);
        continue;
      }
      if (plain.length) current.add(plain);
      const started = first && !plain.length;
      plain = [];
      merge();
      let y = current.y;
      if (started && flow.items.length === 0 && open) {
        // The page starts with columns: they begin the section.
        open = null;
      } else if (started) {
        flow.pageBreak = false;
        close();
      } else close();
      first = false;
      const cols = new Flow(doc, page, frame, y / 20);
      if (started) {
        cols.anchors = flow.anchors.splice(0);
        y = tw(m.top);
      }
      let deepest = 0;
      block.columns.forEach((column, i) => {
        const edge = { left: i ? column.x0 : frame.left, right: i === block.columns.length - 1 ? frame.right : column.x1 };
        const part = new Flow(doc, page, edge, y / 20);
        part.add(column.blocks);
        if (part.anchors.length) part.push(spacer(20));
        const top = part.items[0];
        if (top?.kind === "p" && top.before > 10) {
          // LibreOffice moves every column by the space above the first one, and ignores it in the others.
          part.items.unshift(spacer(top.before));
          top.before = 0;
        }
        const [head] = part.items;
        if (i) {
          const jump = '<w:r><w:br w:type="column"/></w:r>';
          if (head?.kind === "p" && head.runs) head.runs = jump + head.runs;
          else part.items.unshift(spacer(20, { runs: jump }));
        }
        cols.items.push(...part.items);
        deepest = Math.max(deepest, part.y);
      });
      if (cols.anchors.length) {
        const head = cols.items.find((i): i is Item => i.kind === "p");
        if (head) head.runs = cols.anchors.splice(0).join("") + head.runs;
      }
      const count = block.columns.length;
      const widths = block.columns.map((column, i) => {
        const left = i ? column.x0 : frame.left;
        const right = i === count - 1 ? frame.right : column.x1;
        const next = block.columns[i + 1];
        return `<w:col w:w="${tw(right - left)}"${next ? ` w:space="${tw(next.x0 - right)}"` : ""}/>`;
      });
      const divider = page.layout.content.strokes.some((s) => s.axis === "v" && s.end - s.start > (block.bottom - block.top) * 0.6 && block.columns.some((c, i) => i && s.at > block.columns[i - 1].x1 && s.at < c.x0));
      const type = started ? "nextPage" : "continuous";
      open = { flow: cols, section: settings(page, type, `<w:cols w:num="${count}"${divider ? ' w:sep="1"' : ""} w:space="${tw(block.columns[1].x0 - block.columns[0].x1)}" w:equalWidth="0">${widths.join("")}</w:cols>`, started ? ownRefs : "") };
      close();
      // What follows starts below the longest column.
      flow = new Flow(doc, page, frame, deepest / 20);
      current = new Flow(doc, page, frame, deepest / 20);
      open = { flow, section: settings(page, "continuous") };
    }
    if (plain.length) {
      current.add(plain);
      merge();
    } else if (first) {
      if (!current.items.length) current.push(spacer(20));
      merge();
    } else {
      // Nothing after the columns: the next page opens its own section.
      open = null;
      previous = { ...page, width: -1 } as PdfPage;
    }
  }
  let final = "";
  if (open) {
    const last = open as { flow: Flow; section: string };
    final = last.section;
    body.push(last.flow.xml());
  } else {
    // The document ends with columns: their settings belong to the document itself.
    const text = body.pop() ?? "";
    const at = text.lastIndexOf("<w:sectPr>");
    const end = text.indexOf("</w:sectPr>", at) + "</w:sectPr>".length;
    final = text.slice(at, end);
    body.push(text.slice(0, at) + text.slice(end));
  }
  doc.fonts.dispose();
  return doc.save(body.join("") + final, running.evenAndOdd);
}

function spanOf(block: Block): [number, number] {
  if (block.kind === "text") return [Math.min(...block.lines.map((l) => l.x0)), Math.max(...block.lines.map((l) => l.x1))];
  if (block.kind === "table") return [block.xs[0], block.xs[block.xs.length - 1]];
  if (block.kind === "figure") return [block.box.x, block.box.x + block.box.width];
  if (block.kind === "rule") return [block.x0, block.x1];
  return [block.columns[0].x0, block.columns[block.columns.length - 1].x1];
}

/** Header and footer parts, and how sections point to them. */
function headerReferences(doc: WordDocument, pages: PdfPage[], running: RunningText, marginsOf: (page: PdfPage) => Margins): { on: string; off: string } {
  const page = pages.find((p) => running.applies(p));
  if (!running.parts.length || !page) return { on: "", off: "" };
  const { left, right } = marginsOf(page);
  const frame: Frame = { left, right: page.width - right };
  let on = "";
  let off = "";
  const kinds = new Set(running.parts.map((p) => p.type));
  for (const type of kinds) {
    const sides: ("default" | "even")[] = running.evenAndOdd ? ["default", "even"] : ["default"];
    for (const side of sides) {
      const part = running.parts.find((p) => p.type === type && p.side === side);
      const top = part ? Math.min(...part.blocks.map((b) => (b.kind === "text" ? b.lines[0].y - b.size * 0.95 : b.top))) : 0;
      const flow = new Flow(doc, page, frame, top, true);
      if (part) flow.add(part.blocks);
      const xml = part ? flow.xml() : paragraphXml(spacer(20));
      on += `<w:${type}Reference w:type="${side}" r:id="${doc.addHeader(type, xml)}"/>`;
    }
    const none = doc.addHeader(type, paragraphXml(spacer(20)));
    off += sides.map((side) => `<w:${type}Reference w:type="${side}" r:id="${none}"/>`).join("");
  }
  return { on, off };
}
