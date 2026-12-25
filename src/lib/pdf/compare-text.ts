/** Finds the words that changed between two PDFs, and where they stand. */
import type { PDFDocumentProxy } from "pdfjs-dist";
import { findPieces, isRtl, type Piece, type Unit } from "./layout/text-pieces";
import { readPageContent, type Box } from "./layout/page-content";
import { layoutPage, type Block } from "./layout/page-layout";
import type { PdfPage } from "./layout/read-pages";
import { figureText } from "./layout/reading-order";
import { findRunningText } from "./layout/running-text";
import { loadPdfJs } from "./pdf-utils";

/* eslint-disable @typescript-eslint/no-explicit-any -- pdf.js is loaded as an untyped global script. */

export interface PlacedBox extends Box {
  /** From 1. */
  page: number;
}

interface Word {
  text: string;
  /** Two boxes when it is broken over two lines. */
  boxes: PlacedBox[];
  /** Whether there is a space before it. */
  apart: boolean;
}

export interface Version {
  words: Word[];
  pageCount: number;
  /** Pages without any text. */
  empty: number[];
}

/** Scripts that are written without spaces are compared character by character. */
const UNSPACED = /[\u0E00-\u0EFF\u1000-\u109F\u1780-\u17FF\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/;

function wordsOf(piece: Piece, page: number, angle: number): Word[] {
  const words: Word[] = [];
  let letters: Unit[] = [];
  let apart = true;
  const finish = () => {
    if (!letters.length) return;
    const x0 = Math.min(...letters.map((u) => Math.min(u.x0, u.x1)));
    const x1 = Math.max(...letters.map((u) => Math.max(u.x0, u.x1)));
    const box = { x: x0, y: piece.y - piece.size * 0.85, width: x1 - x0, height: piece.size * 1.1 };
    words.push({ text: letters.map((u) => u.text).join(""), boxes: [{ page, ...turnedBox(box, angle) }], apart });
    letters = [];
    apart = false;
  };
  for (const unit of piece.units) {
    const last = letters[letters.length - 1];
    // Something filled in right behind printed text has no space character before it.
    if (last && Math.max(unit.x0 - last.x1, last.x0 - unit.x1) > piece.size * 0.25) {
      finish();
      apart = true;
    }
    if (!unit.text.trim()) {
      finish();
      apart = true;
    } else if (UNSPACED.test(unit.text)) {
      finish();
      letters = [unit];
      finish();
    } else letters.push(unit);
  }
  finish();
  return words;
}

/** Turned text is measured along and across its lines. */
function turnedBox(box: Box, angle: number): Box {
  if (!angle) return box;
  const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
  const points = [[box.x, box.y], [box.x + box.width, box.y], [box.x, box.y + box.height], [box.x + box.width, box.y + box.height]].map(([a, b]) => [a * cos - b * sin, a * sin + b * cos]);
  const [x, y] = [0, 1].map((i) => Math.min(...points.map((p) => p[i])));
  return { x, y, width: Math.max(...points.map((p) => p[0])) - x, height: Math.max(...points.map((p) => p[1])) - y };
}

function wordsIn(blocks: Block[], page: PdfPage): Word[] {
  return blocks.flatMap((block): Word[] => {
    if (block.kind === "text") {
      const words: Word[] = [];
      for (const line of block.lines) {
        const own = (block.rtl ? [...line.pieces].reverse() : line.pieces).flatMap((p) => wordsOf(p, page.number, 0));
        const last = words[words.length - 1];
        // "inter-" at the end of a line and "national" at the start of the next are one word.
        if (last && own.length && /\p{L}[-\u00ad\u2010]$/u.test(last.text) && /^\p{Ll}/u.test(own[0].text)) {
          const rest = own.shift()!;
          words[words.length - 1] = { ...last, text: last.text + rest.text, boxes: [...last.boxes, ...rest.boxes] };
        }
        words.push(...own);
      }
      return words;
    }
    if (block.kind === "table") return [...block.cells].sort((a, b) => a.row - b.row || a.col - b.col).flatMap((cell) => wordsIn(cell.blocks, page));
    if (block.kind === "columns") return block.columns.flatMap((column) => wordsIn(column.blocks, page));
    if (block.kind === "figure") return figureText(page.layout, block).flatMap((row) => row.flatMap((p) => wordsOf(p, page.number, 0)));
    return [];
  });
}

const signature = (block: Block, page: PdfPage) => wordsIn([block], page).map((w) => w.text).join(" ").replace(/\d+/g, "#");

export async function readVersion(pdf: PDFDocumentProxy, onPage: (done: number) => void, signal?: AbortSignal): Promise<Version> {
  const { OPS } = (await loadPdfJs()) as any;
  const pages: PdfPage[] = [];
  const optional: any = await pdf.getOptionalContentConfig().catch(() => null);
  for (let number = 1; number <= pdf.numPages; number++) {
    signal?.throwIfAborted();
    const source: any = await pdf.getPage(number);
    const viewport = source.getViewport({ scale: 1 });
    const content = readPageContent(await source.getOperatorList(), viewport, OPS, (id) => (source.commonObjs.has(id) ? source.commonObjs.get(id) : null), optional ? (group: any) => optional.isVisible(group) : undefined);
    const layout = layoutPage(content, findPieces(content));
    pages.push({ number, width: viewport.width, height: viewport.height, layout, fixed: false, ocr: false, images: new Map() });
    source.cleanup();
    onPage(number);
  }
  // Headers, footers and page numbers count once: on every page they would drown the real changes.
  const running = findRunningText(pages);
  const seen = new Set<string>();
  const words: Word[] = [];
  const empty: number[] = [];
  for (const page of pages) {
    const body = new Set(running.body(page));
    const blocks = page.layout.blocks.filter((block) => {
      if (body.has(block)) return true;
      const own = signature(block, page);
      return !seen.has(own) && Boolean(seen.add(own));
    });
    const own = [
      ...wordsIn(blocks, page),
      ...page.layout.floats.flatMap((f) => figureText(page.layout, f).flatMap((row) => row.flatMap((p) => wordsOf(p, page.number, 0)))),
      ...page.layout.turned.flatMap((t) => t.pieces.flatMap((p) => wordsOf(p, page.number, t.angle))),
    ];
    if (!page.layout.content.glyphs.some((g) => g.text.trim())) empty.push(page.number);
    for (const word of own) words.push(word);
  }
  return { words, pageCount: pdf.numPages, empty };
}

// ------------------------------------------------------------------ what changed

export interface Side {
  text: string;
  boxes: PlacedBox[];
  /** Where to look: the first box, or the place between the neighbours when nothing stands here. */
  at: PlacedBox | null;
}

export interface Change {
  kind: "changed" | "removed" | "added";
  before: Side;
  after: Side;
}

export interface TextComparison {
  changes: Change[];
  /** Words, not changes. */
  removed: number;
  added: number;
  same: number;
  /** For every page of one version, the page of the other with the same text. */
  partners: { before: (number | undefined)[]; after: (number | undefined)[] };
}

const plain = (text: string, ignoreCase: boolean) => {
  const flat = text
    .normalize("NFKC")
    .replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, "")
    .replace(/[\u2018\u2019\u201a\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    // A word can be broken over two lines in one version only.
    .replace(/(?<=\p{L})-(?=\p{L})/gu, "")
    .replace(/^[\u2022\u25aa\u25cf\uf0b7\u00b7]$/, "\u2022");
  return ignoreCase ? flat.toLocaleLowerCase() : flat;
};

const MOST_CELLS = 6_000_000;

/** For every word of `a`, the word of `b` it matches, or -1. */
export function alignWords(a: Int32Array, b: Int32Array): Int32Array {
  const match = new Int32Array(a.length).fill(-1);
  const ranges: [number, number, number, number][] = [[0, a.length, 0, b.length]];
  while (ranges.length) {
    let [a0, a1, b0, b1] = ranges.pop()!;
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) match[a0++] = b0++;
    while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) match[--a1] = --b1;
    if (a0 === a1 || b0 === b1) continue;
    if ((a1 - a0) * (b1 - b0) <= MOST_CELLS) {
      commonWords(a, a0, a1, b, b0, b1, match);
      continue;
    }
    // Too much to compare word by word: phrases that appear once in both hold the two together.
    const anchors = [6, 4, 2, 1].map((n) => onlyOnce(a, a0, a1, b, b0, b1, n)).find((found) => found.length > 0);
    if (!anchors) continue;
    let [fromA, fromB] = [a0, b0];
    for (const [i, j] of anchors) {
      if (i < fromA || j < fromB) continue;
      ranges.push([fromA, i, fromB, j]);
      match[i] = j;
      [fromA, fromB] = [i + 1, j + 1];
    }
    ranges.push([fromA, a1, fromB, b1]);
  }
  return match;
}

/** Longest common subsequence of two short stretches. */
function commonWords(a: Int32Array, a0: number, a1: number, b: Int32Array, b0: number, b1: number, match: Int32Array) {
  const width = b1 - b0 + 1;
  const best = new Uint16Array((a1 - a0 + 1) * width);
  for (let i = a1 - a0 - 1; i >= 0; i--) {
    for (let j = width - 2; j >= 0; j--) {
      const at = i * width + j;
      best[at] = a[a0 + i] === b[b0 + j] ? best[at + width + 1] + 1 : Math.max(best[at + width], best[at + 1]);
    }
  }
  for (let i = 0, j = 0; i < a1 - a0 && j < width - 1; ) {
    const at = i * width + j;
    if (a[a0 + i] === b[b0 + j]) match[a0 + i++] = b0 + j++;
    else if (best[at + width] >= best[at + 1]) i++;
    else j++;
  }
}

/** Runs of `n` words that appear exactly once in both stretches, in an order that holds in both. */
function onlyOnce(a: Int32Array, a0: number, a1: number, b: Int32Array, b0: number, b1: number, n: number): [number, number][] {
  const places = (words: Int32Array, from: number, to: number) => {
    const found = new Map<string, number>();
    for (let i = from; i + n <= to; i++) {
      const key = words.subarray(i, i + n).join(",");
      found.set(key, found.has(key) ? -1 : i);
    }
    return found;
  };
  const inA = places(a, a0, a1);
  const inB = places(b, b0, b1);
  const pairs: [number, number][] = [];
  for (const [key, i] of inA) {
    const j = inB.get(key);
    if (i >= 0 && j !== undefined && j >= 0) pairs.push([i, j]);
  }
  // The longest rising run: text that moved can't hold its old and its new place.
  const ends: number[] = [];
  const before = new Int32Array(pairs.length).fill(-1);
  pairs.forEach(([, j], k) => {
    let [low, high] = [0, ends.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (pairs[ends[middle]][1] < j) low = middle + 1;
      else high = middle;
    }
    if (low) before[k] = ends[low - 1];
    ends[low] = k;
  });
  const chain: [number, number][] = [];
  for (let k = ends[ends.length - 1] ?? -1; k >= 0; k = before[k]) chain.push(pairs[k]);
  return chain.reverse();
}

/** Boxes of neighbours on one line become one. */
function joined(words: Word[]): PlacedBox[] {
  const boxes: PlacedBox[] = [];
  for (const box of words.flatMap((w) => w.boxes)) {
    const last = boxes[boxes.length - 1];
    const gap = last && Math.max(box.x - last.x - last.width, last.x - box.x - box.width);
    if (last && last.page === box.page && Math.abs(last.y - box.y) < 1.5 && Math.abs(last.height - box.height) < 1 && gap < box.height * 0.9) {
      const right = Math.max(last.x + last.width, box.x + box.width);
      last.x = Math.min(last.x, box.x);
      last.width = right - last.x;
    } else boxes.push({ ...box });
  }
  return boxes;
}

function sideOf(words: Word[], from: number, to: number): Side {
  if (from < to) {
    const own = words.slice(from, to);
    const boxes = joined(own);
    return { text: own.map((w, i) => (i && w.apart ? " " : "") + w.text).join(""), boxes, at: boxes[0] ?? null };
  }
  const before = words[from - 1]?.boxes.at(-1);
  if (before) return { text: "", boxes: [], at: { ...before, x: isRtl(words[from - 1].text) ? before.x - 2 : before.x + before.width, width: 2 } };
  const after = words[from]?.boxes[0];
  return { text: "", boxes: [], at: after ? { ...after, x: after.x - 2, width: 2 } : null };
}

export function compareWords(before: Version, after: Version, ignoreCase: boolean): TextComparison {
  const numbers = new Map<string, number>();
  const numbered = ({ words }: Version) =>
    Int32Array.from(words, (w) => {
      const key = plain(w.text, ignoreCase);
      const known = numbers.get(key) ?? numbers.size;
      numbers.set(key, known);
      return known;
    });
  const [a, b] = [numbered(before), numbered(after)];
  const match = alignWords(a, b);

  type Stretch = { same: boolean; a0: number; a1: number; b0: number; b1: number };
  let stretches: Stretch[] = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    const start = { a0: i, b0: j };
    if (i < a.length && match[i] === j) {
      while (i < a.length && match[i] === j) {
        i++;
        j++;
      }
      stretches.push({ same: true, ...start, a1: i, b1: j });
    } else {
      while (i < a.length && match[i] < 0) i++;
      j = i < a.length ? match[i] : b.length;
      stretches.push({ same: false, ...start, a1: i, b1: j });
    }
  }
  // A word or two that happen to agree in the middle of rewritten text only make it harder to read.
  for (let again = true; again; ) {
    again = false;
    const next: Stretch[] = [];
    for (let k = 0; k < stretches.length; k++) {
      const [left, middle, right] = [next[next.length - 1], stretches[k], stretches[k + 1]];
      const size = (s: Stretch) => Math.max(s.a1 - s.a0, s.b1 - s.b0);
      if (left && right && !left.same && middle.same && size(middle) <= 2 && size(middle) < size(left) && size(middle) < size(right) && Math.min(size(left), size(right)) >= 2) {
        next[next.length - 1] = { same: false, a0: left.a0, b0: left.b0, a1: right.a1, b1: right.b1 };
        k++;
        again = true;
      } else next.push(middle);
    }
    stretches = next;
  }

  const votes = { before: new Map<number, Map<number, number>>(), after: new Map<number, Map<number, number>>() };
  const vote = (all: Map<number, Map<number, number>>, from: number, to: number) => {
    const own = all.get(from) ?? new Map<number, number>();
    all.set(from, own.set(to, (own.get(to) ?? 0) + 1));
  };
  match.forEach((to, from) => {
    if (to < 0) return;
    const [pageA, pageB] = [before.words[from].boxes[0].page, after.words[to].boxes[0].page];
    vote(votes.before, pageA, pageB);
    vote(votes.after, pageB, pageA);
  });
  const winners = (all: Map<number, Map<number, number>>, count: number) => Array.from({ length: count + 1 }, (_, page) => [...(all.get(page) ?? [])].sort((x, y) => y[1] - x[1])[0]?.[0]);

  const sum = (part: (s: Stretch) => number, same: boolean) => stretches.filter((s) => s.same === same).reduce((n, s) => n + part(s), 0);
  return {
    changes: stretches
      .filter((s) => !s.same)
      .map((s) => ({ kind: s.a0 === s.a1 ? "added" : s.b0 === s.b1 ? "removed" : "changed", before: sideOf(before.words, s.a0, s.a1), after: sideOf(after.words, s.b0, s.b1) })),
    removed: sum((s) => s.a1 - s.a0, false),
    added: sum((s) => s.b1 - s.b0, false),
    same: sum((s) => s.a1 - s.a0, true),
    partners: { before: winners(votes.before, before.pageCount), after: winners(votes.after, after.pageCount) },
  };
}

/** Pages that belong side by side. */
export function pagePairs({ partners }: TextComparison, before: number, after: number): [number | null, number | null][] {
  const pairs: [number | null, number | null][] = [];
  let [i, j] = [1, 1];
  while (i <= before || j <= after) {
    const [wantsB, wantsA] = [partners.before[i], partners.after[j]];
    if (i > before) pairs.push([null, j++]);
    else if (j > after) pairs.push([i++, null]);
    else if (wantsB !== undefined && wantsB > j && (wantsA === undefined || wantsA < i || wantsA > i)) pairs.push([null, j++]);
    else if (wantsA !== undefined && wantsA > i && (wantsB === undefined || wantsB < j)) pairs.push([i++, null]);
    else pairs.push([i++, j++]);
  }
  return pairs;
}
