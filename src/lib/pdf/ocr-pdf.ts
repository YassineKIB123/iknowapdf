/**
 * Makes scans searchable: reads every page that is only a picture and puts the words behind it, where
 * they can be found, selected and copied. The pages themselves stay as they are.
 */
import { degrees } from "pdf-lib";
import type { PDFDocument, PDFPage } from "pdf-lib";
import { inLanes } from "@/lib/background";
import { createOcrSession, OcrCancelled, toOcrCanvas, untilAborted, type OcrLanguage, type OcrLine } from "@/lib/ocr/ocr";
import { BLANK_WIDTH, BlankFont } from "./blank-font";
import { IDENTITY } from "./content-stream";
import { readPageSource, type SourceStream } from "./editor/page-source";
import { StreamEdits } from "./editor/take-out";
import { readPageContent, type Glyph, type PageContent } from "./layout/page-content";
import { looksLikeText } from "./layout/read-scan";
import { writeOver } from "./page-overlay";
import { loadPdfJs, openPdfForEditing, PDFJS_DOC_OPTIONS } from "./pdf-utils";
import { isGarbledTextLayer } from "./text-quality";

/* eslint-disable @typescript-eslint/no-explicit-any -- pdf.js is loaded as an untyped global script. */

export interface OcrPdfOptions {
  languages: OcrLanguage[];
  /** Also read pages that have been through OCR before, and replace what was found then. */
  again: boolean;
  /** Turn pages that were scanned sideways or upside down. */
  upright: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: OcrPdfProgress) => void;
}

export interface OcrPdfProgress {
  page: number;
  pageCount: number;
  /** 0-1 while the engine loads. */
  loading?: number;
}

export interface OcrPdfResult {
  /** Undefined when there was nothing to add. */
  bytes?: Uint8Array;
  /** Page numbers, from 1. */
  read: number[];
  hadText: number[];
  nothingFound: number[];
  turned: number[];
  /** Tesseract's confidence over all pages it read, 0-100. */
  confidence: number;
  text: string;
}

const letters = (text: string) => (text.match(/[\p{L}\p{N}]/gu) || []).length;
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/;
const CJK = /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;

/** A PDF stores Arabic the way it is seen: from left to right. Numbers keep their direction. */
export function asSeen(word: string): string {
  if (!RTL.test(word)) return word;
  const runs = word.match(/[\p{Script=Latin}\p{N}][\p{Script=Latin}\p{N}.,:/%-]*(?<=[\p{Script=Latin}\p{N}%])|[^\p{Script=Latin}\p{N}]\p{M}*/gu) ?? [word];
  return runs.reverse().join("");
}

interface Reading {
  lines: OcrLine[];
  confidence: number;
  /** Pixels per point. */
  scale: number;
  /** How far the page was turned to read it. */
  turn: Turn;
}

const amount = (r: Reading) => letters(r.lines.map((l) => l.text).join(""));
const isGood = (r: Reading) => r.confidence >= 65 && amount(r) >= 12;

type Turn = 0 | 90 | 180 | 270;

/** Lines of text leave stripes: level on an upright page, standing on one that was scanned sideways. */
function likelyTurns(canvas: HTMLCanvasElement): { turns: Turn[]; sure: boolean } {
  const share = 800 / Math.max(canvas.width, canvas.height);
  const small = document.createElement("canvas");
  const width = (small.width = Math.max(16, Math.round(canvas.width * share)));
  const height = (small.height = Math.max(16, Math.round(canvas.height * share)));
  const context = small.getContext("2d", { willReadFrequently: true });
  if (!context) return { turns: [0, 90, 270, 180], sure: false };
  context.imageSmoothingQuality = "high";
  context.drawImage(canvas, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  // How much the darkness changes from one row to the next, in narrow strips because a scan is never quite straight.
  const stripes = (along: number, across: number, at: (a: number, b: number) => number) => {
    const strip = Math.floor(across / 8);
    let sum = 0;
    for (let s = 0; s < 8; s++) {
      let before = 0;
      for (let a = 0; a < along; a++) {
        let dark = 0;
        for (let b = s * strip; b < (s + 1) * strip; b++) dark += 255 - data[at(a, b) * 4 + 1];
        if (a) sum += ((dark - before) / strip) ** 2;
        before = dark;
      }
    }
    return sum / along;
  };
  const ratio = (stripes(height, width, (y, x) => y * width + x) + 0.01) / (stripes(width, height, (x, y) => y * width + x) + 0.01);
  if (ratio > 1.8) return { turns: [0, 180], sure: true };
  if (ratio < 0.55) return { turns: [90, 270, 0, 180], sure: true };
  return { turns: [0, 90, 270, 180], sure: false };
}

function turnedCanvas(source: HTMLCanvasElement, turn: Turn, part = { x: 0, y: 0, width: source.width, height: source.height }): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = turn % 180 ? [part.height, part.width] : [part.width, part.height];
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Your browser couldn't create an image canvas.");
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((turn * Math.PI) / 180);
  context.drawImage(source, part.x, part.y, part.width, part.height, -part.width / 2, -part.height / 2, part.width, part.height);
  return canvas;
}

/** The part of the page with the most detail in it, to try a direction on. */
function busiestPart(canvas: HTMLCanvasElement) {
  const size = 48;
  const small = document.createElement("canvas");
  small.width = small.height = size * 4;
  const context = small.getContext("2d", { willReadFrequently: true });
  const width = Math.round(canvas.width * 0.4);
  const height = Math.round(canvas.height * 0.4);
  let best = { x: Math.round(canvas.width * 0.3), y: Math.round(canvas.height * 0.3), width, height };
  if (!context) return best;
  context.drawImage(canvas, 0, 0, small.width, small.height);
  let most = -1;
  for (let row = 0; row < 4; row++) {
    for (let column = 0; column < 4; column++) {
      const w = Math.round(small.width * 0.4);
      const { data } = context.getImageData(Math.round((small.width - w) * (column / 3)), Math.round((small.height - w) * (row / 3)), w, w);
      let detail = 0;
      for (let i = 4; i < data.length; i += 4) detail += Math.min(60, Math.abs(data[i + 1] - data[i - 3]));
      if (detail > most) {
        most = detail;
        best = { x: Math.round((canvas.width - width) * (column / 3)), y: Math.round((canvas.height - height) * (row / 3)), width, height };
      }
    }
  }
  return best;
}

/** Which parts of a page only a picture shows, or null when all of it is text already. */
function unread(content: PageContent, glyphs: Glyph[]): ((x: number, y: number) => boolean) | null {
  const area = content.width * content.height;
  const count = letters(glyphs.map((g) => g.text).join(""));
  if (count < 15 && (content.drawings.length || content.fills.length > 20)) return () => true; // letters drawn as shapes
  const sheets = content.pictures.filter((p) => {
    if (p.width < content.width * 0.4 || p.height < content.height * 0.08 || p.width * p.height < area * 0.08) return false;
    const inside = glyphs.filter((g) => g.x0 >= p.x && g.x1 <= p.x + p.width && g.y >= p.y && g.y <= p.y + p.height);
    // A scanner app's stamp or a page number doesn't make a scan readable.
    return letters(inside.map((g) => g.text).join("")) < 80;
  });
  if (!sheets.length) return null;
  if (count < 15) return () => true; // a scan can be made of strips
  return (x, y) => sheets.some((p) => x >= p.x && x <= p.x + p.width && y >= p.y && y <= p.y + p.height);
}

/** Takes out text that was never painted: what an earlier OCR put behind the scan. */
function removeHiddenText(doc: PDFDocument, page: PDFPage) {
  const source = readPageSource(doc, page, IDENTITY);
  const edits = new StreamEdits(doc, page, source, new Set());
  const modes = new Map<SourceStream, number[]>();
  const modesOf = (stream: SourceStream): number[] => {
    const known = modes.get(stream);
    if (known) return known;
    let mode = stream.form ? modesOf(stream.form.parent)[stream.form.index] : 0;
    const stack: number[] = [];
    const list = stream.ops.map(({ op, args }) => {
      if (op === "q") stack.push(mode);
      else if (op === "Q") mode = stack.pop() ?? mode;
      else if (op === "Tr") mode = Number(args[0]) || 0;
      return mode;
    });
    modes.set(stream, list);
    return list;
  };
  let changed = false;
  for (const { stream, index } of source.texts) {
    if (modesOf(stream)[index] !== 3) continue;
    const { op, args } = stream.ops[index];
    edits.set(stream, index, op === "'" ? "T*" : op === '"' ? `${args[0]} Tw ${args[1]} Tc T*` : "");
    changed = true;
  }
  if (changed) edits.apply([]);
}

const round = (v: number, digits = 3) => String(Number(v.toFixed(digits)));

/** The operators that write the lines, and the text they hold. */
function writeLines(font: BlankFont, name: string, { lines, scale }: Reading, height: number, wanted: (x: number, y: number, x0: number, x1: number, size: number) => boolean) {
  const out = ["3 Tr"];
  const text: string[] = [];
  for (const line of lines) {
    if (line.x1 <= line.x0) continue;
    const size = Math.min(200, Math.max(2, line.rowHeight ? line.rowHeight / 0.93 / scale : (line.y1 - line.y0) / 1.2 / scale));
    const middle = (line.x0 + line.x1) / 2;
    const tilt = Math.abs(line.tilt ?? 0) < 0.2 ? (line.tilt ?? 0) : 0;
    const baseline = (x: number) => ((line.baseline ?? line.y1 - (line.y1 - line.y0) * 0.2) + tilt * (x - middle)) / scale;
    const words = (line.words?.length ? line.words : [{ text: line.text, x0: line.x0, x1: line.x1 }])
      .filter((w) => w.x1 > w.x0 && wanted((w.x0 + w.x1) / 2 / scale, baseline((w.x0 + w.x1) / 2) - size * 0.3, w.x0 / scale, w.x1 / scale, size));
    if (!words.length) continue;
    text.push(words.map((w, i) => (i && !(CJK.test(words[i - 1].text.slice(-1)) && CJK.test(w.text[0])) ? " " : "") + w.text).join(""));

    // On a tilted line every word stands level at its own height. Turned text breaks into words in Firefox.
    out.push(`/${name} ${round(size, 2)} Tf`);
    const show = (string: string, x0: number, x1: number, y: number) => {
      // Stretched to be exactly as wide as the word in the picture.
      const stretch = ((x1 - x0) / scale / (string.length * BLANK_WIDTH * size)) * 100;
      out.push(`${round(stretch, 2)} Tz 1 0 0 1 ${round(x0 / scale, 2)} ${round(height - y, 2)} Tm ${font.write(string)} Tj`);
    };
    const seen = [...words].sort((a, b) => a.x0 - b.x0);
    seen.forEach((word, i) => {
      const next = seen[i + 1];
      const joined = next && CJK.test(word.text.slice(-1)) && CJK.test(next.text[0]);
      const end = next ? Math.min(word.x1, Math.max(next.x0 - 1, word.x0 + 1)) : word.x1;
      const y = baseline((word.x0 + word.x1) / 2);
      show(asSeen(word.text), word.x0, joined ? Math.max(end, next.x0) : end, y);
      if (next && !joined) show(" ", end, Math.max(next.x0, end + 1), y);
    });
  }
  return { operators: out.join("\n"), text: text.join("\n") };
}

export async function ocrPdf(data: Uint8Array, fileName: string, { languages, again, upright, signal, onProgress }: OcrPdfOptions): Promise<OcrPdfResult> {
  const { doc, bytes } = await openPdfForEditing(data, fileName);
  const pdfjs = await loadPdfJs();
  const pdf = await pdfjs.getDocument({ data: bytes.slice(), ...PDFJS_DOC_OPTIONS }).promise;
  const pageCount: number = pdf.numPages;
  let done = 0;
  let over = false;
  const report = (loading?: number) => !over && onProgress?.({ page: Math.min(done + 1, pageCount), pageCount, loading });
  // A file that is all text never downloads the engine.
  const session = createOcrSession(languages, report, signal);
  const font = new BlankFont(doc);
  const result: OcrPdfResult = { read: [], hadText: [], nothingFound: [], turned: [], confidence: 0, text: "" };
  const texts: string[] = [];
  let lastTurn: Turn = 0;
  let certainty = 0;

  /** The page as it is shown, up to 300 dpi when the scan has that much. */
  async function draw(page: any, sharpness: number) {
    const { width, height } = page.getViewport({ scale: 1 });
    const scale = Math.min(Math.max(3, Math.min(300 / 72, sharpness)), 4200 / Math.max(width, height), Math.sqrt(9_000_000 / (width * height)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Your browser couldn't create an image canvas.");
    await page.render({ canvasContext: context, viewport: page.getViewport({ scale }) }).promise;
    return { canvas, scale };
  }

  async function read(canvas: HTMLCanvasElement, scale: number, turn: Turn, part?: { x: number; y: number; width: number; height: number }, quick = false): Promise<Reading> {
    const turned = turnedCanvas(canvas, turn, part);
    const input = toOcrCanvas(turned, turned.width, turned.height);
    const share = input.width / turned.width;
    turned.width = turned.height = 0;
    try {
      return { ...(await session.readLines(input, quick)), scale: scale * share, turn };
    } finally {
      input.width = input.height = 0;
    }
  }

  /** Reads the page in the direction its text runs. */
  async function readScan(page: any, sharpness: number, mayTurn: boolean): Promise<Reading & { photo: boolean }> {
    const { canvas, scale } = await draw(page, sharpness);
    try {
      const photo = !looksLikeText(canvas);
      const { turns, sure } = mayTurn ? likelyTurns(canvas) : { turns: [0 as Turn], sure: true };
      const value = (r: Reading) => r.confidence * Math.min(200, amount(r));
      const part = busiestPart(canvas);
      /** The first direction that reads well, or else the best one. The likeliest goes first, the others follow together. */
      const firstGood = async (among: Turn[], look: (turn: Turn) => Promise<Reading>, good: (r: Reading) => boolean) => {
        const seen = [await look(among[0])];
        if (!good(seen[0])) seen.push(...(await Promise.all(among.slice(1).map(look))));
        return seen.find(good) ?? seen.reduce((best, r) => (value(r) > value(best) ? r : best));
      };
      const tryOut = async (among: Turn[]) => (await firstGood(among, (turn) => read(canvas, scale, turn, part, true), (r) => r.confidence >= 80 && amount(r) >= 40)).turn;
      if (photo) {
        // Mostly a photo. A quick look at a small copy tells whether there is anything to read in it.
        const small = document.createElement("canvas");
        const share = Math.min(1, 1600 / Math.max(canvas.width, canvas.height));
        small.width = Math.round(canvas.width * share);
        small.height = Math.round(canvas.height * share);
        small.getContext("2d")?.drawImage(canvas, 0, 0, small.width, small.height);
        const look = await firstGood(turns, (turn) => read(small, scale * share, turn, undefined, true), isGood);
        small.width = small.height = 0;
        if (look.confidence < 45 || amount(look) < 8) return { ...look, confidence: 0, photo };
        return { ...(await read(canvas, scale, look.turn)), photo };
      }
      const first = turns.includes(lastTurn) && (lastTurn || turns[0] === 0) ? lastTurn : await tryOut(turns.slice(0, 2));
      let best = await read(canvas, scale, first);
      if (!isGood(best) && mayTurn) {
        const other = await tryOut(sure && turns.length === 2 ? turns : [first, ...turns.filter((t) => t !== first)]);
        if (other !== first) {
          const again = await read(canvas, scale, other);
          if (value(again) > value(best)) best = again;
        }
      }
      return { ...best, photo };
    } finally {
      canvas.width = canvas.height = 0;
    }
  }

  /** Reads a page. What it returns writes the words into the file. */
  async function readPage(number: number): Promise<() => void> {
    const page: any = await pdf.getPage(number);
    try {
      const list = await page.getOperatorList();
      const optional = await pdf.getOptionalContentConfig().catch(() => null);
      const contentAt = (turn: number) =>
        readPageContent(list, page.getViewport({ scale: 1, rotation: (page.rotate + turn) % 360 }), pdfjs.OPS, (id) => (page.commonObjs.has(id) ? page.commonObjs.get(id) : null), optional ? (group: any) => optional.isVisible(group) : undefined);
      // What is there and right already.
      const textOf = (content: PageContent) => {
        const glyphs = content.glyphs.filter((g) => g.text.trim() && !(again && g.hidden));
        const names = [...new Set(glyphs.map((g) => g.font.name))];
        const garbled = glyphs.length > 0 && isGarbledTextLayer(glyphs.map((g) => ({ str: g.text, fontName: g.font.name, width: g.x1 - g.x0 })), new Map(names.map((n) => [n, n])));
        return garbled ? [] : glyphs;
      };
      const content = contentAt(0);
      const known = textOf(content);
      const open = unread(content, known);
      if (!open) {
        const same = letters(known.map((g) => g.text).join("")) ? result.hadText : result.nothingFound;
        return () => void same.push(number);
      }

      const sharpness = Math.max(0, ...content.pictures.map((p) => (p.pixels && p.width > content.width * 0.4 ? p.pixels[0] / p.width : 0)));
      const best = await readScan(page, sharpness, letters(known.map((g) => g.text).join("")) < 80);
      const readable = best.confidence >= (best.photo ? 60 : 35) && amount(best) >= 3;
      if (!readable) return () => void result.nothingFound.push(number);
      if (isGood(best)) lastTurn = best.turn;

      const target = doc.getPage(number - 1);
      const own = target.getRotation().angle;
      const turned = best.turn ? contentAt(best.turn) : content;
      const there = best.turn ? textOf(turned) : known;
      const place = best.turn ? unread(turned, there) ?? (() => true) : open;
      const wanted = (x: number, y: number, x0: number, x1: number, size: number) =>
        place(x, y) && !there.some((g) => (g.x0 + g.x1) / 2 > x0 && (g.x0 + g.x1) / 2 < x1 && Math.abs(g.y - (y + size * 0.3)) < size * 0.6);
      return () => {
        if (again) removeHiddenText(doc, target);
        target.setRotation(degrees((((own + best.turn) % 360) + 360) % 360));
        let text = "";
        writeOver(doc, target, font.ref, (name) => {
          const written = writeLines(font, name, best, turned.height, wanted);
          text = written.text;
          return written.operators;
        });
        if (!text) {
          target.setRotation(degrees(own));
          result.hadText.push(number);
          return;
        }
        if (best.turn && upright && isGood(best)) result.turned.push(number);
        else if (best.turn) target.setRotation(degrees(own));
        result.read.push(number);
        certainty += best.confidence;
        texts.push(text);
      };
    } finally {
      page.cleanup();
    }
  }

  try {
    report();
    const write: (() => void)[] = [];
    const pages = inLanes(pageCount, () => session.lanes, async (number) => {
      if (over) return;
      write[number - 1] = await readPage(number);
      done++;
      report();
    });
    await untilAborted(pages, signal);
    write.forEach((page) => page());
  } catch (error: unknown) {
    throw signal?.aborted ? new OcrCancelled() : error;
  } finally {
    over = true;
    session.terminate();
    void pdf.destroy();
  }
  if (result.read.length) {
    font.finish();
    result.bytes = await doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false });
    result.confidence = Math.round(certainty / result.read.length);
    result.text = texts.join("\n\n");
  }
  return result;
}
