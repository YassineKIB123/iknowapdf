/**
 * Formulas. Fractions, roots and large operators can't be written as lines of text, so formulas that
 * stand on their own are kept as pictures. Inside a sentence the signs join the line they belong to.
 */
import type { Box, Glyph, PageContent } from "./page-content";
import type { Piece } from "./text-pieces";

const MATH_FONT = /^(cm(mi|sy|ex|mib|bsy)|lm(math|mi|sy|ex)|ms[ab]m|eu[frse][mx]|rsfs|stmary|(r?mt|tx|px)(mi|sy|ex)|esint|symbol|.*math)/i;
/** TeX fonts whose large signs hang down from the baseline, and give letters for signs. */
const HANGING_FONT = /^(cm|lm(math)?|mt|tx|px)ex/i;
const ROOT_FONT = /^(cm|lm(math)?|mt|tx|px)(sy|ex)/i;

/** Sign and height below the baseline, in font sizes, for the codes of TeX's extension font. */
const SIGNS: Record<number, [string, number]> = {
  0: ["(", 1.2], 1: [")", 1.2], 2: ["[", 1.2], 3: ["]", 1.2], 8: ["{", 1.2], 9: ["}", 1.2], 12: ["|", 0.6],
  16: ["(", 1.8], 17: [")", 1.8], 18: ["(", 2.4], 19: [")", 2.4], 20: ["[", 2.4], 21: ["]", 2.4], 26: ["{", 2.4], 27: ["}", 2.4],
  32: ["(", 3], 33: [")", 3], 34: ["[", 3], 35: ["]", 3], 40: ["{", 3], 41: ["}", 3], 104: ["[", 1.8], 105: ["]", 1.8], 110: ["{", 1.8], 111: ["}", 1.8],
  80: ["\u2211", 1], 81: ["\u220f", 1], 82: ["\u222b", 1.11], 88: ["\u2211", 1.4], 89: ["\u220f", 1.4], 90: ["\u222b", 2.22],
  112: ["\u221a", 1.2], 113: ["\u221a", 1.8], 114: ["\u221a", 2.4], 115: ["\u221a", 3],
};

/** The sign a TeX math font draws, and how far it hangs down; null when the text can be used as it is. */
export function hangingSign(fontName: string, code: number, text: string): [string, number] | null {
  if (HANGING_FONT.test(fontName)) return SIGNS[code] ?? [text, 1.2];
  if (text === "\u221a" && ROOT_FONT.test(fontName)) return [text, 0.96];
  return null;
}

/** Puts hanging signs on the baseline of the text next to them. */
export function settleSigns(glyphs: Glyph[]) {
  const level = glyphs.filter((g) => g.angle === 0 && !g.hang && g.text.trim());
  for (const g of glyphs) {
    if (!g.hang || g.angle !== 0) continue;
    const reach = Math.max(g.hang * 1.05, g.size * 1.3);
    let best: Glyph | undefined;
    for (const n of level) {
      if (n.y < g.y + g.hang * 0.35 || n.y > g.y + reach || n.size < g.size * 0.85) continue;
      const gap = Math.max(n.x0 - g.x1, g.x0 - n.x1);
      if (gap > g.size * 1.2) continue;
      if (!best || gap < Math.max(best.x0 - g.x1, g.x0 - best.x1)) best = n;
    }
    const top = g.y;
    g.y = best ? best.y : g.y + g.hang * 0.75;
    g.top = top;
  }
}

const topOf = (p: Piece) => p.y - p.size * 0.75;
const bottomOf = (p: Piece) => p.y + p.size * 0.22;

interface Region extends Box {
  pieces: Set<Piece>;
}

export interface Formula {
  box: Box;
  ops: Set<number>;
}

export function findFormulas(page: PageContent, pieces: Piece[]): { formulas: Formula[]; rest: Piece[] } {
  const isMath = (p: Piece) => p.units.some((u) => MATH_FONT.test(u.style.font.name));
  if (!pieces.some(isMath)) return { formulas: [], rest: pieces };
  const words = (p: Piece) => (p.text.match(/[\p{Ll}\p{Lu}]{3,}/gu) || []).length;
  const running = new Set(pieces.filter((p) => words(p) >= 4));

  const seeds: Region[] = [];
  for (const p of pieces) {
    const signs = p.units.filter((u) => u.tall);
    if (signs.length) {
      const y = Math.min(...signs.map((u) => u.tall![0]));
      seeds.push({ x: Math.min(...signs.map((u) => u.x0)), y, width: Math.max(...signs.map((u) => u.x1)) - Math.min(...signs.map((u) => u.x0)), height: Math.max(...signs.map((u) => u.tall![1])) - y, pieces: new Set([p]) });
    }
  }
  for (const s of page.strokes) {
    if (s.axis !== "h" || s.end - s.start < 5 || s.end - s.start > 320 || s.width > 1.6) continue;
    const within = (p: Piece) => p.x0 > s.start - 4 && p.x1 < s.end + 4;
    const above = pieces.filter((p) => within(p) && p.y < s.at + 0.6 && p.y > s.at - p.size * 1.3);
    const below = pieces.filter((p) => within(p) && topOf(p) > s.at - 1.5 && topOf(p) < s.at + p.size * 0.7);
    if (!above.length || !below.length || ![...above, ...below].some(isMath)) continue;
    const own = [...above, ...below];
    const y = Math.min(...own.map(topOf));
    seeds.push({ x: s.start, y, width: s.end - s.start, height: Math.max(...own.map(bottomOf)) - y, pieces: new Set(own) });
  }

  const formulas: Formula[] = [];
  const taken = new Set<Piece>();
  const number = /^\(\d+[a-z]?([.-]\d+)*\)$/;
  for (const seed of seeds) {
    if ([...seed.pieces].some((p) => taken.has(p))) continue;
    const region: Region = { ...seed, pieces: new Set(seed.pieces) };
    const grow = (x0: number, y0: number, x1: number, y1: number) => {
      const right = Math.max(region.x + region.width, x1);
      const bottom = Math.max(region.y + region.height, y1);
      region.x = Math.min(region.x, x0);
      region.y = Math.min(region.y, y0);
      region.width = right - region.x;
      region.height = bottom - region.y;
    };
    const include = (p: Piece) => {
      region.pieces.add(p);
      const signs = p.units.filter((u) => u.tall);
      grow(p.x0, Math.min(topOf(p), ...signs.map((u) => u.tall![0])), p.x1, Math.max(bottomOf(p), ...signs.map((u) => u.tall![1])));
    };
    for (const p of seed.pieces) include(p);
    let inline = [...region.pieces].some((p) => running.has(p));
    for (let changed = true; changed && !inline; ) {
      changed = false;
      for (const p of pieces) {
        if (region.pieces.has(p) || number.test(p.text.trim())) continue;
        const shared = Math.min(bottomOf(p), region.y + region.height) - Math.max(topOf(p), region.y);
        const gap = Math.max(p.x0 - region.x - region.width, region.x - p.x1);
        const close = (shared > p.size * 0.35 && gap < p.size * 2) || (gap < 0 && shared > -p.size * 0.25 && p.x0 > region.x - 4 && p.x1 < region.x + region.width + 4 && p.size < 9 && words(p) < 2);
        if (!close) continue;
        if (running.has(p)) {
          inline = true;
          break;
        }
        include(p);
        changed = true;
      }
    }
    if (inline || region.height > page.height * 0.4 || region.width < 10) continue;
    const ops = new Set<number>();
    for (const p of region.pieces) {
      taken.add(p);
      for (const u of p.units) if (u.op !== undefined) ops.add(u.op);
    }
    page.strokes = page.strokes.filter((s) => {
      const inside = s.axis === "h" && s.start > region.x - 3 && s.end < region.x + region.width + 3 && s.at > region.y - 2 && s.at < region.y + region.height + 2;
      if (inside) ops.add(s.op);
      return !inside;
    });
    formulas.push({ box: { x: region.x - 1.5, y: region.y - 1.5, width: region.width + 3, height: region.height + 3 }, ops });
  }

  // The line over a root inside a sentence.
  const roots = pieces.filter((p) => !taken.has(p)).flatMap((p) => p.units.filter((u) => u.tall && u.text === "\u221a"));
  if (roots.length) page.strokes = page.strokes.filter((s) => !(s.axis === "h" && roots.some((r) => Math.abs(s.start - r.x1) < 2 && Math.abs(s.at - r.tall![0]) < 2)));
  return { formulas, rest: pieces.filter((p) => !taken.has(p)) };
}
