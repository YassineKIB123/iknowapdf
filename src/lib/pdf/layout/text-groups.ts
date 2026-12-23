/** Text of a page as boxes: paragraphs that belong together share one. For slides and forms. */
import type { Box } from "./page-content";
import type { Block, PageLayout, Paragraph } from "./page-layout";

export interface TextGroup {
  box: Box;
  blocks: Paragraph[];
}

const leftOf = (p: Paragraph) => Math.min(...p.lines.map((l) => l.x0));
const rightOf = (p: Paragraph) => Math.max(...p.lines.map((l) => l.x1));

/** Lines that make room for a picture or a large first letter become a paragraph of their own. */
function splitAround(p: Paragraph): Paragraph[] {
  if (p.lines.length < 3 || p.rtl || p.tabs.length || (p.align !== "left" && p.align !== "justify")) return [p];
  const at = p.lines.findIndex((l, i) => i > 1 && Math.abs(l.x0 - p.lines[i - 1].x0) > p.size * 0.8);
  if (at < 0) return [p];
  const part = (lines: Paragraph["lines"], extra: Partial<Paragraph>): Paragraph => {
    const left = Math.min(...(lines.length > 1 ? lines.slice(1) : lines).map((l) => l.x0));
    const right = Math.max(...lines.map((l) => l.x1));
    return { ...p, lines, left, right, limit: right + 1, first: lines[0].x0, ...extra };
  };
  const middle = (p.lines[at - 1].y + p.lines[at].y) / 2;
  return [part(p.lines.slice(0, at), { bottom: middle }), ...splitAround(part(p.lines.slice(at), { top: middle, list: undefined, body: undefined, first: p.lines[at].x0 }))];
}

export function groupTexts(layout: Pick<PageLayout, "blocks">): TextGroup[] {
  const groups: TextGroup[] = [];
  const add = (blocks: Paragraph[]) => {
    if (!blocks.length) return;
    const x = Math.min(...blocks.map(leftOf));
    const right = Math.max(...blocks.map((b) => (b.align === "left" && b.lines.length > 1 ? Math.max(b.limit, rightOf(b)) : rightOf(b))));
    const y = Math.min(...blocks.map((b) => b.top));
    groups.push({ box: { x, y, width: right - x, height: Math.max(...blocks.map((b) => b.bottom)) - y }, blocks });
  };
  const visit = (blocks: Block[]) => {
    let open: Paragraph[] = [];
    const flush = () => {
      add(open);
      open = [];
    };
    for (const block of blocks.flatMap((b): Block[] => (b.kind === "text" ? splitAround(b) : [b]))) {
      if (block.kind !== "text") {
        flush();
        if (block.kind === "table") for (const cell of block.cells) visit(cell.blocks);
        else if (block.kind === "columns") for (const column of block.columns) visit(column.blocks);
        continue;
      }
      const last = open[open.length - 1];
      if (last) {
        const gap = block.top - last.bottom;
        const overlap = Math.min(rightOf(last), rightOf(block)) - Math.max(leftOf(last), leftOf(block));
        const similar = Math.max(last.size, block.size) / Math.min(last.size, block.size) < 1.35;
        const near = gap < Math.max(last.size, block.size) * 1.2 && gap > -last.size * 0.4;
        const lined = last.align === block.align || (last.align !== "center" && block.align !== "center" && last.align !== "right" && block.align !== "right");
        if (!similar || !near || !lined || overlap < Math.min(rightOf(last) - leftOf(last), rightOf(block) - leftOf(block)) * 0.4 || last.tabs.length || block.tabs.length) flush();
      }
      open.push(block);
    }
    flush();
  };
  visit(layout.blocks);
  return groups;
}
