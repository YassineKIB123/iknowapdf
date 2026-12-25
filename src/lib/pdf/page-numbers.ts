/** Page numbers and other short text at the top or bottom of the pages. */
import type { PDFDocument, PDFPage, PDFRef } from "pdf-lib";
import { composeLine, NO_FIT } from "./editor/compose";
import type { EditStyle } from "./editor/lines";
import { OwnFonts } from "./editor/own-fonts";
import { startsRtl } from "./editor/runs";
import { loadFontkit } from "./office/fonts";
import { createLayoutHost, PX, type LayoutHost } from "./office/layout-host";
import { PageCanvas, Writer } from "./office/pdf-writer";
import { drawOver } from "./page-overlay";
import { getVisualPageSize } from "./pdf-utils";
import { nextTask } from "@/lib/background";

export type Numerals = "1" | "i" | "I" | "a" | "A";
export type NumberFont = "IKSans" | "IKSerif" | "IKMono";

export interface NumberOptions {
  /** `{n}` is the page's number, `{total}` the last one. */
  template: string;
  numerals: Numerals;
  /** Zeros are put in front up to this many digits. */
  digits: number;
  start: number;
  edge: "top" | "bottom";
  side: "left" | "center" | "right";
  /** Left and right change places on even pages, for printing on both sides. */
  mirror: boolean;
  family: NumberFont;
  bold: boolean;
  size: number;
  color: string;
  /** Points between the text and the edges of the page. */
  margin: number;
}

const ROMAN: [number, string][] = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];

export function writeNumber(n: number, numerals: Numerals, digits = 1): string {
  if (numerals === "1" || n < 1) return String(n).padStart(digits, "0");
  let out = "";
  let left = n;
  if (numerals === "i" || numerals === "I") {
    for (const [value, letters] of ROMAN) for (; left >= value; left -= value) out += letters;
  } else for (; left > 0; left = Math.floor((left - 1) / 26)) out = String.fromCharCode(65 + ((left - 1) % 26)) + out;
  return numerals === "i" || numerals === "a" ? out.toLowerCase() : out;
}

/** The text for the page that is number `order` (from 0) of the `count` numbered pages. */
export function labelText(options: NumberOptions, order: number, count: number): string {
  const { template, numerals, digits, start } = options;
  const write = (n: number) => writeNumber(n, numerals, digits);
  return template.replace(/\{(n|total)\}/gi, (_, key: string) => write(start + (key.toLowerCase() === "n" ? order : count - 1))).trim();
}

/** Writes labels into one document. Fonts are shared by all pages; call `close` at the end. */
export class LabelPainter {
  private readonly writer: Writer;
  private readonly fonts = new OwnFonts(() => null);
  private readonly forms = new Map<string, { form: PDFRef; width: number; depth: number }>();

  private constructor(private readonly doc: PDFDocument, private readonly host: LayoutHost) {
    this.writer = new Writer(doc);
  }

  static async open(doc: PDFDocument) {
    doc.registerFontkit(await loadFontkit());
    return new LabelPainter(doc, await createLayoutHost());
  }

  private async form(text: string, o: NumberOptions) {
    const key = JSON.stringify([text, o.family, o.bold, o.size, o.color]);
    let made = this.forms.get(key);
    if (!made) {
      const style: EditStyle = { font: "", family: o.family, twin: false, bold: o.bold, italic: false, size: o.size, color: o.color, tracking: 0, rise: 0, underline: false, strike: false };
      const composed = await composeLine(this.host, { runs: [{ text, style }], rtl: startsRtl(text), fit: NO_FIT }, this.fonts);
      const depth = o.size * 0.5;
      const canvas = new PageCanvas(this.writer, o.size * 2);
      await canvas.draw(composed.items, 1 / PX, 0, o.size * 1.5 - composed.baseline / PX, 0);
      this.forms.set(key, (made = { form: canvas.toForm(composed.width + o.size * 0.1), width: composed.width, depth }));
    }
    return made;
  }

  /** `even`: the page is a left-hand one. */
  async draw(page: PDFPage, text: string, o: NumberOptions, even: boolean) {
    if (!text) return;
    const { form, width, depth } = await this.form(text, o);
    const visible = getVisualPageSize(page);
    const side = o.mirror && even ? { left: "right", center: "center", right: "left" }[o.side] : o.side;
    const x = side === "left" ? o.margin : side === "right" ? visible.width - o.margin - width : (visible.width - width) / 2;
    const baseline = o.edge === "bottom" ? o.margin + o.size * 0.05 : visible.height - o.margin - o.size * 0.74;
    drawOver(this.doc, page, form, x, baseline - depth);
  }

  close() {
    this.host.dispose();
  }
}

/** Numbers the pages with these 0-based indices, in order. */
export async function addPageNumbers(doc: PDFDocument, indices: number[], options: NumberOptions, onProgress?: (share: number) => void): Promise<void> {
  const painter = await LabelPainter.open(doc);
  try {
    let shown = Date.now();
    for (const [order, index] of indices.entries()) {
      await painter.draw(doc.getPage(index), labelText(options, order, indices.length), options, index % 2 === 1);
      if (Date.now() - shown > 200) {
        onProgress?.((order + 1) / indices.length);
        await nextTask();
        shown = Date.now();
      }
    }
  } finally {
    painter.close();
  }
}
