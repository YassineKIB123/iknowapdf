/** Draws a page for the editor, without the text that is being changed. */
import { drawPart } from "../layout/draw-part";
import type { Box, OperatorList } from "../layout/page-content";
import { glyphKey, type EditLine, type EditorPage } from "./lines";

/* eslint-disable @typescript-eslint/no-explicit-any -- pdf.js is loaded as an untyped global script. */

/** The operator list without the glyphs of `lines`. Everything after them stays in place. */
function withoutLines(page: EditorPage, lines: EditLine[], OPS: Record<string, number>): OperatorList {
  const gone = new Set(lines.flatMap((l) => l.glyphs));
  const byOp = new Map<number, Map<number, number>>();
  for (const g of page.raw) {
    if (!gone.has(glyphKey(g.op, g.index))) continue;
    let own = byOp.get(g.op);
    if (!own) byOp.set(g.op, (own = new Map()));
    own.set(g.index, -g.move);
  }
  const { list } = page;
  const argsArray = [...list.argsArray];
  for (const [op, glyphs] of byOp) if (list.fnArray[op] === OPS.showText) argsArray[op] = [argsArray[op][0].map((g: any, i: number) => glyphs.get(i) ?? g)];
  return { fnArray: list.fnArray, argsArray, separateAnnots: list.separateAnnots };
}

/** Draws `region` of the page (all of it by default) at `scale` pixels per point. */
export function drawEditorPage(pdfjs: any, pdfPage: any, page: EditorPage, hidden: EditLine[], scale: number, region?: Box): Promise<HTMLCanvasElement> {
  const marks = new Set(hidden.flatMap((l) => l.marks.map((m) => m.op)));
  const list = hidden.length ? withoutLines(page, hidden, pdfjs.OPS) : page.list;
  const box = region ?? { x: 0, y: 0, width: page.width, height: page.height };
  return drawPart(pdfPage, list, pdfjs.OPS, { box, scale, keep: (op) => !marks.has(op), background: "#ffffff" });
}
