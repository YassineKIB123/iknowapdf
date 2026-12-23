/** Writes the pages of a PDF as plain text: one line per paragraph, tables with tabs between cells. */
import { isRunning, type Block, type Paragraph, type Table } from "./page-layout";
import { paragraphsOf, type PdfPage } from "./read-pages";
import { figureText, isForm, joinBrokenParagraphs, pageBodies, placeText } from "./reading-order";
import { cellParagraphs, splitColumns, splitRows } from "./table-rows";
import { buildVocabulary, paragraphText, type Vocabulary } from "./word-text";

interface Part {
  text: string;
  /** Whether an empty line goes before it. */
  apart: boolean;
}

const leftOf = (p: Paragraph) => Math.min(...p.lines.map((l) => l.x0));

class TextWriter {
  readonly parts: Part[] = [];
  private bottom: number | null = null;

  constructor(private readonly page: PdfPage, private readonly vocabulary: Vocabulary) {}

  private push(text: string, top: number, bottom: number, size: number, apart = false) {
    const clean = text.replace(/[ \t]+$/gm, "");
    if (clean.trim()) this.parts.push({ text: clean, apart: apart || this.bottom === null || top - this.bottom > size * 0.45 });
    this.bottom = bottom;
  }

  blocks(blocks: Block[]) {
    const lists = blocks.filter((b): b is Paragraph => b.kind === "text" && Boolean(b.list));
    const margin = lists.length ? Math.min(...lists.map(leftOf)) : 0;
    for (const block of blocks) {
      if (block.kind === "text") {
        const level = block.list ? Math.min(6, Math.round((leftOf(block) - margin) / 18)) : 0;
        const text = paragraphText(block, this.vocabulary);
        this.push("  ".repeat(level) + (block.list ? text.replace("\t", " ") : text), block.top, block.bottom, block.size);
      } else if (block.kind === "table") this.table(block);
      else if (block.kind === "columns") {
        const { top, bottom } = block;
        for (const column of block.columns) {
          if (!isRunning(block)) this.bottom = null;
          this.blocks(column.blocks);
        }
        this.bottom = Math.max(bottom, top);
      } else if (block.kind === "figure") this.labels(block);
    }
  }

  private table(source: Table) {
    if (source.cells.length === 1) {
      this.blocks(source.cells[0].blocks);
      return;
    }
    const table = splitColumns(splitRows(source));
    const rows: string[][] = Array.from({ length: table.ys.length - 1 }, () => Array.from({ length: table.xs.length - 1 }, () => ""));
    for (const cell of table.cells) rows[cell.row][cell.col] = cellParagraphs(cell).map((p) => paragraphText(p, this.vocabulary).replace(/\t/g, " ")).join(" ").trim();
    // Columns that are only there to line things up say nothing.
    const used = table.xs.slice(1).map((_, c) => rows.some((r) => r[c]));
    this.push(rows.map((r) => r.filter((_, c) => used[c]).join("\t")).filter((r) => r.trim()).join("\n"), source.top, source.bottom, 10, true);
    this.bottom = null;
  }

  /** The lines of a form as they stand on the page. */
  form(blocks: Block[]) {
    for (const row of placeText(blocks, this.page.width).rows) {
      const cells = row.cells.map(({ paragraph, pieces }) => {
        const line = { pieces, x0: pieces[0].x0, x1: Math.max(...pieces.map((p) => p.x1)), y: row.y, size: row.size };
        return paragraphText({ ...paragraph, lines: [line], tabs: [], list: undefined }, this.vocabulary).replace(/\t/g, " ").trim();
      });
      this.push(cells.filter(Boolean).join("\t"), row.y - row.size, row.y, row.size);
    }
  }

  labels(figure: Extract<Block, { kind: "figure" }>) {
    const rows = figureText(this.page.layout, figure);
    if (rows.length) this.push(rows.map((row) => row.map((p) => p.text.trim()).join("\t")).join("\n"), figure.top, figure.bottom, 10, true);
    this.bottom = null;
  }

  finish(): string {
    const { floats, turned } = this.page.layout;
    floats.forEach((f) => this.labels(f));
    this.bottom = null;
    for (const t of turned) for (const piece of t.pieces) this.push(piece.text, 0, 0, 0);
    return this.parts.map((p, i) => (i ? (p.apart ? "\n\n" : "\n") : "") + p.text).join("");
  }
}

/** The text of every page on its own. */
export function writePageTexts(pages: PdfPage[]): string[] {
  const vocabulary = buildVocabulary(pages.flatMap((p) => paragraphsOf(p.layout)));
  const bodies = pageBodies(pages);
  return pages.map((page, i) => {
    const writer = new TextWriter(page, vocabulary);
    if (isForm(page, bodies[i])) writer.form(bodies[i]);
    else writer.blocks(joinBrokenParagraphs([bodies[i]])[0]);
    return writer.finish();
  });
}

export function writeText(pages: PdfPage[]): string {
  const texts = writePageTexts(pages).map((text, i) => (pages.length > 1 ? `--- Page ${pages[i].number} ---\n${text}` : text));
  return `${texts.join("\n\n")}\n`;
}
