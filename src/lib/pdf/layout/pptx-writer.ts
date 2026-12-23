/**
 * Writes the pages of a PDF as slides: one per page, with every text as an editable box where it was,
 * photos that can be moved, and the rest of the page as the slide background.
 */
import { docFont } from "./doc-fonts";
import type { EncodedImage } from "./draw-part";
import { OfficePackage } from "./office-package";
import type { Box } from "./page-content";
import type { Line, ListMark, Paragraph } from "./page-layout";
import { paragraphsOf, type PdfPage } from "./read-pages";
import { groupTexts, type TextGroup } from "./text-groups";
import { toRuns, type TextStyle, type Unit } from "./text-pieces";
import { buildVocabulary, escapeXml, halfPoints, markPieces, paragraphUnits, RTL_SPLIT, SOFT_HYPHEN, WordFonts, type LineFit, type Vocabulary } from "./word-text";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const CONTENT = "application/vnd.openxmlformats-officedocument.presentationml";
/** Slides are 1 to 56 inches wide and high. */
const [SMALLEST, LARGEST] = [72, 4032];

const hex = (color: string) => color.slice(1).toUpperCase();
const NUMBERING: Partial<Record<ListMark["kind"], string>> = { decimal: "arabic", lowerLetter: "alphaLc", upperLetter: "alphaUc", lowerRoman: "romanLc", upperRoman: "romanUc" };
const AROUND: Record<string, string> = { "%.": "Period", "%)": "ParenR", "(%)": "ParenBoth" };

interface Metrics {
  /** Natural height of a line and how much of it is below the baseline. */
  line: number;
  below: number;
}

class SlideWriter {
  readonly shapes: string[] = [];
  readonly relations: string[] = [];
  background = "";
  private id = 1;
  private links = new Map<string, string>();

  constructor(private readonly deck: Deck, private readonly page: PdfPage, private readonly scale: number, private readonly dx: number, private readonly dy: number) {}

  private emu = (points: number) => Math.round(points * this.scale * 12700);
  private relation(type: string, target: string, external = false): string {
    const id = `rId${this.relations.length + 2}`;
    this.relations.push(`<Relationship Id="${id}" Type="${REL}/${type}" Target="${escapeXml(target)}"${external ? ' TargetMode="External"' : ""}/>`);
    return id;
  }
  private frame(box: Box, turn = 0) {
    const x = Math.round((box.x * this.scale + this.dx) * 12700);
    const y = Math.round((box.y * this.scale + this.dy) * 12700);
    return `<a:xfrm${turn ? ` rot="${Math.round((((turn % 360) + 360) % 360) * 60000)}"` : ""}><a:off x="${x}" y="${y}"/><a:ext cx="${Math.max(1, this.emu(box.width))}" cy="${Math.max(1, this.emu(box.height))}"/></a:xfrm>`;
  }

  private picture(image: EncodedImage, box: Box, name: string) {
    const id = this.relation("image", `../media/${this.deck.addImage(image)}`);
    const n = ++this.id;
    this.shapes.push(`<p:pic><p:nvPicPr><p:cNvPr id="${n}" name="${name} ${n}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${this.frame(box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`);
  }

  add() {
    const { page } = this;
    const whole: Box = { x: 0, y: 0, width: page.width, height: page.height };
    if (page.background) {
      const { plain } = page.background;
      const fill = (xml: string) => `<p:bg><p:bgPr>${xml}<a:effectLst/></p:bgPr></p:bg>`;
      if (plain) this.background = plain === "#ffffff" ? "" : fill(`<a:solidFill><a:srgbClr val="${hex(plain)}"/></a:solidFill>`);
      else if (this.dx || this.dy) this.picture(page.background, whole, "Page");
      else this.background = fill(`<a:blipFill dpi="0" rotWithShape="1"><a:blip r:embed="${this.relation("image", `../media/${this.deck.addImage(page.background)}`)}"/><a:srcRect/><a:stretch><a:fillRect/></a:stretch></a:blipFill>`);
    }
    if (page.illegible) return;
    for (const { box, image } of page.photos ?? []) this.picture(image, box, "Picture");
    for (const [figure, image] of page.images) this.picture(image, figure.box, "Picture");
    for (const group of groupTexts(page.layout)) this.group(group);
    this.turned();
  }

  private box(box: Box, paragraphs: string, wrap: boolean, turn = 0) {
    const n = ++this.id;
    this.shapes.push(
      `<p:sp><p:nvSpPr><p:cNvPr id="${n}" name="Text ${n}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${this.frame(box, turn)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>` +
        `<p:txBody><a:bodyPr wrap="${wrap ? "square" : "none"}" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/>${paragraphs}</p:txBody></p:sp>`
    );
  }

  private metrics(p: Paragraph): Metrics {
    let tallest: Metrics = { line: 0, below: 0 };
    for (const l of p.lines) {
      for (const piece of l.pieces) {
        for (const style of new Set(piece.units.filter((u) => u.text.trim() && !u.style.script).map((u) => u.style))) {
          const font = docFont(style.font);
          if (font.lineHeight * style.size > tallest.line) tallest = { line: font.lineHeight * style.size, below: (font.lineHeight - font.ascent) * style.size };
        }
      }
    }
    return tallest.line ? tallest : { line: p.size * 1.2, below: p.size * 0.25 };
  }

  private group({ box, blocks }: TextGroup) {
    const { fonts } = this.deck;
    const single = blocks.every((b) => b.lines.length === 1);
    // Text on one line gets a little room, so another font doesn't break it.
    const right = Math.max(box.x + box.width, ...blocks.map((b) => (b.lines.length === 1 ? b.lines[0].x1 + 2 + (b.lines[0].x1 - b.lines[0].x0) * 0.02 : 0)));
    let top = box.y;
    let previous: { y: number; below: number } | null = null;
    let xml = "";
    for (const p of blocks) {
      const { line, below } = this.metrics(p);
      const count = p.lines.length;
      const first = p.lines[0].y;
      const last = p.lines[count - 1].y;
      let height = count > 1 ? Math.min(3, Math.max(0.6, (last - first) / (count - 1) / line)) : 1;
      let before = 0;
      if (previous) {
        const room: number = first - previous.y - previous.below + below;
        if (count === 1 && room < line) height = Math.max(0.6, room / line);
        before = Math.max(0, room - line * height);
      } else top = first + below - line * (height > 1 ? 1 + (height - 1) / 2 : height);
      previous = { y: last, below };

      // Marks PowerPoint can't make itself stay part of the text.
      const real = p.list && (p.list.kind === "bullet" ? [...p.list.text].length === 1 : AROUND[p.list.pattern] !== undefined);
      const mark = p.list && real ? markPieces(p.lines[0], p.list) : { pieces: 0, units: 0 };
      const listed = mark.units > 0;
      const start = p.body !== undefined && p.list ? p.body : p.left;
      const lead = p.lines[0].pieces[mark.pieces]?.units[mark.pieces ? 0 : mark.units]?.x0;
      // Letters move a little closer or apart, so lines end where they did.
      const fits = p.lines.map((l, i): LineFit => {
        const own = fonts.natural(l, i ? 0 : mark.units);
        const from = i || !listed ? l.x0 : (lead ?? l.x0);
        const words = l.pieces.flatMap((piece) => piece.words).filter(([x0]) => x0 >= from - 0.5).reduce((n, [x0, x1]) => n + x1 - x0, 0);
        let missing = words - (own.width - own.spaces);
        if (Math.abs(missing) < Math.max(0.6, words * 0.006)) missing = 0;
        // The line must fit even when its spaces are narrower in the PDF.
        if (l.pieces.length <= mark.pieces + 1) missing = Math.min(missing, (count > 1 ? right : l.x1) + 0.3 - from - own.width);
        return { change: Math.round(Math.max(-p.size * 0.09, Math.min(p.size * 0.12, missing / Math.max(1, own.characters))) * 20) };
      });
      const units = this.fitted(p, fits, mark.units, right + 1 - start, listed ? 0 : p.first - start);
      if (!units.length) continue;
      const spacing = `${height === 1 ? "" : `<a:lnSpc><a:spcPct val="${Math.round(height * 100000)}"/></a:lnSpc>`}<a:spcBef><a:spcPts val="${Math.round(before * this.scale * 100)}"/></a:spcBef>`;
      const indent = p.list ? p.lines[0].x0 - start : count > 1 || p.align === "left" ? p.first - start : 0;
      const align = p.align === "center" ? "ctr" : p.align === "right" ? "r" : p.align === "justify" ? "just" : "l";
      const margin = p.align === "center" || p.align === "right" ? 0 : Math.max(0, start - box.x);
      const attributes = [
        margin >= 0.5 ? ` marL="${this.emu(margin)}"` : p.list || indent ? ' marL="0"' : "", !margin && p.align !== "left" && p.align !== "justify" ? "" : Math.abs(indent) >= 0.5 ? ` indent="${this.emu(indent)}"` : "",
        ` algn="${align}"`, p.rtl ? ' rtl="1"' : "",
      ].join("");
      const tabs = p.tabs.length ? `<a:tabLst>${p.tabs.map((t) => `<a:tab pos="${Math.max(0, this.emu(t.x - box.x))}" algn="${t.align === "right" ? "r" : t.align === "center" ? "ctr" : "l"}"/>`).join("")}</a:tabLst>` : "";
      xml += `<a:p><a:pPr${attributes}>${spacing}${listed ? this.bullet(p, p.list!, units[0].style) : "<a:buNone/>"}${tabs}</a:pPr>${this.runs(units, p.size)}</a:p>`;
    }
    if (!xml) return;
    const align = blocks[0].align;
    const slack = single ? Math.max(1, box.width * 0.02) : 0;
    const x = box.x - (align === "right" ? slack * 2 : align === "center" ? slack : 0);
    this.box({ x, y: top, width: right - x + (align === "center" ? slack : 0) + (single ? 0 : 1), height: Math.max(4, previous!.y + previous!.below - top) }, xml, !single);
  }

  /**
   * The text of a paragraph, set to take as many lines as it did. Words cut in two at a line end are
   * joined; when that needs another line, letters move closer, and at last the hyphens stay.
   */
  private fitted(p: Paragraph, fits: LineFit[], skip: number, width: number, first: number): Unit[] {
    const make = (tighter: number, joined: boolean) => {
      const units = paragraphUnits(p, this.deck.vocabulary, skip, tighter ? fits.map((f) => ({ change: f.change - tighter })) : fits);
      return joined ? units : units.map((u) => (u.text.includes(SOFT_HYPHEN) ? { ...u, text: u.text.replace(SOFT_HYPHEN, "-") } : u));
    };
    const plain = make(0, true);
    if (p.lines.length < 2 || p.tabs.length) return plain;
    const most = Math.round(p.size * 0.5);
    for (const [tighter, joined] of [[0, true], [1, true], [2, true], [0, false], [1, false], [2, false], [3, false], [4, false], [5, false], [6, false]] as const) {
      if (tighter > most) break;
      const units = tighter || !joined ? make(tighter, joined) : plain;
      if (this.lineCount(units, width, first) <= p.lines.length) return units;
    }
    return plain;
  }

  /** How many lines the text takes. */
  private lineCount(units: Unit[], width: number, first: number): number {
    const { fonts } = this.deck;
    const words: Unit[][] = [[]];
    for (const u of units) {
      if (!u.text.trim()) words.push([]);
      else if (words[words.length - 1].push(u) > 1 && /[-\u2010\u2013\u2014]$/.test(u.text)) words.push([]);
    }
    let lines = 1;
    let x = first;
    for (const word of words) {
      if (!word.length) continue;
      const plain = word.map((u) => (u.text.includes(SOFT_HYPHEN) ? { ...u, text: u.text.replace(SOFT_HYPHEN, "") } : u));
      const own = fonts.natural({ pieces: [{ units: plain }] } as unknown as Line);
      const wide = own.width + (plain[0].style.fit ?? 0) * 0.05 * own.characters;
      if (x > 0 && x + wide > width) {
        lines++;
        x = 0;
      }
      x += wide + (/[-\u2010\u2013\u2014]$/.test(plain[plain.length - 1].text) ? 0 : own.space);
    }
    return lines;
  }

  private bullet(p: Paragraph, mark: ListMark, text: TextStyle): string {
    const [{ style }] = p.lines[0].pieces[0].units;
    const color = style.color === text.color ? "" : `<a:buClr><a:srgbClr val="${hex(style.color)}"/></a:buClr>`;
    const ratio = Math.round((style.size / text.size) * 100);
    const size = Math.abs(ratio - 100) < 4 ? "" : `<a:buSzPct val="${Math.max(25, Math.min(400, ratio)) * 1000}"/>`;
    const numbering = NUMBERING[mark.kind];
    if (numbering && AROUND[mark.pattern]) return `${color}${size}<a:buFont typeface="+mj-lt"/><a:buAutoNum type="${numbering}${AROUND[mark.pattern]}"${mark.value > 1 ? ` startAt="${mark.value}"` : ""}/>`;
    return `${color}${size}<a:buFont typeface="${escapeXml(symbolFont(mark.text, style) ?? docFont(style.font).name)}"/><a:buChar char="${escapeXml(mark.text)}"/>`;
  }

  private properties(style: TextStyle, size: number, tag: string): string {
    const spacing = Math.round((style.tracking * 100 + (style.fit ?? 0) * 5) * this.scale);
    const font = escapeXml(docFont(style.font).name);
    const points = halfPoints((style.script ? size : style.size) * this.scale) * 50;
    const link = style.link && /^(https?|mailto|tel|ftp):/i.test(style.link) ? style.link : undefined;
    if (link && !this.links.has(link)) this.links.set(link, this.relation("hyperlink", link, true));
    const attributes = [
      ` lang="en-US" sz="${Math.max(100, points)}"`, ` b="${style.font.bold ? 1 : 0}"`, style.font.italic ? ' i="1"' : "", style.underline ? ' u="sng"' : "", style.strike ? ' strike="sngStrike"' : "",
      spacing ? ` spc="${spacing}"` : "", style.script ? ` baseline="${style.script === "super" ? 30000 : -25000}"` : "", ' dirty="0"',
    ].join("");
    return `<a:${tag}${attributes}><a:solidFill><a:srgbClr val="${hex(style.color)}"/></a:solidFill>${style.highlight ? `<a:highlight><a:srgbClr val="${hex(style.highlight)}"/></a:highlight>` : ""}<a:latin typeface="${font}"/><a:ea typeface="${font}"/><a:cs typeface="${font}"/>${
      link ? `<a:hlinkClick r:id="${this.links.get(link)}"><a:extLst><a:ext uri="{A12FA001-AC4F-418D-AE19-62706E023703}"><ahyp:hlinkClr xmlns:ahyp="http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor" val="tx"/></a:ext></a:extLst></a:hlinkClick>` : ""
    }</a:${tag}>`;
  }

  private runs(units: Unit[], size: number): string {
    let xml = "";
    for (const run of toRuns(units)) {
      const text = run.text.replace(/[\u00ad\u200b]/g, "");
      for (const part of text.split(RTL_SPLIT)) {
        // Symbol fonts keep their characters in a range of their own.
        for (const piece of part.split(/([\uf000-\uf0ff]+)/)) {
          if (!piece) continue;
          const symbol = symbolFont(piece, run.style);
          let properties = this.properties(run.style, size, "rPr");
          if (symbol) properties = properties.replace(/<a:latin.*?<a:cs [^>]*\/>/, `<a:latin typeface="${symbol}"/><a:sym typeface="${symbol}"/>`);
          xml += `<a:r>${properties}<a:t>${escapeXml(piece)}</a:t></a:r>`;
        }
      }
    }
    return xml;
  }

  private turned() {
    for (const { angle, pieces } of this.page.layout.turned) {
      const turn = (angle * Math.PI) / 180;
      for (const piece of pieces) {
        const font = docFont(piece.units[0].style.font);
        const width = (piece.x1 - piece.x0) * 1.04 + 4;
        const height = piece.size * font.lineHeight;
        // Coordinates run along the text: turn the middle of the box back onto the page.
        const [u, v] = [(piece.x0 + piece.x1) / 2, piece.y - piece.size * (font.ascent - font.lineHeight / 2)];
        const x = u * Math.cos(turn) - v * Math.sin(turn);
        const y = u * Math.sin(turn) + v * Math.cos(turn);
        this.box({ x: x - width / 2, y: y - height / 2, width, height }, `<a:p><a:pPr algn="ctr"><a:buNone/></a:pPr>${this.runs(piece.units, piece.size)}</a:p>`, false, angle);
      }
    }
  }
}

function symbolFont(text: string, style: TextStyle): string | undefined {
  if (!/^[\uf000-\uf0ff]+$/.test(text)) return undefined;
  return /wingdings ?[23]?|webdings/i.exec(style.font.name)?.[0] ?? "Symbol";
}

class Deck {
  readonly fonts = new WordFonts(false);
  vocabulary: Vocabulary = new Set();
  readonly media: { name: string; image: EncodedImage }[] = [];

  addImage(image: EncodedImage): string {
    const found = this.media.find((m) => m.image === image);
    if (found) return found.name;
    const name = `image${this.media.length + 1}.${image.type === "jpeg" ? "jpg" : "png"}`;
    this.media.push({ name, image });
    return name;
  }
}

export async function writePowerPoint(pages: PdfPage[]): Promise<Blob> {
  const deck = new Deck();
  const paragraphs = pages.flatMap((p) => paragraphsOf(p.layout));
  deck.vocabulary = buildVocabulary(paragraphs);
  await deck.fonts.prepare(paragraphs);

  // All slides of a file share one size: the most common one, or the first.
  const sizes = new Map<string, { width: number; height: number; count: number }>();
  for (const { width, height } of pages) {
    const key = `${Math.round(width)}x${Math.round(height)}`;
    const own = sizes.get(key) ?? { width, height, count: 0 };
    own.count++;
    sizes.set(key, own);
  }
  const common = [...sizes.values()].reduce((a, b) => (b.count > a.count ? b : a));
  const fit = Math.min(LARGEST / Math.max(common.width, common.height), Math.max(1, SMALLEST / Math.min(common.width, common.height)));
  const size = { width: Math.min(LARGEST, common.width * fit), height: Math.min(LARGEST, common.height * fit) };
  const slides = pages.map((page) => {
    const scale = Math.min(size.width / page.width, size.height / page.height);
    const near = (a: number, b: number) => (Math.abs(a - b) < 1 ? 0 : (a - b) / 2);
    const slide = new SlideWriter(deck, page, scale, near(size.width, page.width * scale), near(size.height, page.height * scale));
    slide.add();
    return slide;
  });
  deck.fonts.dispose();
  return save(deck, slides, size);
}

async function save(deck: Deck, slides: SlideWriter[], size: { width: number; height: number }): Promise<Blob> {
  const zip = new OfficePackage();
  const relationships = (list: string[]) => `${XML}<Relationships xmlns="${PACKAGE}/relationships">${list.join("")}</Relationships>`;
  const relation = (id: number, type: string, target: string) => `<Relationship Id="rId${id}" Type="${REL}/${type}" Target="${target}"/>`;
  const tree = (shapes: string) => `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes}</p:spTree>`;
  slides.forEach((slide, i) => {
    zip.file(`ppt/slides/slide${i + 1}.xml`, `${XML}<p:sld ${NS}><p:cSld>${slide.background}${tree(slide.shapes.join(""))}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`);
    zip.file(`ppt/slides/_rels/slide${i + 1}.xml.rels`, relationships([relation(1, "slideLayout", "../slideLayouts/slideLayout1.xml"), ...slide.relations]));
  });
  zip.file("ppt/slideLayouts/slideLayout1.xml", `${XML}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank">${tree("")}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`);
  zip.file("ppt/slideLayouts/_rels/slideLayout1.xml.rels", relationships([relation(1, "slideMaster", "../slideMasters/slideMaster1.xml")]));
  const level = (n: number) => `<a:lvl${n}pPr marL="0" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="1800" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl${n}pPr>`;
  const levels = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(level).join("");
  zip.file("ppt/slideMasters/slideMaster1.xml", `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>${tree("")}</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle>${levels}</p:titleStyle><p:bodyStyle>${levels}</p:bodyStyle><p:otherStyle>${levels}</p:otherStyle></p:txStyles></p:sldMaster>`);
  zip.file("ppt/slideMasters/_rels/slideMaster1.xml.rels", relationships([relation(1, "slideLayout", "../slideLayouts/slideLayout1.xml"), relation(2, "theme", "../theme/theme1.xml")]));
  const font = escapeXml(deck.fonts.base.font.name);
  const color = (name: string, value: string) => `<a:${name}><a:srgbClr val="${value}"/></a:${name}>`;
  const colors = [["dk1", "000000"], ["lt1", "FFFFFF"], ["dk2", "44546A"], ["lt2", "E7E6E6"], ["accent1", "4472C4"], ["accent2", "ED7D31"], ["accent3", "A5A5A5"], ["accent4", "FFC000"], ["accent5", "5B9BD5"], ["accent6", "70AD47"], ["hlink", "0563C1"], ["folHlink", "954F72"]].map(([n, v]) => color(n, v)).join("");
  const phColor = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = (w: number) => `<a:ln w="${w}">${phColor}</a:ln>`;
  zip.file("ppt/theme/theme1.xml", `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Document"><a:themeElements><a:clrScheme name="Document">${colors}</a:clrScheme><a:fontScheme name="Document"><a:majorFont><a:latin typeface="${font}"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="${font}"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Document"><a:fillStyleLst>${phColor.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line(6350)}${line(12700)}${line(19050)}</a:lnStyleLst><a:effectStyleLst>${"<a:effectStyle><a:effectLst/></a:effectStyle>".repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${phColor.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`);
  const [cx, cy] = [Math.round(size.width * 12700), Math.round(size.height * 12700)];
  zip.file("ppt/presentation.xml", `${XML}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${cx}" cy="${cy}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle>${levels}</p:defaultTextStyle></p:presentation>`);
  zip.file("ppt/_rels/presentation.xml.rels", relationships([relation(1, "slideMaster", "slideMasters/slideMaster1.xml"), relation(2, "theme", "theme/theme1.xml"), ...slides.map((_, i) => relation(i + 3, "slide", `slides/slide${i + 1}.xml`))]));
  for (const { name, image } of deck.media) zip.file(`ppt/media/${name}`, image.bytes);
  zip.file("_rels/.rels", relationships([relation(1, "officeDocument", "ppt/presentation.xml")]));
  const part = (path: string, type: string) => `<Override PartName="/ppt/${path}.xml" ContentType="${type}+xml"/>`;
  zip.file("[Content_Types].xml", `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/>${part("presentation", `${CONTENT}.presentation.main`)}${part("slideMasters/slideMaster1", `${CONTENT}.slideMaster`)}${part("slideLayouts/slideLayout1", `${CONTENT}.slideLayout`)}${part("theme/theme1", "application/vnd.openxmlformats-officedocument.theme")}${slides.map((_, i) => part(`slides/slide${i + 1}`, `${CONTENT}.slide`)).join("")}</Types>`);
  return zip.save(`${CONTENT}.presentation`);
}
