/**
 * Lays out one line of text the same way on screen and in the saved file. The page editor and the
 * export both call `fillLine`; the export then reads where the browser put every word.
 */
import { readElement, type DrawItem } from "../office/display-list";
import { familyStack } from "../office/fonts";
import { PX, type LayoutHost } from "../office/layout-host";
import type { EditRun, EditStyle } from "./lines";
import type { OwnFont, OwnFonts } from "./own-fonts";

/** Room added between words and letters, in points, so that a line keeps the width it had. */
export interface Fit {
  word: number;
  letter: number;
}
export const NO_FIT: Fit = { word: 0, letter: 0 };

export interface LineText {
  runs: EditRun[];
  rtl: boolean;
  fit: Fit;
  /** Width the text should not pass while the spaces can still give way. */
  room?: number;
}

/** Scripts whose letters join or reorder: these need the complete font, not the PDF's own pieces. */
const JOINED = /[\u0590-\u08ff\u0900-\u0dff\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\ufb1d-\ufdff\ufe70-\ufefc]/;

interface Segment {
  text: string;
  own: OwnFont | null;
}

/** Splits a run where the PDF's own font lacks letters. */
function segments(run: EditRun, fonts: OwnFonts): Segment[] {
  const own = run.style.font ? fonts.get(run.style.font) : null;
  if (!own || JOINED.test(run.text)) return [{ text: run.text, own: null }];
  const out: Segment[] = [];
  const add = (text: string, font: OwnFont | null) => {
    const last = out[out.length - 1];
    if (last && last.own === font) last.text += text;
    else out.push({ text, own: font });
  };
  for (const part of run.text.match(/\s+|\S+/g) ?? []) {
    if (!part.trim()) add(part, out.length ? out[out.length - 1].own : own);
    else if (run.style.twin) for (const char of part) add(char, own.has(char) ? own : null);
    // In any other font a single foreign letter stands out more than a whole word.
    else add(part, [...part].every(own.has) ? own : null);
  }
  return out;
}

function styleSpan(span: HTMLElement, style: EditStyle, own: OwnFont | null, unit: number, fit: Fit) {
  const stack = familyStack(style.family);
  const css = span.style;
  css.fontFamily = own ? `"${own.id}", ${stack}` : stack;
  // The PDF's own bold font is bold by itself.
  css.fontWeight = !own && style.bold ? "700" : "400";
  css.fontStyle = !own && style.italic ? "italic" : "normal";
  css.fontSize = `${style.size * unit}px`;
  css.color = style.color;
  const gap = style.tracking + fit.letter;
  css.letterSpacing = Math.abs(gap) > 0.001 ? `${gap * unit}px` : "normal";
  css.verticalAlign = style.rise ? `${style.rise * unit}px` : "baseline";
  const lines = [style.underline && "underline", style.strike && "line-through"].filter(Boolean).join(" ");
  css.textDecorationLine = lines || "none";
  if (lines) {
    css.textDecorationThickness = `${Math.max(0.5, style.size * 0.055) * unit}px`;
    css.textUnderlineOffset = `${style.size * 0.0925 * unit}px`;
    css.textDecorationSkipInk = "none";
  }
}

/** Fills `box` with the text; `unit` is the number of pixels per point. */
export function fillLine(box: HTMLElement, line: Pick<LineText, "runs" | "rtl" | "fit">, unit: number, fonts: OwnFonts) {
  const doc = box.ownerDocument;
  const css = box.style;
  css.whiteSpace = "pre";
  css.width = "max-content";
  css.lineHeight = "normal";
  css.direction = line.rtl ? "rtl" : "ltr";
  css.wordSpacing = line.fit.word ? `${line.fit.word * unit}px` : "normal";
  const joined = line.runs.some((r) => JOINED.test(r.text));
  css.fontKerning = joined ? "auto" : "none";
  css.fontVariantLigatures = joined ? "normal" : "none";
  css.textRendering = "geometricPrecision";
  const spans = line.runs.flatMap((run) =>
    segments(run, fonts).map(({ text, own }) => {
      const span = doc.createElement("span");
      styleSpan(span, run.style, own, unit, line.fit);
      span.textContent = text;
      return span;
    })
  );
  // An empty line keeps the height of its text.
  if (line.runs[0] && !spans.some((s) => s.textContent)) {
    const { size, family } = line.runs[0].style;
    css.fontSize = `${size * unit}px`;
    css.fontFamily = familyStack(family);
  }
  box.replaceChildren(...spans);
}

/** Distance from the top of `box` to the baseline of its text, in pixels. */
export function baselineOf(box: HTMLElement): number {
  const marker = box.ownerDocument.createElement("span");
  marker.style.cssText = "display:inline-block;width:0;height:0;letter-spacing:0;word-spacing:0";
  box.prepend(marker);
  const base = marker.offsetTop + marker.offsetHeight;
  marker.remove();
  return base;
}

/** Loads every font the runs need, in the document of `host`. */
export async function loadLineFonts(host: Pick<LayoutHost, "fonts">, runs: EditRun[], fonts: OwnFonts, box: HTMLElement) {
  for (const id of new Set(runs.map((r) => r.style.font))) {
    const own = id ? await fonts.load(id) : null;
    if (own) await host.fonts.add(own.file).catch(() => undefined);
  }
  fillLine(box, { runs, rtl: false, fit: NO_FIT }, PX, fonts);
  await host.fonts.prepare(box);
}

const spacesIn = (text: string) => (text.match(/[ \u00a0]/g) ?? []).length;

/** The spacing that gives `runs` the width they have on the page. */
export function findFit(box: HTMLElement, runs: EditRun[], rtl: boolean, width: number, fonts: OwnFonts): Fit {
  fillLine(box, { runs, rtl, fit: NO_FIT }, PX, fonts);
  const joined = JOINED.test(runs.map((r) => r.text).join(""));
  const missing = width - box.getBoundingClientRect().width / PX;
  const text = runs.map((r) => r.text).join("");
  const size = Math.max(...runs.map((r) => r.style.size));
  const spaces = spacesIn(text);
  const word = spaces ? Math.max(-0.07 * size, Math.min(size * (joined ? 0.3 : 1.2), missing / spaces)) : 0;
  const rest = (missing - word * spaces) / Math.max(1, [...text].length);
  return { word, letter: Math.abs(rest) < 0.0005 * size || joined ? 0 : Math.max(-0.12 * size, Math.min(0.3 * size, rest)) };
}

/** Letter spacing belongs to the font it was measured for; other fonts go without. */
export function fitFor(fit: Fit, before: EditRun[], after: EditRun[]): Fit {
  const known = (s: EditStyle) => before.some(({ style: b }) => b.font === s.font && b.family === s.family && b.size === s.size && b.bold === s.bold && b.italic === s.italic);
  return !fit.letter || after.every((r) => known(r.style)) ? fit : { ...fit, letter: 0 };
}

/** Wide spaces of a justified line give way first when its text gets longer. */
export function settleFit(box: HTMLElement, line: LineText, unit: number, fonts: OwnFonts): Fit {
  fillLine(box, line, unit, fonts);
  if (!line.room || line.fit.word <= 0) return line.fit;
  const spaces = spacesIn(line.runs.map((r) => r.text).join(""));
  const over = box.getBoundingClientRect().width / unit - line.room;
  if (over < 0.05 || !spaces) return line.fit;
  const fit = { ...line.fit, word: Math.max(0, line.fit.word - over / spaces) };
  box.style.wordSpacing = `${fit.word * unit}px`;
  return fit;
}

export interface ComposedLine {
  /** Drawing commands in layout pixels (`PX` per point), from the left end of the line. */
  items: DrawItem[];
  baseline: number;
  width: number;
}

/** Lays the line out in the off-screen document and reads the result. */
export async function composeLine(host: LayoutHost, line: LineText, fonts: OwnFonts): Promise<ComposedLine> {
  const box = host.document.createElement("div");
  host.root.append(box);
  try {
    await loadLineFonts(host, line.runs, fonts, box);
    settleFit(box, line, PX, fonts);
    const baseline = baselineOf(box);
    const { items } = readElement(host, box);
    const levels = [...new Set([0, ...line.runs.map((r) => r.style.rise)])].map((rise) => baseline - rise * PX);
    // The browser reports text boxes, not baselines: the levels are known, so use those.
    let shift = 0;
    for (const item of items) {
      if (item.kind === "text" || item.kind === "picture-text") {
        const level = levels.reduce((a, b) => (Math.abs(b - item.baseline) < Math.abs(a - item.baseline) ? b : a));
        shift = level - item.baseline;
        item.baseline = level;
      } else if (item.kind === "line") {
        item.y1 += shift;
        item.y2 += shift;
      }
    }
    return { items, baseline, width: box.getBoundingClientRect().width / PX };
  } finally {
    box.remove();
  }
}
