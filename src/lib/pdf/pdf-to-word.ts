import type { ISectionOptions, Paragraph, Table } from "docx";
import type { PdfRule } from "./pdf-page-graphics";
import { buildParagraphs, documentBodySize, type PdfLine, type PdfPageText, type PdfParagraph } from "./pdf-text";

type Word = typeof import("docx");

interface TableGrid {
  x: number[];
  y: number[];
  cells: PdfLine[][][];
}

const RULE_TOLERANCE = 1.5;
const near = (a: number, b: number) => Math.abs(a - b) <= RULE_TOLERANCE;
const toTwips = (points: number) => Math.round(points * 20);
const byBaseline = (a: PdfLine, b: PdfLine) => a.baseline - b.baseline || a.x - b.x;

/** Adjacent cell borders can be drawn as separate line segments. */
function mergeRules(rules: PdfRule[], axis: PdfRule["axis"]): PdfRule[] {
  const sorted = rules.filter((rule) => rule.axis === axis).sort((a, b) => a.position - b.position);
  const groups: PdfRule[][] = [];
  for (const rule of sorted) {
    const last = groups[groups.length - 1];
    if (last && near(last[0].position, rule.position)) last.push(rule);
    else groups.push([rule]);
  }
  const merged: PdfRule[] = [];
  for (const group of groups) {
    group.sort((a, b) => a.start - b.start);
    let previous: PdfRule | undefined;
    for (const rule of group) {
      if (previous && rule.start <= previous.end + RULE_TOLERANCE) {
        previous.end = Math.max(previous.end, rule.end);
      } else {
        previous = { ...rule, position: group[0].position };
        merged.push(previous);
      }
    }
  }
  return merged;
}

export function findTables(rules: PdfRule[], lines: PdfLine[]): TableGrid[] {
  const horizontal = mergeRules(rules, "horizontal");
  const vertical = mergeRules(rules, "vertical");
  const tables: TableGrid[] = [];
  // Use both edges and every interior ruling so side-by-side text stays out of tables.
  for (const top of horizontal) {
    const left = vertical.find((rule) => near(rule.position, top.start) && near(rule.start, top.position));
    if (!left) continue;
    const right = vertical.find((rule) => near(rule.position, top.end) && near(rule.start, top.position) && near(rule.end, left.end));
    if (!right) continue;
    const x = vertical.filter((rule) => rule.position >= left.position && rule.position <= right.position &&
      near(rule.start, top.position) && near(rule.end, left.end)).map((rule) => rule.position);
    const y = horizontal.filter((rule) => rule.position >= top.position && rule.position <= left.end + RULE_TOLERANCE &&
      near(rule.start, top.start) && near(rule.end, top.end)).map((rule) => rule.position);
    if (x.length < 3 || y.length < 3 || !near(y[y.length - 1], left.end)) continue;
    if (tables.some((table) => top.position >= table.y[0] && top.position < table.y[table.y.length - 1] &&
      left.position >= table.x[0] && left.position < table.x[table.x.length - 1])) continue;
    const tableLines = lines.filter((line) => line.baseline > y[0] && line.baseline <= y[y.length - 1] &&
      line.x >= left.position - RULE_TOLERANCE && line.x < right.position);
    if (tableLines.length < 3) continue;
    const cells: PdfLine[][][] = y.slice(1).map(() => x.slice(1).map(() => []));
    const fits = tableLines.every((line) => {
      const row = y.findIndex((edge) => line.baseline <= edge) - 1;
      const column = x.findIndex((edge) => line.x < edge - RULE_TOLERANCE) - 1;
      const cell = cells[row]?.[column];
      if (!cell || line.x + line.width > x[column + 1] + RULE_TOLERANCE) return false;
      cell.push(line);
      return true;
    });
    if (fits && cells.filter((row) => row.some((cell) => cell.length)).length >= 2 &&
      x.slice(1).filter((_, i) => cells.some((row) => row[i].length)).length >= 2) {
      tables.push({ x, y, cells });
    }
  }
  return tables;
}

interface TwoColumns {
  before: PdfLine[];
  left: PdfLine[];
  right: PdfLine[];
  after: PdfLine[];
}

function findColumns(lines: PdfLine[], width: number, bodySize: number): TwoColumns | undefined {
  if (lines.length < 6) return undefined;
  const gutter = Math.max(6, width * 0.015);
  let best: TwoColumns | undefined;
  let bestScore = 0;
  for (let split = width * 0.3; split < width * 0.71; split += gutter) {
    let start = 0;
    let left: PdfLine[] = [];
    let right: PdfLine[] = [];
    const consider = (end: number) => {
      if (left.length < 3 || right.length < 3) return;
      const overlapStart = Math.max(left[0].baseline, right[0].baseline) - bodySize * 0.5;
      const overlapEnd = Math.min(left[left.length - 1].baseline, right[right.length - 1].baseline) + bodySize * 0.5;
      const pairCount = (side: PdfLine[]) => side.filter((line) =>
        line.baseline >= overlapStart && line.baseline <= overlapEnd
      ).length;
      const matched = Math.min(pairCount(left), pairCount(right));
      const hasExtraColumn = (side: PdfLine[]) => side.some((line, i) =>
        i > 0 && line.baseline - side[i - 1].baseline < bodySize * 0.35
      );
      if (matched < 3 || hasExtraColumn(left) || hasExtraColumn(right)) return;
      const score = matched - Math.abs(split / width - 0.5);
      if (score > bestScore) {
        bestScore = score;
        best = { before: lines.slice(0, start), left, right, after: lines.slice(end) };
      }
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const onLeft = line.x + line.width <= split - gutter && line.width > 0;
      const onRight = line.x >= split + gutter && line.width > 0;
      const spanning = !onLeft && !onRight;
      if (spanning || (i > start && line.baseline - lines[i - 1].baseline > bodySize * 2.5)) {
        consider(i);
        start = spanning ? i + 1 : i;
        left = [];
        right = [];
      }
      if (onLeft) left.push(line);
      if (onRight) right.push(line);
    }
    consider(lines.length);
  }
  return best;
}

/** The direction of a styled run is independent of its font and emphasis. */
function directionRuns(text: string, rtlParagraph: boolean) {
  const runs: { text: string; rtl: boolean }[] = [];
  for (const token of text.split(/(\s+)/)) {
    if (!token) continue;
    const hasRtl = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(token);
    const hasLtr = /[\p{L}]/u.test(token) && !hasRtl;
    const last = runs[runs.length - 1];
    const rtl = hasRtl || (!hasLtr && (last?.rtl ?? rtlParagraph));
    if (last && last.rtl === rtl) last.text += token;
    else runs.push({ text: token, rtl });
  }
  return runs;
}

function wordParagraph(word: Word, p: PdfParagraph, columnBreak = false, inTable = false) {
  const heading = p.heading && !inTable;
  const styles = p.runs?.length ? p.runs : [{ text: p.text, size: p.ocr ? 11 : p.size, bold: p.bold, italic: false }];
  const children = styles.flatMap((style) => {
    const size = Math.max(12, Math.min(96, Math.round(style.size * 2)));
    return directionRuns(style.text, p.rtl).map((run) => new word.TextRun({
      text: run.text,
      bold: style.bold,
      boldComplexScript: style.bold,
      italics: style.italic,
      italicsComplexScript: style.italic,
      size,
      sizeComplexScript: size,
      rightToLeft: run.rtl,
    }));
  });
  if (columnBreak) children.unshift(new word.ColumnBreak());
  return new word.Paragraph({
    bidirectional: p.rtl,
    heading: heading ? word.HeadingLevel.HEADING_1 : undefined,
    alignment: p.align === "center" ? word.AlignmentType.CENTER : p.rtl ? word.AlignmentType.RIGHT : undefined,
    spacing: { before: heading ? 160 : 0, after: inTable ? 40 : 120 },
    keepNext: heading,
    children,
  });
}

function wordTable(word: Word, grid: TableGrid, page: PdfPageText, bodySize: number, availableWidth: number) {
  const tableWidth = grid.x[grid.x.length - 1] - grid.x[0];
  const scale = Math.min(1, availableWidth / tableWidth);
  const columnWidths = grid.x.slice(1).map((x, i) => toTwips((x - grid.x[i]) * scale));
  return new word.Table({
    width: { size: columnWidths.reduce((sum, width) => sum + width, 0), type: word.WidthType.DXA },
    columnWidths,
    rows: grid.cells.map((row) => new word.TableRow({
      children: row.map((lines, i) => {
        const paragraphs = buildParagraphs({ ...page, lines }, bodySize);
        return new word.TableCell({
          width: { size: columnWidths[i], type: word.WidthType.DXA },
          children: paragraphs.length ? paragraphs.map((p) => wordParagraph(word, p, false, true)) : [new word.Paragraph("")],
        });
      }),
    })),
  });
}

function pageSections(word: Word, page: PdfPageText, bodySize: number): ISectionOptions[] {
  const tables = findTables(page.rules ?? [], page.lines);
  const tableLines = new Set(tables.flatMap((table) => table.cells.flat(2)));
  const lines = page.lines.filter((line) => !tableLines.has(line)).sort(byBaseline);
  const images = page.images ?? [];
  const width = Math.min(1584, Math.max(72, page.width));
  const height = Math.min(1584, Math.max(72, page.height));
  const marginX = Math.min(72, width * 0.12);
  const marginY = Math.min(36, height * 0.10);
  const availableWidth = width - marginX * 2;
  const landscape = width > height;
  const pageSettings = {
    size: {
      width: toTwips(landscape ? height : width),
      height: toTwips(landscape ? width : height),
      orientation: landscape ? word.PageOrientation.LANDSCAPE : word.PageOrientation.PORTRAIT,
    },
    margin: { left: toTwips(marginX), right: toTwips(marginX), top: toTwips(marginY), bottom: toTwips(marginY) },
  };
  const sections: ISectionOptions[] = [];
  let flow: (Paragraph | Table)[] = [];
  const addSection = (children: (Paragraph | Table)[], column?: { count: number; space: number }) => {
    sections.push({
      properties: { page: pageSettings, type: sections.length ? word.SectionType.CONTINUOUS : word.SectionType.NEXT_PAGE, column },
      children,
    });
  };
  const flush = () => {
    if (!flow.length) return;
    addSection(flow);
    flow = [];
  };
  const paragraphs = (part: PdfLine[], columnBreak = false) =>
    buildParagraphs({ ...page, lines: part }, bodySize).map((p, i) => wordParagraph(word, p, columnBreak && i === 0));
  const appendText = (part: PdfLine[]) => {
    const cols = availableWidth >= 260 ? findColumns(part, page.width, bodySize) : undefined;
    if (!cols) {
      flow.push(...paragraphs(part));
      return;
    }
    const columnLines = [...cols.left, ...cols.right];
    const rtl = columnLines.filter((line) => line.rtl).length > columnLines.length / 2;
    flow.push(...paragraphs(cols.before));
    if (!rtl && word.ColumnBreak) {
      flush();
      addSection([...paragraphs(cols.left), ...paragraphs(cols.right, true)], { count: 2, space: toTwips(24) });
    } else {
      flow.push(...paragraphs(rtl ? cols.right : cols.left), ...paragraphs(rtl ? cols.left : cols.right));
    }
    flow.push(...paragraphs(cols.after));
  };

  const objects = [
    ...tables.map((grid) => ({ top: grid.y[0], content: wordTable(word, grid, page, bodySize, availableWidth) })),
    ...images.map((image) => {
      const scale = Math.min(1, availableWidth / image.width, (height - marginY * 2 - 14) / image.height) * 96 / 72;
      return {
        top: image.y,
        content: new word.Paragraph({
          spacing: { after: 120 },
          children: [new word.ImageRun({
            type: "png",
            data: image.data,
            transformation: { width: Math.max(1, Math.round(image.width * scale)), height: Math.max(1, Math.round(image.height * scale)) },
          })],
        }),
      };
    }),
  ].sort((a, b) => a.top - b.top);

  let start = 0;
  for (const object of objects) {
    let end = start;
    while (end < lines.length && lines[end].baseline <= object.top) end++;
    appendText(lines.slice(start, end));
    flow.push(object.content);
    start = end;
  }
  appendText(lines.slice(start));
  flush();
  if (!sections.length) addSection([new word.Paragraph("")]);
  return sections;
}

export function createWordDocument(word: Word, pages: PdfPageText[]) {
  const bodySize = documentBodySize(pages);
  return new word.Document({ sections: pages.flatMap((page) => pageSections(word, page, bodySize)) });
}
