/**
 * Takes things out of a page for real: glyphs, lines and pictures leave the file's content instead of
 * being covered. Forms that are used elsewhere too are copied before they change.
 */
import { PDFDict, PDFName, PDFRef, PDFStream } from "pdf-lib";
import type { PDFDocument, PDFObject, PDFPage } from "pdf-lib";
import { decodeStream, getPageContent, isName, parseContentStream, type ContentOp } from "../content-stream";
import type { Box, RawGlyph, Stroke } from "../layout/page-content";
import type { PageSource, SourceStream, TextMatch } from "./page-source";

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const short = (v: number) => String(Math.round(v * 1000) / 1000);

/** Changes to the streams of one page, applied together at the end. */
export class StreamEdits {
  private changes = new Map<SourceStream, Map<number, string>>();
  private objects = new Map<SourceStream, Map<string, PDFRef>>();

  /** `replaced` collects the pictures and forms this page doesn't draw any more. */
  constructor(private readonly doc: PDFDocument, private readonly page: PDFPage, private readonly source: PageSource, private readonly replaced: Set<string>) {}

  /** Replaces an operator, operands included. */
  set(stream: SourceStream, index: number, text: string) {
    let own = this.changes.get(stream);
    if (!own) this.changes.set(stream, (own = new Map()));
    own.set(index, text);
  }

  isGone = (stream: SourceStream, index: number) => this.changes.get(stream)?.get(index) === "";

  /** Makes an object available to the stream and returns its name. */
  addObject(stream: SourceStream, ref: PDFRef): string {
    let own = this.objects.get(stream);
    if (!own) this.objects.set(stream, (own = new Map()));
    const taken = stream.resources?.lookupMaybe(PDFName.of("XObject"), PDFDict);
    let n = own.size + 1;
    while (taken?.has(PDFName.of(`IK${n}`)) || own.has(`IK${n}`)) n++;
    own.set(`IK${n}`, ref);
    return `IK${n}`;
  }

  private rebuild(stream: SourceStream): Uint8Array {
    const own = this.changes.get(stream);
    if (!own) return stream.bytes;
    const chunks: Uint8Array[] = [];
    let from = 0;
    const known = xObjectsOf(stream.resources);
    for (const index of [...own.keys()].sort((a, b) => a - b)) {
      const op: ContentOp = stream.ops[index];
      const object = op.op === "Do" && isName(op.args[0]) ? known?.get(PDFName.of(op.args[0].name)) : undefined;
      if (object instanceof PDFRef) this.replaced.add(object.tag);
      chunks.push(stream.bytes.subarray(from, op.start), latin(` ${own.get(index)} `));
      from = op.end;
    }
    chunks.push(stream.bytes.subarray(from));
    return join(chunks);
  }

  private resources(stream: SourceStream): PDFDict {
    const { context } = this.doc;
    const own = this.objects.get(stream);
    const copy = (stream.resources?.clone(context) ?? context.obj({})) as PDFDict;
    if (!own) return copy;
    const known = stream.resources?.lookupMaybe(PDFName.of("XObject"), PDFDict);
    const xObjects = (known?.clone(context) ?? context.obj({})) as PDFDict;
    for (const [name, ref] of own) xObjects.set(PDFName.of(name), ref);
    copy.set(PDFName.of("XObject"), xObjects);
    return copy;
  }

  /** Writes everything back. `extra` are operators to run after the page's own, in its own coordinates. */
  apply(extra: { form: PDFRef; matrix: number[] }[]) {
    const { context } = this.doc;
    const depth = (s: SourceStream): number => (s.form ? 1 + depth(s.form.parent) : 0);
    for (;;) {
      const forms = [...new Set([...this.changes.keys(), ...this.objects.keys()])].filter((s) => s.form).sort((a, b) => depth(b) - depth(a));
      const stream = forms[0];
      if (!stream?.form) break;
      const copy = context.flateStream(this.rebuild(stream));
      for (const [key, value] of stream.form.stream.dict.entries()) {
        if (!["Length", "Filter", "DecodeParms", "DL"].includes(key.decodeText())) copy.dict.set(key, value as PDFObject);
      }
      copy.dict.set(PDFName.of("Resources"), this.resources(stream));
      const name = this.addObject(stream.form.parent, context.register(copy));
      this.set(stream.form.parent, stream.form.index, `/${name} Do`);
      this.changes.delete(stream);
      this.objects.delete(stream);
    }

    const root = this.source.page;
    // Whatever state the page's own content leaves behind must not reach what is added.
    let open = 0;
    let inText = false;
    root.ops.forEach(({ op }, i) => {
      if (op === "q") open++;
      else if (op === "Q") {
        if (open) open--;
        else this.set(root, i, "");
      } else if (op === "BT") inText = true;
      else if (op === "ET") inText = false;
    });
    const added = extra.map(({ form, matrix }) => `q ${matrix.map((v) => String(Math.round(v * 1e6) / 1e6)).join(" ")} cm /${this.addObject(root, form)} Do Q\n`);
    const bytes = join([latin("q\n"), this.rebuild(root), latin(`\n${inText ? "ET " : ""}${"Q ".repeat(open + 1)}\n`), latin(added.join(""))]);
    if (this.objects.has(root)) this.page.node.set(PDFName.of("Resources"), this.resources(root));
    this.page.node.set(PDFName.of("Contents"), context.register(context.flateStream(bytes)));
  }
}

const xObjectsOf = (resources: PDFDict | undefined) => resources?.lookupMaybe(PDFName.of("XObject"), PDFDict);

/** Resources can list a picture nothing draws any more: without this it would stay in the file. */
export function forgetReplaced(doc: PDFDocument, replaced: Set<string>) {
  if (!replaced.size) return;
  const { context } = doc;
  const key = PDFName.of("Resources");
  // Pages can share one list through their parents. Every page gets its own.
  const parents = new Set<PDFDict>();
  for (const { node } of doc.getPages()) {
    const resources = node.Resources();
    for (let up = node.Parent(); up; up = up.Parent()) parents.add(up);
    if (resources && !node.has(key)) node.set(key, context.getObjectRef(resources) ?? resources);
  }
  for (const node of parents) node.delete(key);

  const drawn = (bytes: Uint8Array | null) => (bytes ? parseContentStream(bytes) : []).flatMap(({ op, args }) => (op === "Do" && isName(args[0]) ? [args[0].name] : []));
  const clean = (owner: PDFDict, content: () => Uint8Array | null) => {
    const resources = owner.lookupMaybe(key, PDFDict);
    const known = xObjectsOf(resources);
    const listed = known?.entries().filter(([, ref]) => ref instanceof PDFRef && replaced.has(ref.tag)) ?? [];
    if (!resources || !known || !listed.length) return;
    const used = new Set(drawn(content()));
    // Forms without a list of their own use this one.
    for (const [name] of known.entries()) {
      const form = known.lookup(name);
      if (form instanceof PDFStream && !form.dict.has(key) && form.dict.get(PDFName.of("Subtype")) === PDFName.of("Form")) for (const inner of drawn(decodeStream(form))) used.add(inner);
    }
    const unused = listed.filter(([name]) => !used.has(name.decodeText()));
    if (!unused.length) return;
    const kept = known.clone(context) as PDFDict;
    for (const [name] of unused) kept.delete(name);
    const copy = resources.clone(context) as PDFDict;
    copy.set(PDFName.of("XObject"), kept);
    owner.set(key, copy);
  };
  for (const page of doc.getPages()) clean(page.node, () => getPageContent(page));
  for (const [, object] of context.enumerateIndirectObjects()) if (object instanceof PDFStream && object.dict.has(key)) clean(object.dict, () => decodeStream(object));
}

const latin = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
function join(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** Removes glyphs of one text operator; everything after them stays where it is. */
export function removeGlyphs(edits: StreamEdits, { use, bytes }: TextMatch, gone: Map<number, RawGlyph>) {
  const { args, op } = use.stream.ops[use.index];
  const byPart = new Map<number, [number, number, number][]>();
  for (const [index, [part, from, to]] of bytes) {
    const list = byPart.get(part);
    if (list) list.push([from, to, index]);
    else byPart.set(part, [[from, to, index]]);
  }
  const out: string[] = [];
  let skip = 0;
  let text = "";
  const flushText = () => {
    if (text) out.push(`<${text}>`);
    text = "";
  };
  const flushSkip = () => {
    if (Math.abs(skip) > 0.0005) out.push(short(skip));
    skip = 0;
  };
  use.parts.forEach((part, i) => {
    if (typeof part === "number") {
      flushText();
      skip += part;
      return;
    }
    for (const [from, to, index] of (byPart.get(i) ?? []).sort((a, b) => a[0] - b[0])) {
      const glyph = gone.get(index);
      if (glyph) {
        flushText();
        skip -= glyph.move;
      } else {
        flushSkip();
        text += hex(part.subarray(from, to));
      }
    }
  });
  flushText();
  flushSkip();
  const before = op === "'" ? "T* " : op === '"' ? `${args[0]} Tw ${args[1]} Tc T* ` : "";
  edits.set(use.stream, use.index, `${before}[${out.join(" ")}] TJ`);
  // The text a file gives for a group of glyphs would still say what was there.
  for (const { stream, index } of use.spans) {
    const span = stream.ops[index];
    const tag = typeof span.args[0] === "object" && span.args[0] && "name" in span.args[0] ? span.args[0].name.replace(/[^A-Za-z0-9_-]/g, "") : "Span";
    const props = span.args[1];
    const id = typeof props === "object" && props !== null && "dict" in props ? props.dict.get("MCID") : undefined;
    edits.set(stream, index, typeof id === "number" ? `/${tag} <</MCID ${id}>> BDC` : `/${tag} BMC`);
  }
}

/** Removes the parts of drawn paths that `test` picks. */
export function removePaths(edits: StreamEdits, source: PageSource, test: (box: Box) => boolean) {
  for (const path of source.paths) {
    if (path.clip) continue;
    const gone = path.parts.filter((p) => test(p.box));
    if (!gone.length) continue;
    for (const part of gone) for (let i = part.first; i <= part.last; i++) if (/^(m|l|c|v|y|h|re)$/.test(path.stream.ops[i].op)) edits.set(path.stream, i, "");
    if (gone.length === path.parts.length) edits.set(path.stream, path.index, "n");
  }
}

/** Removes lines that were drawn under or through text. */
export function removeStrokes(edits: StreamEdits, source: PageSource, strokes: Stroke[]) {
  if (!strokes.length) return;
  removePaths(edits, source, (b) =>
    strokes.some((s) => s.axis === "h" && Math.abs(b.y + b.height / 2 - s.at) < 0.4 && Math.abs(b.x - s.start) < 1.2 && Math.abs(b.x + b.width - s.end) < 1.2 && b.height < s.width + 1.2)
  );
}
