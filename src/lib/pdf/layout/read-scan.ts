/**
 * Scanned pages: turns what OCR reads into the same pieces of text a normal page has, and finds the
 * lines and pictures around it, so tables, logos and photos survive.
 */
import type { OcrLanguage, OcrLine } from "@/lib/ocr/ocr";
import { TextRuler } from "./doc-fonts";
import type { Box, PageContent, PdfFont, Picture, Stroke } from "./page-content";
import { isRtl, type Piece, type TextStyle, type Unit } from "./text-pieces";

const SCAN_FONT: PdfFont = { name: "", bold: false, italic: false, kind: "sans-serif", type3: false };

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** How dark each line is for its length and size: bold text is darker. */
function darkness(canvas: HTMLCanvasElement, lines: OcrLine[], sizes: number[], scale: number): number[] {
  const g = canvas.getContext("2d", { willReadFrequently: true });
  return lines.map((l, i) => {
    const x = Math.max(0, Math.round(l.x0));
    const y = Math.max(0, Math.round(l.y0));
    const width = Math.min(canvas.width - x, Math.round(l.x1) - x);
    const height = Math.min(canvas.height - y, Math.round(l.y1) - y);
    if (!g || width < 4 || height < 4) return 0;
    const { data } = g.getImageData(x, y, width, height);
    let dark = 0;
    for (let at = 0; at < data.length; at += 4) if (data[at] * 0.3 + data[at + 1] * 0.59 + data[at + 2] * 0.11 < 128) dark++;
    return dark / (width * sizes[i] * scale);
  });
}

/** `scale` is pixels per point of `canvas`, which was read; `region` is where it sits on the page. */
export async function ocrPieces(source: OcrLine[], canvas: HTMLCanvasElement, scale: number, region: Box, paragraphOffset = 0): Promise<Piece[]> {
  const height = (l: OcrLine) => Math.min(72, Math.max(5, l.rowHeight ? l.rowHeight / 0.93 / scale : (l.y1 - l.y0) / 1.2 / scale));
  // A title right above a paragraph is often read as its first line.
  let paragraph = 0;
  const lines = source.map((l, i) => {
    const before = source[i - 1];
    if (before) {
      const own = source.filter((o) => o.paragraph === l.paragraph);
      const usual = median(own.slice(1).map((o, k) => o.y1 - own[k].y1));
      const parts = l.paragraph !== before.paragraph || Math.abs(height(l) - height(before)) > Math.max(height(l), height(before)) * 0.2 || (own.length > 2 && l.y1 - before.y1 > usual * 1.45);
      if (parts) paragraph++;
    }
    return { ...l, paragraph };
  });
  const sizes = lines.map(height);
  // One size per paragraph, and the same size for paragraphs that are nearly equal: row heights wobble.
  const byParagraph = new Map<number, number[]>();
  lines.forEach((l, i) => byParagraph.set(l.paragraph, [...(byParagraph.get(l.paragraph) ?? []), sizes[i]]));
  const levels: number[] = [];
  const level = new Map<number, number>();
  for (const [paragraph, own] of [...byParagraph].sort((a, b) => b[1].length - a[1].length)) {
    const size = median(own);
    let near = levels.find((l) => Math.abs(l - size) < l * 0.14);
    if (near === undefined) levels.push((near = Math.round(size * 2) / 2));
    level.set(paragraph, near);
  }

  // Narrow letters mean a face like Times; the exact size is the one that gives the lines their width.
  const ruler = new TextRuler();
  await ruler.load([{ look: "IKSans", bold: false, italic: false }, { look: "IKSerif", bold: false, italic: false }]);
  const widths = (look: string) => lines.map((l) => (l.text.length >= 12 && !isRtl(l.text) ? (l.x1 - l.x0) / scale / ((ruler.width(l.text, look, false, false) ?? 0) * level.get(l.paragraph)!) : 0));
  const [sans, serif] = [widths("IKSans"), widths("IKSerif")];
  ruler.dispose();
  const typical = median(sans.filter((r) => r > 0 && r < 3));
  const roman = typical > 0 && typical < 0.94;
  const fit = new Map<number, number>();
  for (const size of levels) {
    const own = (roman ? serif : sans).filter((r, i) => r > 0 && r < 3 && level.get(lines[i].paragraph) === size);
    fit.set(size, own.length ? Math.round(size * Math.min(1.12, Math.max(0.88, median(own))) * 2) / 2 : size);
  }
  const ink = darkness(canvas, lines, lines.map((l) => level.get(l.paragraph)!), scale);
  const usualInk = median(ink.filter((d, i) => d > 0 && lines[i].text.length >= 12));

  const pieces: Piece[] = [];
  for (const [index, line] of lines.entries()) {
    const size = fit.get(level.get(line.paragraph)!)!;
    const bold = lines.length >= 4 && ink[index] > usualInk * 1.3 && line.text.length < 100;
    const style: TextStyle = { font: { ...SCAN_FONT, name: roman ? "Times New Roman" : "", kind: roman ? "serif" : "sans-serif", bold }, size, color: "#000000", tracking: 0 };
    const y = region.y + (line.baseline ?? line.y1 - (line.y1 - line.y0) * 0.2) / scale;
    const rtl = isRtl(line.text);
    const words = line.words?.length ? line.words : line.text.split(" ").map((text, i, all) => {
      const width = (line.x1 - line.x0) / all.length;
      const at = rtl ? all.length - 1 - i : i;
      return { text, x0: line.x0 + at * width, x1: line.x0 + (at + 0.9) * width };
    });
    // Words far apart belong to different cells.
    const groups: (typeof words)[] = [];
    for (const word of words) {
      const last = groups[groups.length - 1]?.at(-1);
      const gap = last ? Math.max(word.x0 - last.x1, last.x0 - word.x1) / scale : Infinity;
      if (gap > size * 1.8) groups.push([word]);
      else groups[groups.length - 1].push(word);
    }
    for (const group of groups) {
      const units: Unit[] = [];
      group.forEach((word, i) => {
        const x0 = region.x + word.x0 / scale;
        const x1 = region.x + word.x1 / scale;
        if (i) units.push({ text: " ", x0: Math.min(x1, units[units.length - 1].x1), x1: Math.max(x0, units[units.length - 1].x0), style });
        const chars = [...word.text];
        const step = (x1 - x0) / chars.length;
        chars.forEach((text, k) => units.push(rtl ? { text, x0: x1 - (k + 1) * step, x1: x1 - k * step, style } : { text, x0: x0 + k * step, x1: x0 + (k + 1) * step, style }));
      });
      const spans = group.map((w): [number, number] => [region.x + w.x0 / scale, region.x + w.x1 / scale]).sort((a, b) => a[0] - b[0]);
      pieces.push({ x0: spans[0][0], x1: Math.max(...spans.map((s) => s[1])), y, size, units, text: units.map((u) => u.text).join(""), rtl, words: spans, ocr: paragraphOffset + line.paragraph });
    }
  }
  return pieces;
}

export interface ScanArt {
  strokes: Stroke[];
  pictures: (Picture & { canvas: HTMLCanvasElement })[];
}

/** Straight lines and pictures on a scanned page, leaving out what the text covers. */
export function readScanArt(canvas: HTMLCanvasElement, region: Box, scale: number, text: { x0: number; x1: number; y: number; size: number }[], firstOp: number): ScanArt {
  const { width, height } = canvas;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const result: ScanArt = { strokes: [], pictures: [] };
  if (!context) return result;
  const { data } = context.getImageData(0, 0, width, height);

  // Paper is rarely pure white: measure it first.
  const histogram = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4 * 7) histogram[(data[i] * 3 + data[i + 1] * 6 + data[i + 2]) / 10 | 0]++;
  let paper = 255;
  for (let l = 254, best = histogram[255]; l > 120; l--) if (histogram[l] > best * 1.3) best = histogram[(paper = l)];
  const ink = new Uint8Array(width * height);
  for (let i = 0, p = 0; p < ink.length; i += 4, p++) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    if ((r * 3 + g * 6 + b) / 10 < paper - 55 || Math.max(r, g, b) - Math.min(r, g, b) > 70) ink[p] = 1;
  }

  // Lines: long runs of ink, at most 4 points thick.
  const minimum = 36 * scale;
  const thickest = 4 * scale;
  const findLines = (axis: "h" | "v") => {
    const [outer, inner] = axis === "h" ? [height, width] : [width, height];
    const at = axis === "h" ? (o: number, i: number) => o * width + i : (o: number, i: number) => i * width + o;
    let open: { from: number; to: number; start: number; end: number }[] = [];
    const close = (line: (typeof open)[number]) => {
      const thick = line.to - line.from + 1;
      if (thick > thickest) return;
      const center = (line.from + line.to + 1) / 2 / scale;
      result.strokes.push({
        axis, at: (axis === "h" ? region.y : region.x) + center, start: (axis === "h" ? region.x : region.y) + line.start / scale, end: (axis === "h" ? region.x : region.y) + line.end / scale,
        width: Math.max(0.5, Math.min(2, thick / scale)), color: "#000000", dashed: false, op: firstOp,
      });
      for (let o = Math.max(0, line.from - 2); o <= Math.min(outer - 1, line.to + 2); o++) for (let i = line.start; i < line.end; i++) ink[at(o, i)] &= 2;
    };
    for (let o = 0; o < outer; o++) {
      const runs: [number, number][] = [];
      let start = -1;
      let last = -1;
      for (let i = 0; i < inner; i++) {
        if (!ink[at(o, i)]) continue;
        if (start >= 0 && i - last > 3) {
          if (last - start >= minimum) runs.push([start, last + 1]);
          start = i;
        } else if (start < 0) start = i;
        last = i;
      }
      if (start >= 0 && last - start >= minimum) runs.push([start, last + 1]);
      const next: typeof open = [];
      for (const [a, b] of runs) {
        const host = open.find((l) => l.to >= o - 2 && l.start < b + 3 && a < l.end + 3);
        if (host) {
          host.to = o;
          host.start = Math.min(host.start, a);
          host.end = Math.max(host.end, b);
          if (!next.includes(host)) next.push(host);
        } else next.push({ from: o, to: o, start: a, end: b });
      }
      for (const line of open) {
        if (next.includes(line)) continue;
        if (line.to >= o - 2) next.push(line);
        else close(line);
      }
      open = next;
    }
    open.forEach(close);
  };
  findLines("h");
  findLines("v");

  // Pictures: what ink is left, on a grid of 3-point squares, away from the text.
  const cell = 3 * scale;
  const cols = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const covered = new Uint8Array(cols * rows);
  for (const t of text) {
    const c0 = Math.max(0, Math.floor(((t.x0 - region.x - 2) * scale) / cell));
    const c1 = Math.min(cols - 1, Math.floor(((t.x1 - region.x + 2) * scale) / cell));
    const r0 = Math.max(0, Math.floor(((t.y - region.y - t.size * 1.05) * scale) / cell));
    const r1 = Math.min(rows - 1, Math.floor(((t.y - region.y + t.size * 0.4) * scale) / cell));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) covered[r * cols + c] = 1;
  }
  const filled = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (covered[r * cols + c]) continue;
      let count = 0;
      const y1 = Math.min(height, Math.floor((r + 1) * cell));
      const x1 = Math.min(width, Math.floor((c + 1) * cell));
      for (let y = Math.floor(r * cell); y < y1; y++) for (let x = Math.floor(c * cell); x < x1; x++) count += ink[y * width + x] & 1;
      if (count > cell * cell * 0.08) filled[r * cols + c] = 1;
    }
  }
  const seen = new Uint8Array(cols * rows);
  let op = firstOp;
  for (let start = 0; start < filled.length; start++) {
    if (!filled[start] || seen[start]) continue;
    const stack = [start];
    seen[start] = 1;
    let [c0, c1, r0, r1, count] = [cols, 0, rows, 0, 0];
    while (stack.length) {
      const k = stack.pop()!;
      const c = k % cols;
      const r = (k - c) / cols;
      c0 = Math.min(c0, c);
      c1 = Math.max(c1, c);
      r0 = Math.min(r0, r);
      r1 = Math.max(r1, r);
      count++;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const [nr, nc] = [r + dr, c + dc];
          const n = nr * cols + nc;
          if (nr < 0 || nc < 0 || nr >= rows || nc >= cols || !filled[n] || seen[n]) continue;
          seen[n] = 1;
          stack.push(n);
        }
      }
    }
    const [w, h] = [c1 - c0 + 1, r1 - r0 + 1];
    // Specks, the dark edge of the glass, frames around text.
    if (w < 6 || h < 6 || count < 24 || count / (w * h) < 0.18) continue;
    const edge = c0 === 0 || r0 === 0 || c1 === cols - 1 || r1 === rows - 1;
    if (edge && (w < 12 || h < 12)) continue;
    const x = Math.floor(c0 * cell);
    const y = Math.floor(r0 * cell);
    const own = document.createElement("canvas");
    own.width = Math.min(width - x, Math.ceil(w * cell));
    own.height = Math.min(height - y, Math.ceil(h * cell));
    own.getContext("2d")!.drawImage(canvas, -x, -y);
    result.pictures.push({ x: region.x + x / scale, y: region.y + y / scale, width: own.width / scale, height: own.height / scale, op: --op, canvas: own });
  }
  return result;
}

/** Mostly light paper with some ink, as opposed to a photo or an illustration. */
export function looksLikeText(canvas: HTMLCanvasElement): boolean {
  const size = 64;
  const sample = document.createElement("canvas");
  sample.width = sample.height = size;
  const context = sample.getContext("2d");
  if (!context) return true;
  context.drawImage(canvas, 0, 0, size, size);
  const { data } = context.getImageData(0, 0, size, size);
  let light = 0;
  for (let i = 0; i < data.length; i += 4) {
    const low = Math.min(data[i], data[i + 1], data[i + 2]);
    const high = Math.max(data[i], data[i + 1], data[i + 2]);
    if (low >= 185 && high - low < 45) light++;
  }
  return light > size * size * 0.55;
}

/** Text a scanner already put behind the picture is no longer needed once the page is read again. */
export function dropHidden(page: PageContent) {
  page.glyphs = page.glyphs.filter((g) => !g.hidden);
}

const BROWSER_LANGUAGES: Record<string, OcrLanguage> = {
  ar: "ara", ru: "rus", hi: "hin", zh: "chi_sim", fr: "fra", es: "spa", de: "deu", pt: "por", it: "ita",
};

/** Picks up to three OCR languages from the page's leaked characters, font names and the browser. */
export function guessOcrLanguages(hintText: string, fontNames: string[]): OcrLanguage[] {
  const out: OcrLanguage[] = [];
  const add = (l: OcrLanguage) => {
    if (!out.includes(l) && out.length < 3) out.push(l);
  };
  const names = fontNames.join(" ");
  if (/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(hintText) || /arab|naskh|nastaliq|kufi|farsi|persian|urdu|amiri|scheherazade|lotus|mitra|nazanin|yagut|sakkal/i.test(names)) add("ara");
  if (/[\u0900-\u097F]/.test(hintText) || /deva|hindi|kruti|mangal|chanakya|devlys|kokila|aparajita|utsaah/i.test(names)) add("hin");
  if (/[\u0400-\u04FF]/.test(hintText) || /cyr|russian/i.test(names)) add("rus");
  if (/[\u4E00-\u9FFF]/.test(hintText) || /simsun|simhei|adobesong|stsong|kaiti|fangsong|yahei|dengxian|stheiti|gb2312|gbk/i.test(names)) add("chi_sim");
  add("eng");
  if (typeof navigator !== "undefined") {
    for (const tag of navigator.languages || [navigator.language]) {
      const l = BROWSER_LANGUAGES[(tag || "").slice(0, 2).toLowerCase()];
      if (l) add(l);
    }
  }
  return out;
}
