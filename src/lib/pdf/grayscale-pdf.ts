/**
 * Turns the colors of a PDF into shades of gray. The colors are changed where they are written, in
 * the text, drawings, gradients, pictures and comments, so text stays text and nothing gets blurry.
 */
import { PDFArray, PDFBool, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNull, PDFNumber, PDFObjectCopier, PDFRawStream, PDFRef, PDFStream, PDFString } from "pdf-lib";
import type { PDFContext, PDFObject, PDFPage } from "pdf-lib";
import { brightnessTable, encodeGrayJpeg } from "../image/gray-jpeg";
import { drawableSize, freeCanvas, newCanvas } from "../image/picture";
import { decodeSimpleJpeg, decodeWithPdfJs, filterNames } from "./compress-pdf";
import { decodeStream, getPageContent, isName, isString, numbersOf, parseContentStream } from "./content-stream";
import type { ContentOp, PdfOperand } from "./content-stream";
import { withoutLeftovers } from "./flatten-pdf";
import { loadPdfJs, openPdfForEditing, PDFJS_DOC_OPTIONS } from "./pdf-utils";
import { nextTask } from "@/lib/background";

export interface Grayscaled {
  bytes: Uint8Array;
  pageCount: number;
  /** There was no color to change. */
  already: boolean;
}

const N = (name: string) => PDFName.of(name);

interface Space {
  kind: "gray" | "rgb" | "cmyk" | "ink" | "pattern" | "other" | "unknown";
  /** The space as it is written, for the ones only PDF.js can work out. */
  object?: PDFObject;
  initial: number[];
  /** In the end these are printing inks, where 100 % black has to stay black. */
  inks?: boolean;
  base?: Space;
}
const GRAY: Space = { kind: "gray", initial: [0] };
const RGB: Space = { kind: "rgb", initial: [0, 0, 0] };
const CMYK: Space = { kind: "cmyk", initial: [0, 0, 0, 1], inks: true };
const UNKNOWN: Space = { kind: "unknown", initial: [] };

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const brightness = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;
const short = (value: number) => String(Math.round(clamp(value) * 1000) / 1000);

function resolved(context: PDFContext, object: PDFObject | undefined): PDFObject | undefined {
  return object instanceof PDFRef ? context.lookup(object) : object;
}

function spaceOf(context: PDFContext, written: PDFObject | undefined, depth = 0): Space {
  const object = resolved(context, written);
  if (depth > 5) return UNKNOWN;
  if (object instanceof PDFName) {
    const name = object.decodeText();
    return { DeviceGray: GRAY, G: GRAY, CalGray: GRAY, DeviceRGB: RGB, RGB, CalRGB: RGB, DeviceCMYK: CMYK, CMYK, Pattern: { kind: "pattern", initial: [] } as Space }[name] ?? UNKNOWN;
  }
  if (!(object instanceof PDFArray) || !object.size()) return UNKNOWN;
  const family = object.lookup(0);
  const name = family instanceof PDFName ? family.decodeText() : "";
  const under = () => spaceOf(context, object.get(name === "Indexed" || name === "I" || name === "Pattern" ? 1 : 2), depth + 1);
  const inks = (base: Space) => base.kind === "cmyk" || !!base.inks;
  switch (name) {
    case "ICCBased": {
      const profile = object.lookup(1);
      const count = profile instanceof PDFStream ? profile.dict.lookup(N("N")) : undefined;
      return { 1: GRAY, 3: RGB, 4: CMYK }[count instanceof PDFNumber ? count.asNumber() : 0] ?? UNKNOWN;
    }
    case "Indexed":
    case "I": {
      const base = under();
      return base.kind === "gray" ? GRAY : { kind: "other", object: written, initial: [0], inks: inks(base), base };
    }
    case "Separation": {
      const ink = object.lookup(1);
      const text = ink instanceof PDFName ? ink.decodeText() : "";
      if (text === "Black" || text === "All") return { kind: "ink", initial: [1] };
      return { kind: "other", object: written, initial: [1], inks: inks(under()) };
    }
    case "DeviceN": {
      const names = object.lookup(1);
      return { kind: "other", object: written, initial: Array(names instanceof PDFArray ? names.size() : 1).fill(1), inks: inks(under()) };
    }
    case "Lab":
      return { kind: "other", object: written, initial: [0, 0, 0] };
    case "Pattern":
      return { kind: "pattern", initial: [], base: object.size() > 1 ? under() : undefined };
    default:
      return spaceOf(context, family, depth + 1);
  }
}

/** Colors that can't be worked out by hand are painted on a sheet by PDF.js and read from there. */
class Samples {
  private wanted = new Map<string, { space: Space; values: number[]; gray: number }>();
  private black = 0;
  constructor(private readonly doc: PDFDocument) {}

  /** Gives a function that knows the gray after `paint`. */
  ask(space: Space, values: number[]): () => number {
    const all = values.length ? values : space.initial;
    if (space.kind === "rgb" && all.length >= 3) return () => brightness(clamp(all[0]), clamp(all[1]), clamp(all[2]));
    if (space.kind === "gray") return () => clamp(all[0] ?? 0);
    if (space.kind === "ink") return () => 1 - clamp(all[0] ?? 1);
    if (space.kind === "cmyk" && !all[0] && !all[1] && !all[2]) return () => 1 - clamp(all[3] ?? 0);
    const key = `${space.object?.toString() ?? space.kind} ${all.join(" ")}`;
    let sample = this.wanted.get(key);
    if (!sample) this.wanted.set(key, (sample = { space, values: all, gray: 0 }));
    const known = sample;
    return () => known.gray;
  }

  async paint() {
    const list = [...this.wanted.values()];
    if (!list.length) return;
    const across = 200;
    const cell = 4;
    const down = 600;
    const sheet = await PDFDocument.create();
    const copier = PDFObjectCopier.for(this.doc.context, sheet.context);
    const names = new Map<string, string>();
    const spaces = sheet.context.obj({}) as PDFDict;
    const all = [{ space: CMYK, values: [0, 0, 0, 1], gray: 0 }, ...list];
    for (let from = 0; from < all.length; from += across * down) {
      const part = all.slice(from, from + across * down);
      const height = Math.ceil(part.length / across) * cell;
      const page = sheet.addPage([across * cell, height]);
      const operators = part.map(({ space, values }, i) => {
        const key = space.object?.toString() ?? "";
        if (space.object && !names.has(key)) {
          names.set(key, `S${names.size}`);
          spaces.set(N(names.get(key)!), copier.copy(space.object));
        }
        return `${space.object ? `/${names.get(key)}` : "/DeviceCMYK"} cs ${values.join(" ")} scn ${(i % across) * cell} ${height - (Math.floor(i / across) + 1) * cell} ${cell} ${cell} re f`;
      });
      page.node.set(N("Resources"), sheet.context.obj({ ColorSpace: spaces }));
      page.node.set(N("Contents"), sheet.context.register(sheet.context.flateStream(operators.join("\n"))));
    }
    const pdfjs = await loadPdfJs();
    const pdf = await pdfjs.getDocument({ data: await sheet.save(), ...PDFJS_DOC_OPTIONS }).promise;
    try {
      for (let number = 1; number <= pdf.numPages; number++) {
        const page = await pdf.getPage(number);
        const viewport = page.getViewport({ scale: 1 });
        const [canvas, context] = newCanvas(viewport.width, viewport.height);
        await page.render({ canvasContext: context, viewport }).promise;
        const { data, width } = context.getImageData(0, 0, canvas.width, canvas.height);
        const part = all.slice((number - 1) * across * down, number * across * down);
        part.forEach((sample, i) => {
          const at = ((Math.floor(i / across) * cell + 1) * width + (i % across) * cell + 1) * 4;
          sample.gray = brightness(data[at], data[at + 1], data[at + 2]) / 255;
          if (sample === all[0]) this.black = sample.gray;
          if (sample.space.inks) sample.gray = this.inkGray(sample.gray);
        });
        freeCanvas(canvas);
      }
    } finally {
      void pdf.destroy();
    }
  }

  /** Black ink is shown as a very dark gray, but has to be black here. Lighter tones keep their brightness. */
  inkGray = (gray: number) => clamp(gray - this.black * ((1 - gray) / (1 - this.black)) ** 6);
}

/** A stream of drawing instructions, with the changes it needs. */
interface Sheet {
  bytes: Uint8Array;
  resources: PDFDict | undefined;
  changes: { start: number; end: number; text: () => string }[];
  write: (bytes: Uint8Array) => void;
}

interface State {
  fill: Space;
  stroke: Space;
}

const FULL_NAMES: Record<string, string> = {
  W: "Width", H: "Height", BPC: "BitsPerComponent", CS: "ColorSpace", F: "Filter", DP: "DecodeParms", D: "Decode", IM: "ImageMask", I: "Interpolate",
  AHx: "ASCIIHexDecode", A85: "ASCII85Decode", LZW: "LZWDecode", Fl: "FlateDecode", RL: "RunLengthDecode", CCF: "CCITTFaxDecode", DCT: "DCTDecode",
};
const FULL_SPACES: Record<string, string> = { G: "DeviceGray", RGB: "DeviceRGB", CMYK: "DeviceCMYK", I: "Indexed" };

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
}

/** Undoes the row filters of PNG, which many programs use inside PDFs too. */
function undoPredictor(data: Uint8Array, rowBytes: number, pixel: number, rows: number): Uint8Array | null {
  if (data.length < (rowBytes + 1) * rows) return null;
  const out = new Uint8Array(rowBytes * rows);
  for (let y = 0; y < rows; y++) {
    const from = y * (rowBytes + 1);
    const kind = data[from];
    if (kind > 4) return null;
    const to = y * rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const left = x >= pixel ? out[to + x - pixel] : 0;
      const up = y ? out[to + x - rowBytes] : 0;
      const corner = x >= pixel && y ? out[to + x - rowBytes - pixel] : 0;
      let guess = 0;
      if (kind === 1) guess = left;
      else if (kind === 2) guess = up;
      else if (kind === 3) guess = (left + up) >> 1;
      else if (kind === 4) {
        const [a, b, c] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)];
        guess = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      out[to + x] = data[from + 1 + x] + guess;
    }
  }
  return out;
}

class Grayscaler {
  private readonly context: PDFContext;
  private readonly samples: Samples;
  private readonly sheets: Sheet[] = [];
  private readonly later: (() => void | Promise<void>)[] = [];
  private readonly pictures: { stream: PDFRawStream; space: Space; put: (stream: PDFRawStream) => void }[] = [];
  private readonly known = new Set<PDFObject>();
  private names = 0;
  changed = 0;

  constructor(private readonly doc: PDFDocument) {
    this.context = doc.context;
    this.samples = new Samples(doc);
  }

  private read(object: PDFDict | undefined, key: string): PDFObject | undefined {
    return object?.lookup(N(key));
  }

  /** Makes something new available under a free name. */
  private lend(resources: PDFDict, kind: string, object: PDFObject): string {
    let own = resources.lookup(N(kind));
    if (!(own instanceof PDFDict)) resources.set(N(kind), (own = this.context.obj({})));
    const name = `IKG${++this.names}`;
    (own as PDFDict).set(N(name), object);
    return name;
  }

  scan(bytes: Uint8Array, resources: PDFDict | undefined, write: (bytes: Uint8Array) => void) {
    const sheet: Sheet = { bytes, resources, changes: [], write };
    const ops = parseContentStream(bytes);
    const stack: State[] = [];
    let state: State = { fill: GRAY, stroke: GRAY };
    const change = (op: ContentOp, text: () => string) => sheet.changes.push({ start: op.start, end: op.end, text });

    for (const op of ops) {
      const { args } = op;
      const last = args[args.length - 1];
      const numbers = args.filter((value): value is number => typeof value === "number");
      const stroke = op.op === op.op.toUpperCase();
      const side = stroke ? "stroke" : "fill";
      const paint = (gray: () => number) => change(op, () => `${short(gray())} ${stroke ? "G" : "g"}`);
      switch (op.op) {
        case "q":
          stack.push({ ...state });
          break;
        case "Q":
          state = stack.pop() ?? state;
          break;
        case "g":
        case "G":
          state[side] = GRAY;
          break;
        case "rg":
        case "RG":
          state[side] = GRAY;
          if (numbers.length >= 3) paint(this.samples.ask(RGB, numbers.slice(-3)));
          break;
        case "k":
        case "K":
          state[side] = GRAY;
          if (numbers.length >= 4) paint(this.samples.ask(CMYK, numbers.slice(-4)));
          break;
        case "cs":
        case "CS": {
          if (!isName(last)) break;
          const named = this.read(resources, "ColorSpace");
          const space = spaceOf(this.context, (named instanceof PDFDict && named.get(N(last.name))) || N(last.name));
          state[side] = space;
          if (!["gray", "pattern", "unknown"].includes(space.kind)) paint(this.samples.ask(space, []));
          break;
        }
        case "sc":
        case "SC":
        case "scn":
        case "SCN": {
          const space = state[side];
          if (isName(last)) {
            const pattern = (this.read(resources, "Pattern") as PDFDict | undefined)?.lookup(N(last.name));
            if (pattern) this.pattern(pattern, resources);
            if (numbers.length && space.base && space.base.kind !== "gray" && resources) {
              // A pattern without colors of its own is painted in this one.
              const name = this.lend(resources, "ColorSpace", this.context.obj(["Pattern", "DeviceGray"]));
              const gray = this.samples.ask(space.base, numbers);
              change(op, () => `/${name} ${stroke ? "CS" : "cs"} ${short(gray())} /${last.name} ${stroke ? "SCN" : "scn"}`);
            }
          } else if (space.kind === "unknown") {
            if (numbers.length === 3) paint(this.samples.ask(RGB, numbers));
            else if (numbers.length === 4) paint(this.samples.ask(CMYK, numbers));
          } else if (space.kind !== "gray" && numbers.length) paint(this.samples.ask(space, numbers));
          break;
        }
        case "sh": {
          const shading = isName(last) ? (this.read(resources, "Shading") as PDFDict | undefined)?.lookup(N(last.name)) : undefined;
          if (shading) this.shading(shading);
          break;
        }
        case "Do": {
          const objects = this.read(resources, "XObject");
          if (!(objects instanceof PDFDict) || !isName(last)) break;
          const ref = objects.get(N(last.name));
          const object = objects.lookup(N(last.name));
          if (!(object instanceof PDFStream)) break;
          if (this.read(object.dict, "Subtype") === N("Form")) this.form(object, ref instanceof PDFRef ? ref : undefined, resources);
          else if (object instanceof PDFRawStream) this.picture(object, (made) => (ref instanceof PDFRef ? this.context.assign(ref, made) : objects.set(N(last.name), this.context.register(made))));
          break;
        }
        case "INLINE_IMAGE": {
          const stream = this.inlinePicture(op, bytes, resources);
          if (!stream || !resources) break;
          let made: PDFRawStream | null = null;
          if (!this.picture(stream, (result) => (made = result))) break;
          change(op, () => (made ? `/${this.lend(resources, "XObject", this.context.register(made))} Do` : new TextDecoder("latin1").decode(bytes.subarray(op.start, op.end))));
          break;
        }
      }
    }
    if (sheet.changes.length) this.sheets.push(sheet);
    this.fonts(resources);
  }

  /** Letters that are drawings of their own can have colors. */
  private fonts(resources: PDFDict | undefined) {
    const fonts = this.read(resources, "Font");
    if (!(fonts instanceof PDFDict) || this.known.has(fonts)) return;
    this.known.add(fonts);
    for (const [name] of fonts.entries()) {
      const font = fonts.lookup(name);
      if (!(font instanceof PDFDict) || this.read(font, "Subtype") !== N("Type3") || this.known.has(font)) continue;
      this.known.add(font);
      const letters = this.read(font, "CharProcs");
      const own = this.read(font, "Resources");
      if (!(letters instanceof PDFDict)) continue;
      for (const [letter] of letters.entries()) {
        const ref = letters.get(letter);
        const stream = letters.lookup(letter);
        if (stream instanceof PDFStream) this.form(stream, ref instanceof PDFRef ? ref : undefined, own instanceof PDFDict ? own : resources);
      }
    }
  }

  form(stream: PDFStream, ref: PDFRef | undefined, inherited: PDFDict | undefined) {
    if (this.known.has(stream)) return;
    this.known.add(stream);
    const bytes = decodeStream(stream);
    const own = this.read(stream.dict, "Resources");
    if (!bytes) return;
    this.scan(bytes, own instanceof PDFDict ? own : inherited, (changed) => {
      const made = this.context.flateStream(changed);
      for (const [key, value] of stream.dict.entries()) if (!["Length", "Filter", "DecodeParms", "DL"].includes(key.decodeText())) made.dict.set(key, value);
      if (ref) this.context.assign(ref, made);
    });
  }

  private pattern(pattern: PDFObject, resources: PDFDict | undefined) {
    if (pattern instanceof PDFStream) {
      const ref = this.context.getObjectRef(pattern);
      this.form(pattern, ref, resources);
    } else if (pattern instanceof PDFDict) {
      const shading = this.read(pattern, "Shading");
      if (shading) this.shading(shading);
    }
  }

  /** Gradients: their color function is replaced by a table of grays. */
  private shading(shading: PDFObject) {
    const dict = shading instanceof PDFStream ? shading.dict : shading;
    if (!(dict instanceof PDFDict) || this.known.has(shading)) return;
    this.known.add(shading);
    const written = dict.get(N("ColorSpace"));
    const space = spaceOf(this.context, written);
    const shape = this.read(dict, "ShadingType");
    const rule = this.read(dict, "Function");
    if (!written || !rule || space.kind === "gray" || space.kind === "unknown" || (shape instanceof PDFNumber && shape.asNumber() === 1)) return;
    const single = rule instanceof PDFArray ? rule.lookup(0) : rule;
    const ruleDict = single instanceof PDFStream ? single.dict : single;
    const domain = numbersOf(dict.lookupMaybe(N("Domain"), PDFArray)) ?? (ruleDict instanceof PDFDict ? numbersOf(ruleDict.lookupMaybe(N("Domain"), PDFArray)) : null) ?? [0, 1];
    const [from, to] = domain;
    const steps = 256;
    const parts: Space = { kind: "other", object: this.context.obj(["Separation", "IKShade", written, dict.get(N("Function"))!]), initial: [1], inks: space.inks };
    const grays = Array.from({ length: steps }, (_, i) => this.samples.ask(parts, [from + ((to - from) * i) / (steps - 1)]));
    const background = numbersOf(dict.lookupMaybe(N("Background"), PDFArray));
    const behind = background ? this.samples.ask(space, background) : null;
    this.later.push(() => {
      const table = Uint8Array.from(grays, (gray) => Math.round(gray() * 255));
      const made = this.context.flateStream(table, { FunctionType: 0, Domain: [from, to], Range: [0, 1], Size: [steps], BitsPerSample: 8 });
      dict.set(N("Function"), this.context.register(made));
      dict.set(N("ColorSpace"), N("DeviceGray"));
      if (behind) dict.set(N("Background"), this.context.obj([+short(behind())]));
      this.changed++;
    });
  }

  /** Says whether the picture is going to change. */
  private picture(stream: PDFRawStream, put: (stream: PDFRawStream) => void): boolean {
    if (this.known.has(stream)) return false;
    this.known.add(stream);
    const { dict } = stream;
    if (this.read(dict, "ImageMask")?.toString() === "true") return false;
    const space = spaceOf(this.context, dict.get(N("ColorSpace")));
    if (space.kind === "gray") return false;
    const lookup = resolved(this.context, dict.get(N("ColorSpace")));
    if (space.base && lookup instanceof PDFArray) {
      // Pictures with a color table: only the table changes.
      const highest = lookup.lookup(2);
      const count = highest instanceof PDFNumber ? Math.min(255, highest.asNumber()) + 1 : 0;
      const grays = Array.from({ length: count }, (_, i) => this.samples.ask(space, [i]));
      this.later.push(() => {
        const table = grays.map((gray) => Math.round(gray() * 255).toString(16).padStart(2, "0")).join("");
        const made = PDFRawStream.of(dict.clone(), stream.contents);
        made.dict.set(N("ColorSpace"), this.context.obj(["Indexed", "DeviceGray", count - 1, PDFHexString.of(table)]));
        put(made);
        this.changed++;
      });
      return true;
    }
    this.pictures.push({ stream, space, put });
    return true;
  }

  /** A picture that is written between the drawing instructions, as an object of its own. */
  private inlinePicture(op: ContentOp, bytes: Uint8Array, resources: PDFDict | undefined): PDFRawStream | null {
    const text = new TextDecoder("latin1").decode(bytes.subarray(op.start, op.end));
    const start = /\sID\s/.exec(text);
    if (!start) return null;
    const convert = (value: PdfOperand, names: Record<string, string>): PDFObject => {
      if (isName(value)) return N(names[value.name] ?? value.name);
      if (isString(value)) return PDFHexString.of(Array.from(value.bytes, (b) => b.toString(16).padStart(2, "0")).join(""));
      if (Array.isArray(value)) return this.context.obj(value.map((entry) => convert(entry, names)));
      if (value && typeof value === "object" && "dict" in value) return this.context.obj(Object.fromEntries([...value.dict].map(([key, entry]) => [key, convert(entry, names)])));
      return typeof value === "number" ? PDFNumber.of(value) : typeof value === "boolean" ? PDFBool[value ? "True" : "False"] : PDFNull;
    };
    const dict = this.context.obj({ Type: "XObject", Subtype: "Image" }) as PDFDict;
    for (let i = 0; i + 1 < op.args.length; i += 2) {
      const key = op.args[i];
      if (!isName(key)) return null;
      const name = FULL_NAMES[key.name] ?? key.name;
      dict.set(N(name), convert(op.args[i + 1], name === "ColorSpace" ? FULL_SPACES : FULL_NAMES));
    }
    const space = dict.get(N("ColorSpace"));
    const named = this.read(resources, "ColorSpace");
    if (space instanceof PDFName && named instanceof PDFDict && named.has(space)) dict.set(N("ColorSpace"), named.get(space)!);
    const from = op.start + start.index + 4;
    return PDFRawStream.of(dict, bytes.slice(from, Math.max(from, op.end - 3)));
  }

  /** Colors that are written in a list: the frame of a comment, the background of a field. */
  private list(dict: PDFDict, key: string) {
    const values = numbersOf(dict.lookupMaybe(N(key), PDFArray));
    if (!values || values.length < 3) return;
    const gray = this.samples.ask(values.length === 3 ? RGB : CMYK, values);
    this.later.push(() => {
      dict.set(N(key), this.context.obj([+short(gray())]));
      this.changed++;
    });
  }

  annotation(dict: PDFDict, fields: PDFDict | undefined) {
    const looks = this.read(dict, "AP");
    if (looks instanceof PDFDict) {
      for (const [key] of looks.entries()) {
        const look = looks.lookup(key);
        const streams = look instanceof PDFDict ? look.entries().map(([state, value]) => [value, look.lookup(state)] as const) : [[looks.get(key), look] as const];
        for (const [ref, stream] of streams) if (stream instanceof PDFStream) this.form(stream, ref instanceof PDFRef ? ref : undefined, fields);
      }
    }
    for (const key of ["C", "IC"]) this.list(dict, key);
    const parts = this.read(dict, "MK");
    if (parts instanceof PDFDict) for (const key of ["BC", "BG"]) this.list(parts, key);
  }

  /** The font line of fields has the color of what gets typed in. */
  typing(dict: PDFDict) {
    const line = dict.lookup(N("DA"));
    if (!(line instanceof PDFString || line instanceof PDFHexString)) return;
    const bytes = line.asBytes();
    this.scan(bytes, undefined, (changed) => dict.set(N("DA"), PDFHexString.of(Array.from(changed, (b) => b.toString(16).padStart(2, "0")).join(""))));
  }

  async finish(onPicture: (done: number, total: number) => void, signal?: AbortSignal) {
    await this.samples.paint();
    for (const act of this.later) await act();
    for (const [i, { stream, space, put }] of this.pictures.entries()) {
      signal?.throwIfAborted();
      onPicture(i, this.pictures.length);
      // A damaged picture stays as it is.
      const made = await this.convert(stream, space).catch(() => null);
      if (!made) continue;
      put(made);
      this.changed++;
    }
    for (const { bytes, changes, write } of this.sheets) {
      const chunks: BlobPart[] = [];
      let at = 0;
      for (const { start, end, text } of changes) {
        chunks.push(bytes.subarray(at, start) as BlobPart, Uint8Array.from(` ${text()} `, (c) => c.charCodeAt(0)) as BlobPart);
        at = end;
      }
      chunks.push(bytes.subarray(at) as BlobPart);
      write(new Uint8Array(await new Blob(chunks).arrayBuffer()));
      this.changed++;
    }
  }

  private number(dict: PDFDict, key: string): number {
    const value = this.read(dict, key);
    return value instanceof PDFNumber ? value.asNumber() : 0;
  }

  /** Plain 8-bit RGB, straight from the bytes of the file. */
  private plainPixels(stream: PDFRawStream, width: number, height: number): Uint8Array | null {
    const { dict } = stream;
    if (this.number(dict, "BitsPerComponent") !== 8 || filterNames(dict).some((name) => !["FlateDecode", "Fl", "ASCII85Decode", "ASCIIHexDecode", "RunLengthDecode"].includes(name))) return null;
    const settings = this.read(dict, "DecodeParms");
    const predictor = settings instanceof PDFDict ? this.number(settings, "Predictor") : 0;
    if (settings && !(settings instanceof PDFDict)) return null;
    if (predictor === 2 || (predictor > 9 && ((settings instanceof PDFDict && this.number(settings, "Colors") !== 3) || this.number(settings as PDFDict, "Columns") !== width))) return null;
    const data = decodeStream(stream);
    if (!data) return null;
    return predictor > 9 ? undoPredictor(data, width * 3, 3, height) : data.length >= width * height * 3 ? data : null;
  }

  private async convert(stream: PDFRawStream, space: Space): Promise<PDFRawStream | null> {
    const { dict } = stream;
    const [width, height] = [this.number(dict, "Width"), this.number(dict, "Height")];
    if (!(width > 0 && height > 0)) return null;
    const colorKey = numbersOf(dict.lookupMaybe(N("Mask"), PDFArray));
    const decode = numbersOf(dict.lookupMaybe(N("Decode"), PDFArray));
    const lossy = filterNames(dict).some((name) => name === "DCTDecode" || name === "JPXDecode");
    let size = { width, height };
    let gray: Uint8Array;
    let clear: Uint8Array | null = null;

    const plain = space.kind === "rgb" ? this.plainPixels(stream, width, height) : null;
    if (plain) {
      gray = new Uint8Array(width * height);
      const curve = decode?.length === 6 && decode.some((value, i) => value !== i % 2) ? [0, 1, 2].map((c) => Uint8Array.from({ length: 256 }, (_, v) => Math.round(clamp(decode[c * 2] + ((decode[c * 2 + 1] - decode[c * 2]) * v) / 255) * 255))) : null;
      if (colorKey?.length === 6) clear = new Uint8Array(width * height).fill(255);
      for (let i = 0, k = 0; i < gray.length; i++, k += 3) {
        let [r, g, b] = [plain[k], plain[k + 1], plain[k + 2]];
        if (clear && colorKey && r >= colorKey[0] && r <= colorKey[1] && g >= colorKey[2] && g <= colorKey[3] && b >= colorKey[4] && b <= colorKey[5]) clear[i] = 0;
        if (curve) [r, g, b] = [curve[0][r], curve[1][g], curve[2][b]];
        gray[i] = brightness(r, g, b) + 0.5;
      }
    } else {
      if (colorKey) return null;
      size = drawableSize(width, height);
      const picture = { stream, width, height };
      const canvas = (await decodeSimpleJpeg(picture, size.width, size.height)) ?? (await decodeWithPdfJs(this.doc, picture, size.width, size.height));
      const context = canvas.getContext("2d")!;
      gray = new Uint8Array(size.width * size.height);
      // In stripes, so that large scans don't need all their memory twice.
      for (let y = 0; y < size.height; y += 512) {
        const { data } = context.getImageData(0, y, size.width, Math.min(512, size.height - y));
        for (let i = 0, k = y * size.width; i < data.length; i += 4) gray[k++] = (space.inks ? this.samples.inkGray(brightness(data[i], data[i + 1], data[i + 2]) / 255) * 255 : brightness(data[i], data[i + 1], data[i + 2])) + 0.5;
      }
      freeCanvas(canvas);
    }

    const make = (contents: Uint8Array, entries: Record<string, unknown>) => {
      const made = PDFRawStream.of(dict.clone(), contents);
      for (const key of ["Filter", "DecodeParms", "Decode", "Alternates", "Metadata", "Intent"]) made.dict.delete(N(key));
      for (const [key, value] of Object.entries({ Width: size.width, Height: size.height, BitsPerComponent: 8, ColorSpace: "DeviceGray", ...entries })) made.dict.set(N(key), this.context.obj(value as never));
      return made;
    };
    let result: PDFRawStream;
    if (lossy) {
      const table = filterNames(dict).length === 1 && space.kind === "rgb" ? brightnessTable(stream.contents) : null;
      result = make(encodeGrayJpeg(gray, size.width, size.height, table ?? undefined), { Filter: "DCTDecode" });
    } else {
      const [packed, settings] = await this.packed(gray, size.width, size.height);
      result = make(packed, { Filter: "FlateDecode", ...settings });
    }
    if (clear) result.dict.set(N("Mask"), this.context.register(await this.stencil(clear, width, height)));
    const mask = this.read(dict, "SMask");
    const matte = mask instanceof PDFRawStream ? numbersOf(mask.dict.lookupMaybe(N("Matte"), PDFArray)) : null;
    if (mask instanceof PDFRawStream && matte && matte.length >= 3) {
      const copy = PDFRawStream.of(mask.dict.clone(), mask.contents);
      copy.dict.set(N("Matte"), this.context.obj([+short(brightness(matte[0], matte[1], matte[2]))]));
      result.dict.set(N("SMask"), this.context.register(copy));
    }
    return result;
  }

  /** The see-through parts of a picture, one bit per dot. 1 means clear. */
  private async stencil(shown: Uint8Array, width: number, height: number): Promise<PDFRawStream> {
    const row = Math.ceil(width / 8);
    const bits = new Uint8Array(row * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (!shown[y * width + x]) bits[y * row + (x >> 3)] |= 128 >> (x & 7);
    return this.context.stream(await deflate(bits), { Type: "XObject", Subtype: "Image", Width: width, Height: height, ImageMask: true, BitsPerComponent: 1, Filter: "FlateDecode" }) as PDFRawStream;
  }

  /** Photos pack better as the difference to the row above, screenshots as they are. A few rows tell which. */
  private async packed(gray: Uint8Array, width: number, height: number): Promise<[Uint8Array, Record<string, unknown>]> {
    const filtered = (rows: number) => {
      const out = new Uint8Array((width + 1) * rows);
      for (let y = 0; y < rows; y++) {
        out[y * (width + 1)] = 4;
        for (let x = 0; x < width; x++) {
          const at = y * width + x;
          const left = x ? gray[at - 1] : 0;
          const up = y ? gray[at - width] : 0;
          const corner = x && y ? gray[at - width - 1] : 0;
          const [a, b, c] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)];
          out[y * (width + 1) + 1 + x] = gray[at] - (a <= b && a <= c ? left : b <= c ? up : corner);
        }
      }
      return out;
    };
    const rows = Math.min(height, Math.max(1, Math.ceil(400_000 / width)));
    const [plain, better] = await Promise.all([deflate(gray.subarray(0, rows * width)), deflate(filtered(rows))]);
    if (better.length >= plain.length) return [rows === height ? plain : await deflate(gray), {}];
    return [rows === height ? better : await deflate(filtered(height)), { DecodeParms: { Predictor: 15, Colors: 1, BitsPerComponent: 8, Columns: width } }];
  }
}

/** Pages on which something still has a color. */
async function coloredPages(bytes: Uint8Array, onPage: (done: number, total: number) => void, only?: number[], signal?: AbortSignal): Promise<number[]> {
  const pdfjs = await loadPdfJs();
  const pdf = await pdfjs.getDocument({ data: bytes.slice(), ...PDFJS_DOC_OPTIONS }).promise;
  const found: number[] = [];
  try {
    const list = only ?? Array.from({ length: pdf.numPages }, (_, i) => i + 1);
    for (const [i, number] of list.entries()) {
      signal?.throwIfAborted();
      onPage(i, list.length);
      const page = await pdf.getPage(number);
      const { width, height } = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 500 / Math.max(width, height) });
      const [canvas, context] = newCanvas(viewport.width, viewport.height);
      await page.render({ canvasContext: context, viewport }).promise;
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let dots = 0;
      for (let k = 0; k < data.length && dots < 4; k += 4) if (Math.max(data[k], data[k + 1], data[k + 2]) - Math.min(data[k], data[k + 1], data[k + 2]) > 14) dots++;
      if (dots > 3) found.push(number);
      freeCanvas(canvas);
      page.cleanup();
    }
    return found;
  } finally {
    void pdf.destroy();
  }
}

/** A layer on top that takes the color out of everything below it. For the rare things that can't be changed themselves. */
function coverColors(doc: PDFDocument, index: number) {
  const { context } = doc;
  const page = doc.getPage(index);
  const { x, y, width, height } = page.getMediaBox();
  const content = getPageContent(page);
  const resources = (page.node.Resources()?.clone(context) ?? context.obj({})) as PDFDict;
  const states = (resources.lookupMaybe(N("ExtGState"), PDFDict)?.clone(context) ?? context.obj({})) as PDFDict;
  states.set(N("IKSat"), context.obj({ Type: "ExtGState", BM: "Saturation", ca: 1, CA: 1 }));
  resources.set(N("ExtGState"), states);
  page.node.set(N("Resources"), resources);
  // The paper needs a color of its own, or it would turn gray as well.
  const [before, after] = [`q 1 g ${x} ${y} ${width} ${height} re f Q q\n`, `\nQ q /IKSat gs 0.5 0.5 0.5 rg ${x} ${y} ${width} ${height} re f Q`].map((text) => new TextEncoder().encode(text));
  const all = new Uint8Array(before.length + content.length + after.length);
  all.set(before);
  all.set(content, before.length);
  all.set(after, before.length + content.length);
  page.node.set(N("Contents"), context.register(context.flateStream(all)));
  page.node.set(N("Group"), context.obj({ Type: "Group", S: "Transparency", CS: "DeviceRGB" }));
}

const SAVE = { useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false };

export async function grayscalePdf(data: Uint8Array, name: string, onProgress: (text: string, share?: number) => void, signal?: AbortSignal): Promise<Grayscaled> {
  onProgress("Looking for colors…");
  const { doc } = await openPdfForEditing(data, name);
  const { context } = doc;
  const work = new Grayscaler(doc);
  const form = doc.catalog.lookupMaybe(N("AcroForm"), PDFDict);
  const shared = form?.lookupMaybe(N("DR"), PDFDict);
  const pageCount = doc.getPageCount();
  const written = new Map<string, PDFRef>();
  const contents: [PDFPage, PDFRef][] = [];
  for (const [i, page] of doc.getPages().entries()) {
    signal?.throwIfAborted();
    if (i % 20 === 19) {
      onProgress("Looking for colors…", i / pageCount);
      await nextTask();
    }
    const resources = page.node.Resources();
    // Pages can share their content. It is changed once.
    const key = `${page.node.get(N("Contents"))?.toString()} ${resources?.toString().slice(0, 4000)}`;
    let ref = written.get(key);
    if (!ref) {
      const target = (ref = context.nextRef());
      written.set(key, ref);
      work.scan(getPageContent(page), resources, (bytes) => context.assign(target, context.flateStream(bytes)));
    }
    contents.push([page, ref]);
    for (const entry of page.node.Annots()?.asArray() ?? []) {
      const dict = resolved(context, entry);
      if (dict instanceof PDFDict) work.annotation(dict, shared);
    }
    page.node.delete(N("Thumb"));
  }
  for (const [, object] of context.enumerateIndirectObjects()) if (object instanceof PDFDict && object.has(N("DA"))) work.typing(object);
  if (form && !context.getObjectRef(form)) work.typing(form);

  await work.finish((done, total) => onProgress(`Changing picture ${done + 1} of ${total}…`, done / total), signal);
  if (!work.changed) return { bytes: data, pageCount, already: true };
  for (const [page, ref] of contents) if (context.lookup(ref)) page.node.set(N("Contents"), ref);

  onProgress("Saving…");
  let bytes = await withoutLeftovers(await doc.save(SAVE));
  const check = (done: number, total: number) => onProgress(`Checking page ${done + 1} of ${total}…`, done / total);
  const left = await coloredPages(bytes, check, undefined, signal);
  if (left.length) {
    for (const number of left) coverColors(doc, number - 1);
    bytes = await withoutLeftovers(await doc.save(SAVE));
  }
  return { bytes, pageCount, already: false };
}
