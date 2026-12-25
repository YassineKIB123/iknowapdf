/**
 * Writes the changes of the page editor into the PDF. Pages stay what they are: changed text is taken
 * out of the page's content and written again as text, everything untouched is left alone.
 */
import { PDFArray, PDFDict, PDFName, PDFRef, PDFStream, PDFString } from "pdf-lib";
import type { PDFDocument, PDFObject, PDFPage } from "pdf-lib";
import { invert, multiply, numbersOf } from "../content-stream";
import type { Box, RawGlyph } from "../layout/page-content";
import type { DrawItem, TextPiece } from "../office/display-list";
import { loadFontkit } from "../office/fonts";
import { createLayoutHost, PX, type LayoutHost } from "../office/layout-host";
import { PageCanvas, Writer } from "../office/pdf-writer";
import { openPdfForEditing } from "../pdf-utils";
import { composeLine, findFit, fitFor, loadLineFonts, NO_FIT, type ComposedLine, type Fit } from "./compose";
import { erasePictures, inside, overlap, type Cover } from "./erase-pictures";
import { glyphKey, type EditLine, type EditorPage, type EditRun } from "./lines";
import { itemShape, LINE_SPACING, rgba, type EditItem, type EditObject, type LineChange } from "./objects";
import type { OwnFonts } from "./own-fonts";
import { matchTexts, readPageSource } from "./page-source";
import { forgetReplaced, removeGlyphs, removePaths, removeStrokes, StreamEdits } from "./take-out";

/* eslint-disable @typescript-eslint/no-explicit-any -- pdf.js is loaded as an untyped global script. */

export interface PageChanges {
  page: EditorPage;
  lines: { line: EditLine; change: LineChange }[];
  /** In the order they were made: later ones are on top. */
  objects: EditObject[];
}

export interface SaveInput {
  file: File;
  /** Global of pdf.js and the open document. */
  pdfjs: any;
  pdf: any;
  fonts: OwnFonts;
  /** One after the other: a page's content takes memory. */
  pages: Iterable<PageChanges> | AsyncIterable<PageChanges>;
  /** Runs before saving, for form fields. */
  finish?: (doc: PDFDocument, place: (page: number, box: Box) => Promise<PlacedBox>) => Promise<void>;
}

export interface PlacedBox {
  page: PDFPage;
  /** Rectangle in the page's own coordinates. */
  rect: [number, number, number, number];
}

export interface SaveResult {
  bytes: Uint8Array;
  /** Pages with something that could only be covered, not taken out. */
  covered: number[];
}

/** Splits text at line ends. */
export function splitLines(runs: EditRun[]): EditRun[][] {
  const lines: EditRun[][] = [[]];
  for (const run of runs) {
    run.text.split("\n").forEach((text, i) => {
      if (i) lines.push([]);
      if (text) lines[lines.length - 1].push({ ...run, text });
    });
  }
  return lines;
}

/** The place a glyph takes on the page. */
function glyphBox(g: RawGlyph): Box {
  if (!g.angle) return { x: g.x0, y: g.y - g.size * 0.75, width: Math.max(0.1, g.x1 - g.x0), height: g.size * 0.95 };
  const cos = Math.cos((g.angle * Math.PI) / 180);
  const sin = Math.sin((g.angle * Math.PI) / 180);
  const points = [[g.x0, g.y - g.size * 0.75], [g.x1, g.y - g.size * 0.75], [g.x0, g.y + g.size * 0.2], [g.x1, g.y + g.size * 0.2]].map(([a, b]) => [a * cos - b * sin, a * sin + b * cos]);
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

const isCovered = (box: Box, covers: Box[]) => covers.some((c) => overlap(box, c) > Math.max(0.01, box.width * box.height) * 0.35);

/** Leaves out the letters that a cover drawn later hides. `at` places layout pixels on the page. */
function dropCovered(items: DrawItem[], covers: Box[], at: { x: number; y: number }): DrawItem[] {
  if (!covers.length) return items;
  return items.flatMap((item): DrawItem[] => {
    if (item.kind === "picture-text") return isCovered({ x: at.x + item.x / PX, y: at.y + (item.baseline - item.size * 0.75) / PX, width: item.width / PX, height: (item.size * 0.95) / PX }, covers) ? [] : [item];
    if (item.kind !== "text") return [item];
    const unit = item.size / item.face.font.unitsPerEm;
    const pieces: TextPiece[] = [];
    for (const piece of item.pieces) {
      let x = piece.x;
      let open: TextPiece | null = null;
      piece.run.glyphs.forEach((glyph, i) => {
        const position = piece.run.positions[i];
        const width = position.xAdvance * unit;
        if (isCovered({ x: at.x + x / PX, y: at.y + (item.baseline - item.size * 0.75) / PX, width: Math.max(0.1, width / PX), height: (item.size * 0.95) / PX }, covers)) open = null;
        else {
          if (!open) pieces.push((open = { x, run: { glyphs: [], positions: [] } }));
          open.run.glyphs.push(glyph);
          open.run.positions.push(position);
        }
        x += width + item.spacing;
      });
    }
    return pieces.length ? [{ ...item, pieces }] : [];
  });
}

export function safeUrl(url: string): string {
  const value = url.trim().replace(/^(javascript|data|vbscript|file):(\/\/)?/i, "");
  if (/^(https?:\/\/|mailto:|tel:)/i.test(value)) return value;
  return /^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(value) ? `mailto:${value}` : `https://${value}`;
}

/** Objects nothing refers to any more would still carry the removed text. */
function dropUnreachable(doc: PDFDocument) {
  const { context } = doc;
  const seen = new Set<string>();
  const queue: PDFObject[] = [context.trailerInfo.Root, context.trailerInfo.Info].filter((v): v is PDFObject => Boolean(v));
  while (queue.length) {
    const object = queue.pop()!;
    if (object instanceof PDFRef) {
      if (seen.has(object.tag)) continue;
      seen.add(object.tag);
      const target = context.lookup(object);
      if (target) queue.push(target);
    } else if (object instanceof PDFDict) queue.push(...object.values());
    else if (object instanceof PDFArray) queue.push(...object.asArray());
    else if (object instanceof PDFStream) queue.push(object.dict);
  }
  for (const [ref] of context.enumerateIndirectObjects()) if (!seen.has(ref.tag)) context.delete(ref);
}

/** Replacement text that a tagged file keeps for screen readers. */
function dropActualText(doc: PDFDocument, page: PDFPage) {
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (object instanceof PDFDict && object.has(PDFName.of("ActualText")) && object.get(PDFName.of("Pg")) === page.ref) object.delete(PDFName.of("ActualText"));
  }
}

class PageAnnotations {
  private readonly name = (key: string) => PDFName.of(key);

  constructor(private readonly doc: PDFDocument, private readonly page: PDFPage, private readonly viewport: any) {}

  private list(): { entry: PDFObject; dict: PDFDict; box: Box; kind: string }[] {
    const annots = this.page.node.Annots();
    return (annots?.asArray() ?? []).flatMap((entry) => {
      const dict = entry instanceof PDFRef ? this.doc.context.lookup(entry) : entry;
      if (!(dict instanceof PDFDict)) return [];
      const rect = numbersOf(dict.lookupMaybe(this.name("Rect"), PDFArray));
      if (rect?.length !== 4) return [];
      const [x1, y1, x2, y2] = this.viewport.convertToViewportRectangle(rect);
      const kind = dict.lookupMaybe(this.name("Subtype"), PDFName)?.decodeText() ?? "";
      return [{ entry, dict, kind, box: { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) } }];
    });
  }

  rect(box: Box): [number, number, number, number] {
    const [x1, y1] = this.viewport.convertToPdfPoint(box.x, box.y);
    const [x2, y2] = this.viewport.convertToPdfPoint(box.x + box.width, box.y + box.height);
    return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
  }

  private remove(entry: PDFObject, dict: PDFDict) {
    const annots = this.page.node.Annots();
    if (!annots) return;
    // The window of a comment and the answers to it still hold its text.
    const belongs = (e: PDFObject) => {
      const other = e instanceof PDFRef ? this.doc.context.lookup(e) : e;
      return other instanceof PDFDict && entry instanceof PDFRef && ["Parent", "IRT"].some((key) => other.get(this.name(key)) === entry);
    };
    this.page.node.set(this.name("Annots"), this.doc.context.obj(annots.asArray().filter((e) => e !== entry && !belongs(e))));
    if (dict.lookupMaybe(this.name("Subtype"), PDFName) !== this.name("Widget") || !(entry instanceof PDFRef)) return;
    // A form field also hangs in the form's own list.
    const parent = dict.lookupMaybe(this.name("Parent"), PDFDict);
    const holder = parent ?? this.doc.catalog.lookupMaybe(this.name("AcroForm"), PDFDict);
    const key = this.name(parent ? "Kids" : "Fields");
    const kids = holder?.lookupMaybe(key, PDFArray);
    if (holder && kids) holder.set(key, this.doc.context.obj(kids.asArray().filter((e) => e !== entry)));
  }

  removeUnder(covers: Box[]) {
    for (const { entry, dict, box } of this.list()) if (covers.some((c) => overlap(box, c) > box.width * box.height * 0.5)) this.remove(entry, dict);
  }

  addLink(box: Box, url: string) {
    const { context } = this.doc;
    const rect = this.rect(box);
    this.page.node.addAnnot(context.register(context.obj({ Type: "Annot", Subtype: "Link", Rect: rect, Border: [0, 0, 0], A: { Type: "Action", S: "URI", URI: PDFString.of(encodeURI(decodeSafe(safeUrl(url)))) } })));
  }

  /** Links go where their text goes. */
  follow(line: EditLine, change: LineChange, width: number) {
    if (line.angle) return;
    const old: Box = { x: line.x, y: line.y - line.size, width: line.width, height: line.size * 1.3 };
    const next: Box = { x: change.x, y: change.y - line.size * 0.9, width, height: line.size * 1.2 };
    const replaced = change.url !== undefined && change.url !== (line.url ?? "");
    for (const { entry, dict, box, kind } of this.list()) {
      const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      if (kind !== "Link" || middle.x < old.x - 1 || middle.x > old.x + old.width + 1 || middle.y < old.y || middle.y > old.y + old.height || box.height > line.size * 2.2) continue;
      if (change.deleted || replaced) {
        this.remove(entry, dict);
        continue;
      }
      const whole = box.width > line.width * 0.85;
      const moved: Box = { x: whole ? change.x - (line.x - box.x) : box.x + change.x - line.x, y: box.y + change.y - line.y, width: whole ? width + box.width - line.width : box.width, height: box.height };
      dict.set(this.name("Rect"), this.doc.context.obj(this.rect(moved)));
      dict.delete(this.name("QuadPoints"));
    }
    if (!change.deleted && replaced && change.url?.trim()) this.addLink(next, change.url);
  }
}

const decodeSafe = (url: string) => {
  try {
    return decodeURI(url);
  } catch {
    return url;
  }
};

/** Draws composed text with its left end at (x, y) on the page. */
async function drawLine(canvas: PageCanvas, height: number, composed: ComposedLine, items: DrawItem[], at: { x: number; y: number; angle: number; stretch: number }) {
  const turned = at.angle !== 0;
  const stretched = at.stretch !== 1;
  if (turned || stretched) canvas.save();
  if (turned) {
    const c = Math.cos((at.angle * Math.PI) / 180);
    const s = Math.sin((at.angle * Math.PI) / 180);
    canvas.transform([c, -s, s, c, -s * height, height - c * height]);
  }
  if (stretched) canvas.transform([at.stretch, 0, 0, 1, at.x * (1 - at.stretch), 0]);
  await canvas.draw(items, 1 / PX, at.x, at.y - composed.baseline / PX, 0);
  if (turned || stretched) canvas.restore();
}

/** Where a changed line starts, so that its fixed side stays in place. */
export function lineStart(line: Pick<EditLine, "anchor" | "width">, x: number, width: number): number {
  if (line.anchor === "right") return x + line.width - width;
  return line.anchor === "center" ? x + (line.width - width) / 2 : x;
}

/** The spacing `line` has on the page, and the width it takes. */
export async function measureLine(host: LayoutHost, line: EditLine, fonts: OwnFonts): Promise<{ fit: Fit; room: number }> {
  const box = host.document.createElement("div");
  host.root.append(box);
  try {
    await loadLineFonts(host, line.runs, fonts, box);
    const room = line.width / line.stretch;
    return { fit: findFit(box, line.runs, line.rtl, room, fonts), room };
  } finally {
    box.remove();
  }
}

async function drawItem(canvas: PageCanvas, item: EditItem) {
  const extent = { top: item.y, bottom: item.y + item.height };
  const box = { x: item.x, y: item.y, width: item.width, height: item.height };
  if (item.kind === "whiteout") await canvas.draw([{ kind: "rect", ...box, ...extent, color: rgba(item.color), radius: 0 }], 1, 0, 0, 0);
  else if (item.kind === "highlight") {
    canvas.save();
    canvas.multiply();
    await canvas.draw([{ kind: "rect", ...box, ...extent, color: rgba(item.color), radius: 0 }], 1, 0, 0, 0);
    canvas.restore();
  } else if ((item.kind === "image" || item.kind === "signature") && item.src) await canvas.draw([{ kind: "image", ...box, ...extent, src: item.src, opacity: 1 }], 1, 0, 0, 0);
  else {
    const shape = itemShape(item);
    if (shape) await canvas.draw([{ kind: "vector", ...box, ...extent, shape }], 1, 0, 0, 0);
  }
}

export async function saveChanges({ file, pdfjs, pdf, fonts, pages, finish }: SaveInput): Promise<SaveResult> {
  const { OPS } = pdfjs;
  const { doc } = await openPdfForEditing(await file.arrayBuffer(), file.name);
  doc.registerFontkit(await loadFontkit());
  const writer = new Writer(doc);
  const host = await createLayoutHost();
  const covered = new Set<number>();
  let removed = false;
  const replaced = new Set<string>();
  const viewports = new Map<number, any>();
  const viewportOf = async (number: number) => {
    let viewport = viewports.get(number);
    if (!viewport) viewports.set(number, (viewport = (await pdf.getPage(number)).getViewport({ scale: 1 })));
    return viewport;
  };
  try {
    for await (const { page, lines, objects } of pages) {
      const target = doc.getPage(page.number - 1);
      const jsPage = await pdf.getPage(page.number);
      const viewport = await viewportOf(page.number);
      const annotations = new PageAnnotations(doc, target, viewport);
      const source = readPageSource(doc, target, viewport.transform);
      const matches = matchTexts(source, page.list, OPS);
      const edits = new StreamEdits(doc, target, source, replaced);
      const covers: Cover[] = objects.filter((o): o is EditItem => o.kind === "whiteout");

      const paints = new Map<string, string>();
      const known = new Set<string>();
      for (const g of page.raw) {
        const use = matches.get(g.op)?.use;
        if (!use) continue;
        if (use.color) paints.set(g.color, use.color);
        if (!known.has(g.font) && use.font) {
          known.add(g.font);
          writer.ownFonts.set(g.font, use.font);
        }
      }

      // Take out what changed or was covered.
      const gone = new Map<number, Map<number, RawGlyph>>();
      const take = (g: RawGlyph) => {
        let own = gone.get(g.op);
        if (!own) gone.set(g.op, (own = new Map()));
        own.set(g.index, g);
      };
      if (lines.length) removed = true;
      const wanted = new Set(lines.flatMap(({ line }) => line.glyphs));
      for (const g of page.raw) if (wanted.has(glyphKey(g.op, g.index)) || (covers.length && isCovered(glyphBox(g), covers))) take(g);
      for (const [op, glyphs] of gone) {
        const match = matches.get(op);
        if (match && [...glyphs.keys()].every((index) => match.bytes.has(index))) removeGlyphs(edits, match, glyphs);
        else covered.add(page.number);
      }
      for (const { line } of lines) removeStrokes(edits, source, line.marks);
      if (covers.length) {
        removed = true;
        removePaths(edits, source, (box) => covers.some((c) => inside(box, c)));
        if (!(await erasePictures(doc, edits, source, covers, { page: jsPage, list: page.list, OPS, pictures: page.pictures }))) covered.add(page.number);
        annotations.removeUnder(covers);
        dropActualText(doc, target);
        target.node.delete(PDFName.of("Thumb"));
      }

      // Write what is new.
      const canvas = new PageCanvas(writer, page.height);
      const usable = { get: (id: string) => (writer.ownFonts.has(id) ? fonts.get(id) : null), load: (id: string) => (writer.ownFonts.has(id) ? fonts.load(id) : Promise.resolve(null)) } as OwnFonts;
      const paint = (items: DrawItem[]) => {
        for (const item of items) {
          if (item.kind !== "text") continue;
          const hex = "#" + item.color.slice(0, 3).map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
          item.paint = paints.get(hex);
        }
        return items;
      };
      for (const { line, change } of lines) {
        const empty = !change.runs.some((r) => r.text.trim());
        if (change.deleted || empty) {
          annotations.follow(line, { ...change, deleted: true }, 0);
          continue;
        }
        const { fit, room } = await measureLine(host, line, usable);
        const composed = await composeLine(host, { runs: change.runs, rtl: line.rtl, fit: fitFor(fit, line.runs, change.runs), room }, usable);
        const width = composed.width * line.stretch;
        const at = { x: lineStart(line, change.x, width), y: change.y, angle: line.angle, stretch: line.stretch };
        const items = line.angle ? composed.items : dropCovered(composed.items, covers, { x: at.x, y: at.y - composed.baseline / PX });
        await drawLine(canvas, page.height, composed, paint(items), at);
        annotations.follow(line, { ...change, x: at.x }, width);
      }
      for (const [index, object] of objects.entries()) {
        if (object.kind === "text") {
          const later = objects.slice(index + 1).filter((o): o is EditItem => o.kind === "whiteout");
          const size = Math.max(...object.runs.map((r) => r.style.size));
          let widest = 0;
          const rows = splitLines(object.runs);
          for (const [row, runs] of rows.entries()) {
            if (!runs.some((r) => r.text.trim())) continue;
            const composed = await composeLine(host, { runs, rtl: object.rtl, fit: NO_FIT }, usable);
            const at = { x: object.rtl ? object.x - composed.width : object.x, y: object.y + row * size * LINE_SPACING, angle: 0, stretch: 1 };
            await drawLine(canvas, page.height, composed, paint(dropCovered(composed.items, later, { x: at.x, y: at.y - composed.baseline / PX })), at);
            widest = Math.max(widest, composed.width);
          }
          if (object.url?.trim() && widest) annotations.addLink({ x: object.rtl ? object.x - widest : object.x, y: object.y - size, width: widest, height: size * (0.3 + LINE_SPACING * (rows.length - 1) + 1) }, object.url);
        } else if (object.kind === "link") {
          if (object.url?.trim()) annotations.addLink(object, object.url);
        } else if (object.kind !== "field") await drawItem(canvas, object);
      }
      const back = invert(viewport.transform);
      if (!back) throw new Error("This page has a size that can't be edited.");
      edits.apply([{ form: canvas.toForm(page.width), matrix: multiply([1, 0, 0, -1, 0, page.height], back) }]);
    }

    await finish?.(doc, async (number, box) => {
      const target = doc.getPage(number - 1);
      return { page: target, rect: new PageAnnotations(doc, target, await viewportOf(number)).rect(box) };
    });
    await doc.flush();
    if (removed) {
      forgetReplaced(doc, replaced);
      dropUnreachable(doc);
    }
    return { bytes: await doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false }), covered: [...covered] };
  } finally {
    host.dispose();
  }
}
