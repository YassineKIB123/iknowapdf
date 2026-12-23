/** Tables as rows and columns of text, for Excel and plain text. */
import type { Line, Paragraph, Table, TableCell } from "./page-layout";
import { makePiece, type Unit } from "./text-pieces";

/** One value of a table of numbers, or the dash that stands for none. */
const FIGURE = /^([-\u2212\u2013\u2014]|[-+\u2212\u2013]?[$\u20ac\u00a3]?\d[\d.,]*[%*\u2020\u2021]?)$/;

const textOf = (line: Line) => line.pieces.map((p) => p.text).join(" ").trim();

/** Paragraphs of a cell, also from blocks nested in it. */
export function cellParagraphs(cell: TableCell): Paragraph[] {
  return cell.blocks.flatMap((b): Paragraph[] => {
    if (b.kind === "text") return [b];
    if (b.kind === "table") return b.cells.flatMap(cellParagraphs);
    if (b.kind === "columns") return b.columns.flatMap((c) => c.blocks.filter((x): x is Paragraph => x.kind === "text"));
    return [];
  });
}

/**
 * Tables often have lines only around groups of rows. When the text in all columns lines up, every
 * line of text becomes a row of its own.
 */
export function splitRows(table: Table): Table {
  const rows = table.ys.length - 1;
  const ys = [table.ys[0]];
  const cells: TableCell[] = [];
  /** Where the rows of the original table start now. */
  const starts: number[] = [];
  const spanning = table.cells.filter((c) => c.rowSpan > 1);
  for (let r = 0; r < rows; r++) {
    const own = table.cells.filter((c) => c.row === r && c.rowSpan === 1);
    const at = ys.length - 1;
    starts.push(at);
    const cuts = spanning.some((c) => c.row <= r && c.row + c.rowSpan > r) ? [] : cutsOf(own);
    ys.push(...cuts, table.ys[r + 1]);
    for (const cell of own) {
      if (!cuts.length) {
        cells.push({ ...cell, row: at });
        continue;
      }
      const edges = [table.ys[r], ...cuts, table.ys[r + 1]];
      const paragraphs = cellParagraphs(cell);
      for (let i = 0; i + 1 < edges.length; i++) {
        const blocks = paragraphs.flatMap((p) => p.lines.filter((l) => l.y > edges[i] && l.y <= edges[i + 1]).map((l): Paragraph => ({ ...p, lines: [l], tabs: [], list: undefined })));
        cells.push({
          ...cell, row: at + i, blocks,
          box: { ...cell.box, y: edges[i], height: edges[i + 1] - edges[i] },
          borders: { left: cell.borders.left, right: cell.borders.right, top: i ? undefined : cell.borders.top, bottom: i + 2 === edges.length ? cell.borders.bottom : undefined },
        });
      }
    }
  }
  starts.push(ys.length - 1);
  for (const cell of spanning) {
    const end = Math.min(rows, cell.row + cell.rowSpan);
    cells.push({ ...cell, row: starts[cell.row], rowSpan: starts[end] - starts[cell.row] });
  }
  return { ...table, ys, cells: cells.sort((a, b) => a.row - b.row || a.col - b.col) };
}

/** Heights between the lines of a row of cells, when each line is a record. */
function cutsOf(cells: TableCell[]): number[] {
  if (cells.some((c) => c.blocks.some((b) => b.kind === "table" || b.kind === "columns"))) return [];
  const filled = cells.map((c) => cellParagraphs(c).flatMap((p) => p.lines)).filter((lines) => lines.length);
  if (filled.length < 2) return [];
  const levels: { y: number; size: number }[] = [];
  for (const line of filled.flat().sort((a, b) => a.y - b.y)) {
    const last = levels[levels.length - 1];
    if (last && line.y - last.y < line.size * 0.4) continue;
    levels.push({ y: line.y, size: line.size });
  }
  if (levels.length < 2) return [];
  const full = filled.filter((lines) => lines.length === levels.length);
  // Wrapped sentences also line up; numbers on every line don't come from wrapping.
  const listed = full.some((lines) => lines.every((l) => {
    const words = textOf(l).split(/\s+/);
    return (words.length <= 3 && /\d|^[-\u2013\u2014]$/.test(textOf(l))) || words.every((w) => FIGURE.test(w));
  }));
  if (full.length < 2 || full.length < filled.length * 0.6 || !listed || filled.some((lines) => lines.length > levels.length)) return [];
  return levels.slice(1).map((l) => l.y - l.size * 0.95);
}

/** Position of each piece of a tabbed line among the tab stops of its paragraph. */
export function tabbedCells(p: Paragraph): { col: number; line: Line }[][] {
  const stops = p.tabs.map((t) => t.x);
  return p.lines.map((line) => {
    let previous = -1;
    return line.pieces.map((piece, i) => {
      let col = i;
      if (i) {
        const place = (x: number, k: number) => Math.abs((p.tabs[k].align === "right" ? piece.x1 : p.tabs[k].align === "center" ? (piece.x0 + piece.x1) / 2 : piece.x0) - x);
        const near = stops.map((x, k) => ({ k, d: place(x, k) })).sort((a, b) => a.d - b.d)[0];
        if (near) col = near.k + 1;
      }
      col = Math.max(previous + 1, col);
      previous = col;
      return { col, line: { ...line, pieces: [piece], x0: piece.x0, x1: piece.x1 } };
    });
  });
}

interface Word {
  units: Unit[];
  text: string;
  x0: number;
  x1: number;
}

function wordsOf(line: Line): Word[] {
  const words: Word[] = [];
  for (const piece of line.pieces) {
    let open: Unit[] = [];
    const close = () => {
      if (open.length) words.push({ units: open, text: open.map((u) => u.text).join(""), x0: Math.min(...open.map((u) => u.x0)), x1: Math.max(...open.map((u) => u.x1)) });
      open = [];
    };
    for (const unit of piece.units) {
      if (unit.text.trim()) open.push(unit);
      else close();
    }
    close();
  }
  return words.sort((a, b) => a.x0 - b.x0);
}

/** Narrow columns of numbers can look like one column with spaces: "28.07 9.33". Gives each its own. */
export function splitColumns(table: Table): Table {
  let result = table;
  for (let c = table.xs.length - 2; c >= 0; c--) result = splitColumn(result, c);
  return result;
}

function splitColumn(table: Table, c: number): Table {
  const own = table.cells.filter((cell) => cell.col === c && cell.colSpan === 1);
  const rows = own.flatMap((cell) => {
    const paragraphs = cellParagraphs(cell);
    const lines = paragraphs.flatMap((p) => p.lines);
    return lines.length === 1 && !paragraphs[0].rtl ? [{ cell, paragraph: paragraphs[0], line: lines[0], words: wordsOf(lines[0]) }] : [];
  });
  const figures = rows.filter((r) => r.words.length > 1 && r.words.every((w) => FIGURE.test(w.text)));
  const counts = new Map<number, number>();
  for (const r of figures) counts.set(r.words.length, (counts.get(r.words.length) ?? 0) + 1);
  const [count, agreeing] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
  if (agreeing < 3 || agreeing < rows.length * 0.5) return table;
  const model = figures.filter((r) => r.words.length === count);
  const cuts: number[] = [];
  for (let i = 0; i + 1 < count; i++) {
    const end = Math.max(...model.map((r) => r.words[i].x1));
    const start = Math.min(...model.map((r) => r.words[i + 1].x0));
    const gaps = model.map((r) => (r.words[i + 1].x0 - r.words[i].x1) / r.line.size).sort((a, b) => a - b);
    // An ordinary space: "12 500" is one number.
    if (start <= end || gaps[Math.floor(gaps.length / 2)] < 0.36) return table;
    cuts.push((end + start) / 2);
  }
  const xs = [...table.xs.slice(0, c + 1), ...cuts, ...table.xs.slice(c + 1)];
  const cells = table.cells.flatMap((cell): TableCell[] => {
    if (cell.col > c) return [{ ...cell, col: cell.col + count - 1 }];
    if (cell.col + cell.colSpan <= c) return [cell];
    const whole = { ...cell, colSpan: cell.colSpan + count - 1 };
    const row = rows.find((r) => r.cell === cell);
    if (!row) return cell.blocks.length || cell.colSpan > 1 ? [whole] : Array.from({ length: count }, (_, i) => partOf(cell, xs, c + i, i, count, []));
    const parts: Word[][] = Array.from({ length: count }, () => []);
    for (const w of row.words) parts[cuts.filter((x) => (w.x0 + w.x1) / 2 > x).length].push(w);
    const filled = parts.filter((p) => p.length);
    const apart = filled.every((p, i) => !i || p[0].x0 - filled[i - 1][filled[i - 1].length - 1].x1 > row.line.size * 0.36);
    if (!apart || (filled.length < count && !figures.includes(row))) return [whole];
    return parts.map((words, i) => partOf(cell, xs, c + i, i, count, words.length ? [lineOf(row.paragraph, row.line, words)] : []));
  });
  return { ...table, xs, cells };
}

function lineOf(p: Paragraph, line: Line, words: Word[]): Paragraph {
  const piece = makePiece(words.map((w) => ({ x0: w.x0, x1: w.x1, units: w.units })), line.y);
  return { ...p, lines: [{ ...line, pieces: [piece], x0: piece.x0, x1: piece.x1 }], tabs: [], list: undefined, align: "left", left: piece.x0, right: piece.x1, first: piece.x0 };
}

function partOf(cell: TableCell, xs: number[], col: number, index: number, count: number, blocks: Paragraph[]): TableCell {
  const { borders } = cell;
  return { ...cell, col, colSpan: 1, blocks, box: { ...cell.box, x: xs[col], width: xs[col + 1] - xs[col] }, borders: { ...borders, left: index ? undefined : borders.left, right: index === count - 1 ? borders.right : undefined } };
}
