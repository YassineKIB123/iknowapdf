/** Finds headers and footers: lines at the same place on every page, with page numbers in them. */
import type { Block, Paragraph } from "./page-layout";
import type { PdfPage } from "./read-pages";
import type { Unit } from "./text-pieces";

/** Stand-ins in the text of a header for fields Word fills in. */
export const PAGE_FIELD = "\ue001";
export const PAGES_FIELD = "\ue002";

export interface RunningPart {
  type: "header" | "footer";
  side: "default" | "even";
  blocks: Block[];
}

export interface RunningText {
  parts: RunningPart[];
  /** Blocks of a page without its header and footer. */
  body: (page: PdfPage) => Block[];
  applies: (page: PdfPage) => boolean;
  evenAndOdd: boolean;
  /** Distance of the header from the top and the footer from the bottom of the page. */
  headerTop?: number;
  footerBottom?: number;
  /** Number of the first page, when it isn't 1. */
  firstNumber?: number;
}

const textOf = (b: Paragraph) => b.lines.map((l) => l.pieces.map((p) => p.text).join("\t")).join("\n");
const place = (b: Block) => (b.kind === "text" ? b.lines[0].y : b.top);

/** Same place, same words; numbers may differ. */
function signature(b: Block): string | null {
  if (b.kind === "rule") return `rule|${Math.round(b.x0 / 3)}|${Math.round(b.x1 / 3)}`;
  if (b.kind !== "text" || b.lines.length > 3) return null;
  return `text|${Math.round(b.size)}|${textOf(b).replace(/\d+/g, "#")}`;
}

interface Match {
  block: Block;
  page: PdfPage;
}

const NONE: RunningText = { parts: [], body: (p) => p.layout.blocks, applies: () => false, evenAndOdd: false };

export function findRunningText(pages: PdfPage[]): RunningText {
  const flowing = pages.filter((p) => !p.fixed && !p.ocr);
  if (flowing.length < 2 || flowing.some((p) => Math.abs(p.width - flowing[0].width) > 2 || Math.abs(p.height - flowing[0].height) > 2)) return NONE;

  const edge = (page: PdfPage, type: "header" | "footer") => {
    const blocks = type === "header" ? page.layout.blocks : [...page.layout.blocks].reverse();
    const found: Block[] = [];
    for (const b of blocks) {
      const inside = type === "header" ? b.bottom < page.height * 0.14 : b.top > page.height * 0.86;
      if (!inside || !signature(b) || found.length >= 4) break;
      found.push(b);
    }
    return found;
  };
  const same = (a: Block, b: Block) => signature(a) === signature(b) && Math.abs(place(a) - place(b)) < 2.5;

  /** The blocks every page of a set shares, from the edge inwards. */
  const shared = (set: PdfPage[], type: "header" | "footer"): Match[][] => {
    const lists = set.map((page) => edge(page, type));
    const result: Match[][] = [];
    for (let i = 0; lists.every((l) => l[i]); i++) {
      if (!lists.every((l) => same(l[i], lists[0][i]))) break;
      result.push(lists.map((l, k) => ({ block: l[i], page: set[k] })));
    }
    return result;
  };

  const others = flowing.slice(1);
  const plans: { set: PdfPage[]; first: boolean; split: boolean }[] = [
    { set: flowing, first: false, split: false },
    ...(others.length >= 2 ? [{ set: others, first: true, split: false }] : []),
    ...(flowing.length >= 4 ? [{ set: flowing, first: false, split: true }] : []),
    ...(others.length >= 4 ? [{ set: others, first: true, split: true }] : []),
  ];
  let firstNumber: number | undefined;

  /** The part with its page numbers turned into fields, or null when its numbers mean something else. */
  const withFields = (matches: Match[]): Block | null => {
    const { block } = matches[0];
    if (block.kind !== "text") return block;
    const numbers = matches.map((m) => [...textOf(m.block as Paragraph).matchAll(/\d+/g)].map((n) => Number(n[0])));
    const roles = numbers[0].map((_, i) => {
      const values = numbers.map((n) => n[i]);
      const offset = values[0] - matches[0].page.number;
      if (values.every((v, k) => v - matches[k].page.number === offset)) {
        if (offset < 0 || (firstNumber !== undefined && firstNumber !== offset + 1)) return "none";
        firstNumber = offset + 1;
        return "page";
      }
      if (values.every((v) => v === values[0])) return values[0] === pages.length && numbers[0].length > 1 ? "pages" : "same";
      return "none";
    });
    if (roles.includes("none")) return null;
    if (matches.length < 2) return null;
    let index = 0;
    const lines = block.lines.map((line) => ({
      ...line,
      pieces: line.pieces.map((piece) => {
        const units: Unit[] = [];
        for (let i = 0; i < piece.units.length; i++) {
          const unit = piece.units[i];
          if (!/^\d+$/.test(unit.text)) {
            units.push(unit);
            continue;
          }
          let end = i;
          while (end + 1 < piece.units.length && /^\d+$/.test(piece.units[end + 1].text)) end++;
          const role = roles[index++];
          if (role === "page" || role === "pages") units.push({ ...unit, x1: piece.units[end].x1, text: role === "page" ? PAGE_FIELD : PAGES_FIELD });
          else units.push(...piece.units.slice(i, end + 1));
          i = end;
        }
        return { ...piece, units };
      }),
    }));
    return { ...block, lines };
  };

  for (const plan of plans) {
    firstNumber = undefined;
    const parts: RunningPart[] = [];
    const gone = new Set<Block>();
    for (const type of ["header", "footer"] as const) {
      const sides: ["default" | "even", PdfPage[]][] = plan.split
        ? [["default", plan.set.filter((p) => p.number % 2 === 1)], ["even", plan.set.filter((p) => p.number % 2 === 0)]]
        : [["default", plan.set]];
      for (const [side, set] of sides) {
        if (set.length < 2) continue;
        const blocks: Block[] = [];
        for (const matches of shared(set, type)) {
          const block = withFields(matches);
          if (!block) break;
          blocks.push(block);
          matches.forEach((m) => gone.add(m.block));
        }
        if (blocks.some((b) => b.kind === "text")) parts.push({ type, side, blocks: blocks.sort((a, b) => a.top - b.top) });
        else for (const b of blocks) gone.delete(b);
      }
    }
    if (!parts.length) continue;
    const members = new Set(plan.set);
    const heads = parts.filter((p) => p.type === "header").flatMap((p) => p.blocks);
    const feet = parts.filter((p) => p.type === "footer").flatMap((p) => p.blocks);
    return {
      parts,
      body: (page) => page.layout.blocks.filter((b) => !gone.has(b)),
      applies: (page) => members.has(page),
      evenAndOdd: plan.split,
      headerTop: heads.length ? Math.max(0, Math.min(...heads.map((b) => (b.kind === "text" ? b.lines[0].y - b.size * 0.95 : b.top)))) : undefined,
      footerBottom: feet.length ? Math.max(0, flowing[0].height - Math.max(...feet.map((b) => (b.kind === "text" ? b.lines[b.lines.length - 1].y + b.size * 0.25 : b.bottom)))) : undefined,
      firstNumber: firstNumber === 1 ? undefined : firstNumber,
    };
  }
  return NONE;
}
