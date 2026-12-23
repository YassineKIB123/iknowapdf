/** One open document of the page editor: pages, fonts, fields and saving. */
import type { Box } from "../layout/page-content";
import { DocumentFonts } from "../office/fonts";
import { createLayoutHost, type LayoutHost } from "../office/layout-host";
import { loadPdfJs, PDFJS_DOC_OPTIONS } from "../pdf-utils";
import { loadLineFonts, type Fit } from "./compose";
import { hasSignature, readFields, writeFields, type FieldValue, type FormField } from "./fields";
import { readEditorPage, sameStyle, type EditLine, type EditorPage, type EditRun, type EditStyle } from "./lines";
import type { EditItem, EditObject, LineChange } from "./objects";
import { OwnFonts } from "./own-fonts";
import { drawEditorPage } from "./render";
import { measureLine, saveChanges, type PageChanges } from "./save";

/* eslint-disable @typescript-eslint/no-explicit-any -- pdf.js is loaded as an untyped global script. */

/** Everything the user did. */
export interface EditorDoc {
  /** By line id. */
  changes: Record<string, LineChange>;
  /** In the order they lie on the page. */
  objects: EditObject[];
  /** By field name. Boxes hold the value of the one that is ticked, or "". */
  values: Record<string, string>;
}

export const EMPTY_DOC: EditorDoc = { changes: {}, objects: [], values: {} };

export interface SavedPdf {
  bytes: Uint8Array;
  /** Pages with something that could only be covered. */
  covered: number[];
  /** Form fields that couldn't be filled in. */
  failed: string[];
  /** The file had a digital signature, which any change breaks. */
  signed: boolean;
}

/** Whole pages take memory: only the last ones stay open. The text of all of them does. */
const OPEN_PAGES = 6;

/** Fonts of one design share this. */
const baseName = (name: string) => name.replace(/^[A-Z]{6}\+/, "").toLowerCase().replace(/(bold|black|heavy|semi|demi|medium|regular|roman|italic|oblique|psmt|ps|mt|[-_, ])/g, "");

export class EditorSession {
  readonly fonts: OwnFonts;
  private readonly objects = new Map<string, any>();
  private readonly pages = new Map<number, Promise<EditorPage>>();
  private readonly texts = new Map<number, EditLine[]>();
  private readonly fields = new Map<number, Promise<FormField[]>>();
  private readonly boxes = new Map<string, FormField[]>();
  private readonly measured = new Map<string, Promise<{ fit: Fit; room: number }>>();
  private readonly looks = new Map<string, { base: string; bold: boolean; italic: boolean }>();
  private readonly screenFonts = new DocumentFonts(document);
  private host: Promise<LayoutHost> | null = null;
  private drawing: Promise<unknown> = Promise.resolve();
  private closed = false;
  private shown = 1;

  private constructor(readonly file: File, private readonly pdfjs: any, private readonly pdf: any, readonly count: number) {
    this.fonts = new OwnFonts((id) => this.objects.get(id));
  }

  static async open(file: File): Promise<EditorSession> {
    const pdfjs = await loadPdfJs();
    const data = new Uint8Array(await file.arrayBuffer());
    const pdf = await pdfjs.getDocument({ data, ...PDFJS_DOC_OPTIONS, fontExtraProperties: true }).promise;
    return new EditorSession(file, pdfjs, pdf, pdf.numPages);
  }

  /** Tells which page is on screen: that one stays open. False when it already was. */
  show(number: number): boolean {
    const changed = number !== this.shown;
    this.shown = number;
    return changed;
  }

  page(number: number): Promise<EditorPage> {
    let page = this.pages.get(number);
    if (page) this.pages.delete(number);
    else {
      page = this.read(number);
      page.catch(() => this.pages.delete(number));
    }
    this.pages.set(number, page);
    for (const old of [...this.pages.keys()].slice(0, -OPEN_PAGES)) {
      if (old === this.shown) continue;
      this.pages.delete(old);
      this.release(old);
    }
    return page;
  }

  private release(number: number) {
    this.drawing = this.drawing.then(async () => !this.pages.has(number) && (await this.pdf.getPage(number)).cleanup()).catch(() => undefined);
  }

  private async read(number: number): Promise<EditorPage> {
    await this.drawing;
    const page = await readEditorPage(this.pdfjs, this.pdf, number);
    const { commonObjs } = await this.pdf.getPage(number);
    for (const g of page.raw) {
      if (!this.objects.has(g.font) && commonObjs.has(g.font)) this.objects.set(g.font, commonObjs.get(g.font));
      this.fonts.see(g.font, [page.list.argsArray[g.op][0][g.index]]);
    }
    for (const { style } of page.lines.flatMap((l) => l.runs)) {
      if (style.font && !this.looks.has(style.font)) this.looks.set(style.font, { base: baseName(this.objects.get(style.font)?.name ?? style.font), bold: style.bold, italic: style.italic });
    }
    this.texts.set(number, page.lines);
    return page;
  }

  /** Reads the text of a page without keeping the page itself. */
  async readText(number: number): Promise<void> {
    if (this.texts.has(number) || this.closed) return;
    if (this.pages.has(number)) await this.pages.get(number);
    else {
      await this.read(number);
      this.release(number);
    }
  }

  /** The text of a page that was read before. */
  knownText = (number: number): EditLine[] | null => this.texts.get(number) ?? null;

  fieldsOn(number: number): Promise<FormField[]> {
    let fields = this.fields.get(number);
    if (!fields) {
      fields = this.pdf.getPage(number).then((page: any) => readFields(page, number)).then((found: FormField[]) => {
        for (const field of found) this.boxes.set(field.name, [...(this.boxes.get(field.name) ?? []), field]);
        return found;
      });
      this.fields.set(number, fields!);
    }
    return fields!;
  }

  /** What a field holds before anything is filled in, in the form of `EditorDoc.values`. */
  initialValue(name: string): string {
    const boxes = this.boxes.get(name) ?? [];
    const [first] = boxes;
    if (!first) return "";
    return typeof first.initial === "string" ? first.initial : (boxes.find((b) => b.initial === true)?.on ?? "");
  }

  /** Draws the page without `hidden` lines. */
  draw(page: EditorPage, hidden: EditLine[], scale: number, region?: Box): Promise<HTMLCanvasElement> {
    const job = this.drawing.then(async () => {
      if (this.closed) throw new Error("closed");
      return drawEditorPage(this.pdfjs, await this.pdf.getPage(page.number), page, hidden, scale, region);
    });
    this.drawing = job.catch(() => undefined);
    return job;
  }

  /** Loads what `runs` need to be shown on screen; `spare` adds the look-alikes of the document's own fonts. */
  async loadFonts(runs: EditRun[], spare = false): Promise<void> {
    const box = document.createElement("div");
    box.style.cssText = "position:absolute;visibility:hidden;left:0;top:0;pointer-events:none";
    document.body.append(box);
    try {
      await loadLineFonts({ fonts: this.screenFonts }, spare ? runs.map((r) => ({ ...r, style: { ...r.style, font: "" } })) : runs, this.fonts, box);
    } finally {
      box.remove();
    }
  }

  measure(line: EditLine): Promise<{ fit: Fit; room: number }> {
    let measured = this.measured.get(line.id);
    if (!measured) {
      measured = (this.host ??= createLayoutHost()).then((host) => measureLine(host, line, this.fonts));
      measured.catch(() => this.measured.delete(line.id));
      this.measured.set(line.id, measured);
    }
    return measured;
  }

  /** `style` with another weight or slant: in the document's own font where it has one. */
  withLook(style: EditStyle, look: Partial<Pick<EditStyle, "bold" | "italic">>, original: EditRun[] = []): EditStyle {
    const next = { ...style, ...look };
    const known = original.find((r) => r.style.font && r.style.family === next.family && r.style.bold === next.bold && r.style.italic === next.italic);
    if (known) return { ...next, font: known.style.font };
    const base = this.looks.get(style.font || original.find((r) => r.style.family === style.family)?.style.font || "")?.base;
    const sister = base && [...this.looks].find(([, l]) => l.base === base && l.bold === next.bold && l.italic === next.italic);
    return { ...next, font: sister ? sister[0] : "" };
  }

  async save(doc: EditorDoc, onProgress?: (done: number, total: number) => void): Promise<SavedPdf> {
    const created = doc.objects.filter((o): o is EditItem => o.kind === "field");
    const placed = doc.objects.filter((o) => o.kind !== "field" && (o.kind !== "text" || o.runs.some((r) => r.text.trim())));
    const numbers = [...new Set([...Object.keys(doc.changes).map((id) => parseInt(id, 10)), ...placed.map((o) => o.page)])].sort((a, b) => a - b);
    const open = (number: number) => this.page(number);
    const pages = (async function* (): AsyncGenerator<PageChanges> {
      for (const [done, number] of numbers.entries()) {
        onProgress?.(done, numbers.length);
        const page = await open(number);
        const lines = page.lines.filter((l) => doc.changes[l.id]).map((line) => ({ line, change: doc.changes[line.id] }));
        yield { page, lines, objects: placed.filter((o) => o.page === number) };
      }
    })();
    const filled = Object.entries(doc.values).flatMap(([name, value]): { field: FormField; value: FieldValue }[] => {
      const boxes = this.boxes.get(name) ?? [];
      if (!boxes.length) return [];
      if (boxes[0].kind === "text" || boxes[0].kind === "choice") return [{ field: boxes[0], value }];
      const box = value ? boxes.find((b) => b.on === value) : undefined;
      return [{ field: box ?? boxes[0], value: Boolean(box) }];
    });
    let failed: string[] = [];
    let signed = false;
    const { bytes, covered } = await saveChanges({
      file: this.file, pdfjs: this.pdfjs, pdf: this.pdf, fonts: this.fonts, pages,
      finish: async (out, place) => {
        signed = hasSignature(out);
        failed = await writeFields(out, filled, created, place);
      },
    });
    return { bytes, covered, failed, signed };
  }

  close() {
    this.closed = true;
    this.screenFonts.release();
    void this.host?.then((host) => host.dispose());
    void this.drawing.then(() => this.pdf.destroy()).catch(() => undefined);
    this.pages.clear();
    this.texts.clear();
    this.measured.clear();
  }
}

/** Whether a line looks the way it did in the file. */
export const isUnchanged = (line: EditLine, change: LineChange) =>
  !change.deleted && (change.url === undefined || change.url === (line.url ?? "")) && Math.abs(change.x - line.x) < 0.01 && Math.abs(change.y - line.y) < 0.01 &&
  change.runs.length === line.runs.length && change.runs.every((r, i) => r.text === line.runs[i].text && sameStyle(r.style, line.runs[i].style));
