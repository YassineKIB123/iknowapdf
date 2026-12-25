/**
 * A font without any ink, for text that is only there to be searched, selected and copied.
 * Every character is its own UTF-16 code, half as wide as the text is high.
 */
import { PDFString } from "pdf-lib";
import type { PDFDocument, PDFRef } from "pdf-lib";

/**
 * TrueType file with one glyph, 500 of 1000 units wide. Made with fontTools. Its outline is a line
 * there and back: Chrome skips single characters that have no size at all.
 */
const FILE =
  "AAEAAAAKAIAAAwAgT1MvMkT8Q7AAAAEoAAAAYGNtYXAADABzAAABkAAAADRnbHlm2V707wAAAcwAAAAaaGVhZC+x+e4AAACsAAAANmhoZWEFFgEuAAAA5AAAACRobXR4AfQAAAAAAYgAAAAGbG9jYQANAAAAAAHEAAAABm1heHAABAAFAAABCAAAACBuYW1lAwAO4wAAAegAAABGcG9zdAADAAAAAAIwAAAAIAABAAAAAQAA9SoW5V8PPPUAAwPoAAAAAOdTW1sAAAAA51NbWwAA/zgB9AMgAAAAAwACAAAAAAAAAAEAAAMg/zgAAAH0AAAAAAH0AAEAAAAAAAAAAAAAAAAAAAABAAEAAAACAAMAAQAAAAAAAgAAAAAAAAAAAAAAAAAAAAAAAwH0AZAABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAPz8/PwAAACAAIAMg/zgAAAMgAMgAAAAAAAAAAAAAAAAAAAAgAAAB9AAAAAAAAAAAAAIAAAADAAAAFAADAAEAAAAUAAQAIAAAAAQABAABAAAAIP//AAAAIP///+EAAQAAAAAAAAAAAA0AAAABAAD/OAH0AyAAAgAAFQEDAfT6yAPo/gwAAAAAAAADACoAAwABBAkAAQAOAAAAAwABBAkAAgAOAA4AAwABBAkABgAOAAAASQBLAEIAbABhAG4AawBSAGUAZwB1AGwAYQByAAAAAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==";

export const BLANK_WIDTH = 0.5;

const hex = (code: number) => code.toString(16).padStart(4, "0");

export class BlankFont {
  readonly ref: PDFRef;
  private readonly used = new Set<number>();

  constructor(private readonly doc: PDFDocument) {
    this.ref = doc.context.nextRef();
  }

  /** Remembers which characters appear, and returns the string that shows them. */
  write(text: string): string {
    const codes = Array.from({ length: text.length }, (_, i) => text.charCodeAt(i));
    for (const code of codes) this.used.add(code);
    return `<${codes.map(hex).join("")}>`;
  }

  /** Writes the font into the document, once all text is known. */
  finish() {
    const { context } = this.doc;
    if (!this.used.size) return;
    const file = Uint8Array.from(atob(FILE), (c) => c.charCodeAt(0));
    // Every character uses the second glyph.
    const toGlyph = new Uint8Array(65536 * 2).map((_, i) => i % 2);
    // Ranges must stay within one first byte.
    const ranges: [number, number][] = [];
    for (const code of [...this.used].sort((a, b) => a - b)) {
      const last = ranges[ranges.length - 1];
      if (last && code === last[1] + 1 && code >> 8 === last[1] >> 8) last[1] = code;
      else ranges.push([code, code]);
    }
    const map = ["/CIDInit /ProcSet findresource begin", "12 dict begin", "begincmap", "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def", "/CMapName /Adobe-Identity-UCS def", "/CMapType 2 def", "1 begincodespacerange", "<0000> <ffff>", "endcodespacerange"];
    for (let i = 0; i < ranges.length; i += 100) {
      const part = ranges.slice(i, i + 100);
      map.push(`${part.length} beginbfrange`, ...part.map(([a, b]) => `<${hex(a)}> <${hex(b)}> <${hex(a)}>`), "endbfrange");
    }
    map.push("endcmap", "CMapName currentdict /CMap defineresource pop", "end", "end");
    const descriptor = context.register(
      context.obj({ Type: "FontDescriptor", FontName: "IKBlank", Flags: 5, FontBBox: [0, -200, 500, 800], ItalicAngle: 0, Ascent: 800, Descent: -200, CapHeight: 700, StemV: 80, FontFile2: context.register(context.flateStream(file, { Length1: file.length })) })
    );
    const cid = context.register(
      context.obj({
        Type: "Font", Subtype: "CIDFontType2", BaseFont: "IKBlank", FontDescriptor: descriptor, DW: BLANK_WIDTH * 1000,
        CIDSystemInfo: { Registry: PDFString.of("Adobe"), Ordering: PDFString.of("Identity"), Supplement: 0 },
        CIDToGIDMap: context.register(context.flateStream(toGlyph)),
      })
    );
    const font = context.obj({ Type: "Font", Subtype: "Type0", BaseFont: "IKBlank", Encoding: "Identity-H", DescendantFonts: [cid], ToUnicode: context.register(context.flateStream(map.join("\n"))) });
    context.assign(this.ref, font);
  }
}
