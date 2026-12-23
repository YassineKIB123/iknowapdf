/** Finds tables drawn with lines or colored cells and works out their grid, merged cells included. */
import type { Box, Drawing, Fill, PageContent, Stroke } from "./page-content";
import type { Piece } from "./text-pieces";

export interface Edge {
  width: number;
  color: string;
  dashed: boolean;
}

export interface GridCell {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
  box: Box;
  pieces: Piece[];
  /** Tables drawn inside this cell. */
  inner: Grid[];
  shade?: string;
  borders: { top?: Edge; right?: Edge; bottom?: Edge; left?: Edge };
}

export interface Grid {
  xs: number[];
  ys: number[];
  cells: GridCell[];
  box: Box;
}

interface Line extends Edge {
  at: number;
  start: number;
  end: number;
  /** Side of a colored box: divides cells but isn't drawn. */
  soft: boolean;
  source?: Stroke | Fill;
}

const SNAP = 2.4;
const JOIN = 3;

/** Merges pieces of the same line: cell borders are often drawn cell by cell. */
function mergeLines(lines: Line[]): Line[] {
  const sorted = [...lines].sort((a, b) => a.at - b.at || a.start - b.start);
  const out: Line[] = [];
  for (const line of sorted) {
    let host: Line | undefined;
    for (let i = out.length - 1; i >= 0 && line.at - out[i].at <= 1.3; i--) {
      if (line.start <= out[i].end + JOIN && line.end >= out[i].start - JOIN && out[i].soft === line.soft && (line.soft || (out[i].color === line.color && Math.abs(out[i].width - line.width) < 0.6))) {
        host = out[i];
        break;
      }
    }
    if (host) {
      host.start = Math.min(host.start, line.start);
      host.end = Math.max(host.end, line.end);
    } else out.push({ ...line });
  }
  return out;
}

function snapPositions(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const groups: number[][] = [];
  for (const v of sorted) {
    const last = groups[groups.length - 1];
    if (last && v - last[last.length - 1] <= SNAP) last.push(v);
    else groups.push([v]);
  }
  return groups.map((g) => (g[0] + g[g.length - 1]) / 2);
}

/** Share of `from`-`to` that lines close to `at` cover. */
function coverage(lines: Line[], at: number, from: number, to: number): { share: number; best?: Line } {
  let covered = 0;
  let best: Line | undefined;
  const spans: [number, number][] = [];
  for (const line of lines) {
    if (Math.abs(line.at - at) > SNAP + 0.6) continue;
    const start = Math.max(line.start, from);
    const end = Math.min(line.end, to);
    if (end - start <= 0) continue;
    spans.push([start, end]);
    if (!best || (best.soft && !line.soft) || (best.soft === line.soft && line.width > best.width)) best = line;
  }
  spans.sort((a, b) => a[0] - b[0]);
  let reach = from;
  for (const [start, end] of spans) {
    if (end > reach) covered += end - Math.max(start, reach);
    reach = Math.max(reach, end);
  }
  return { share: covered / Math.max(0.01, to - from), best };
}

export const holds = (box: Box, p: Piece, slack = 1) => {
  const cx = (p.x0 + p.x1) / 2;
  const cy = p.y - p.size * 0.3;
  return cx > box.x - slack && cx < box.x + box.width + slack && cy > box.y - slack && cy < box.y + box.height + slack;
};

function buildGrid(hs: Line[], vs: Line[], page: PageContent): Grid | null {
  const spanX = hs.flatMap((l) => [l.start, l.end]);
  const spanY = vs.flatMap((l) => [l.start, l.end]);
  const left = Math.min(...vs.map((l) => l.at), ...spanX);
  const right = Math.max(...vs.map((l) => l.at), ...spanX);
  const top = Math.min(...hs.map((l) => l.at), ...spanY);
  const bottom = Math.max(...hs.map((l) => l.at), ...spanY);
  const xs = snapPositions([left, right, ...vs.map((l) => l.at)]);
  const ys = snapPositions([top, bottom, ...hs.map((l) => l.at)]);
  const nx = xs.length - 1;
  const ny = ys.length - 1;
  if (nx < 1 || ny < 1 || nx * ny > 6000) return null;

  // Cells without a line between them are one cell. Groups are grown until they are rectangles.
  const group = Array.from({ length: nx * ny }, (_, i) => i);
  const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i])));
  const join = (a: number, b: number) => {
    const [ra, rb] = [find(a), find(b)];
    if (ra !== rb) group[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  for (let r = 0; r < ny; r++) {
    for (let c = 0; c < nx; c++) {
      if (c + 1 < nx && coverage(vs, xs[c + 1], ys[r], ys[r + 1]).share < 0.55) join(r * nx + c, r * nx + c + 1);
      if (r + 1 < ny && coverage(hs, ys[r + 1], xs[c], xs[c + 1]).share < 0.55) join(r * nx + c, (r + 1) * nx + c);
    }
  }
  for (let changed = true; changed; ) {
    changed = false;
    const bounds = new Map<number, [number, number, number, number]>();
    for (let i = 0; i < nx * ny; i++) {
      const id = find(i);
      const r = Math.floor(i / nx);
      const c = i % nx;
      const b = bounds.get(id);
      if (!b) bounds.set(id, [r, c, r, c]);
      else {
        b[0] = Math.min(b[0], r);
        b[1] = Math.min(b[1], c);
        b[2] = Math.max(b[2], r);
        b[3] = Math.max(b[3], c);
      }
    }
    for (const [id, [r0, c0, r1, c1]] of bounds) {
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          if (find(r * nx + c) !== find(id)) {
            join(r * nx + c, id);
            changed = true;
          }
        }
      }
    }
  }
  const cells = new Map<number, GridCell>();
  for (let i = 0; i < nx * ny; i++) {
    const id = find(i);
    const r = Math.floor(i / nx);
    const c = i % nx;
    const cell = cells.get(id);
    if (!cell) cells.set(id, { row: r, col: c, rowSpan: 1, colSpan: 1, box: { x: 0, y: 0, width: 0, height: 0 }, pieces: [], inner: [], borders: {} });
    else {
      cell.rowSpan = Math.max(cell.rowSpan, r - cell.row + 1);
      cell.colSpan = Math.max(cell.colSpan, c - cell.col + 1);
    }
  }
  const edge = (lines: Line[], at: number, from: number, to: number): Edge | undefined => {
    const { share, best } = coverage(lines.filter((l) => !l.soft), at, from, to);
    return share > 0.55 && best ? { width: best.width, color: best.color, dashed: best.dashed } : undefined;
  };
  for (const cell of cells.values()) {
    const x0 = xs[cell.col];
    const x1 = xs[cell.col + cell.colSpan];
    const y0 = ys[cell.row];
    const y1 = ys[cell.row + cell.rowSpan];
    cell.box = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    cell.borders = { top: edge(hs, y0, x0, x1), bottom: edge(hs, y1, x0, x1), left: edge(vs, x0, y0, y1), right: edge(vs, x1, y0, y1) };
    let shade: Fill | undefined;
    for (const f of page.fills) {
      const w = Math.min(f.x + f.width, x1) - Math.max(f.x, x0);
      const h = Math.min(f.y + f.height, y1) - Math.max(f.y, y0);
      if (w > 0 && h > 0 && w * h > cell.box.width * cell.box.height * 0.55 && (!shade || f.op >= shade.op)) shade = f;
    }
    if (shade && !/^#f[ef]f[ef]f[ef]$/.test(shade.color)) cell.shade = shade.color;
  }
  return { xs, ys, cells: [...cells.values()].sort((a, b) => a.row - b.row || a.col - b.col), box: { x: xs[0], y: ys[0], width: xs[nx] - xs[0], height: ys[ny] - ys[0] } };
}

const overlapArea = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/** Bars of a chart: colored boxes that end between the grid lines running behind them. */
function hasBars(grid: Grid, page: PageContent): boolean {
  const lines = page.strokes.filter((s) => s.axis === "h" && s.start < grid.box.x + grid.box.width && s.end > grid.box.x && s.at > grid.box.y - 2 && s.at < grid.box.y + grid.box.height + 2);
  const uprights = page.strokes.filter((s) => s.axis === "v" && s.end > grid.box.y && s.start < grid.box.y + grid.box.height && s.at > grid.box.x - 2 && s.at < grid.box.x + grid.box.width + 2);
  let bars = 0;
  for (const f of [...page.fills, ...page.pictures]) {
    if (overlapArea(grid.box, f) < f.width * f.height * 0.8 || f.width < 3 || f.height < 3) continue;
    const crossed = lines.some((s) => s.at > f.y + 2.5 && s.at < f.y + f.height - 2.5 && s.start < f.x + 1 && s.end > f.x + f.width - 1);
    const crossedUp = uprights.some((s) => s.at > f.x + 2.5 && s.at < f.x + f.width - 2.5 && s.start < f.y + 1 && s.end > f.y + f.height - 1);
    const loose = (at: number, list: typeof lines) => !list.some((s) => Math.abs(s.at - at) < 2.4);
    if ((crossed && (loose(f.y, lines) || loose(f.y + f.height, lines))) || (crossedUp && (loose(f.x, uprights) || loose(f.x + f.width, uprights)))) bars++;
  }
  return bars >= 2;
}

/** Drawings that fill a good part of the grid mean it's a chart or a picture. */
function isDrawn(grid: Grid, drawings: Drawing[]): boolean {
  let area = 0;
  for (const d of drawings) {
    const inside = overlapArea(grid.box, d);
    if (inside > 0 || (d.width < 1 || d.height < 1)) area += inside;
    if (d.width > 14 && d.height > 14 && inside > d.width * d.height * 0.25) {
      const crosses = grid.xs.slice(1, -1).some((x) => x > d.x + 4 && x < d.x + d.width - 4) || grid.ys.slice(1, -1).some((y) => y > d.y + 4 && y < d.y + d.height - 4);
      if (crosses) return true;
    }
  }
  return area > grid.box.width * grid.box.height * 0.5;
}

/** Splits pieces that run across a vertical line at the gap between two words. */
export function splitAtLines(pieces: Piece[], verticals: { at: number; start: number; end: number }[], split: (p: Piece, x: number) => Piece[]): Piece[] {
  let out = pieces;
  for (const v of verticals) {
    if (v.end - v.start < 6) continue;
    out = out.flatMap((p) => {
      const middle = p.y - p.size * 0.3;
      if (middle < v.start || middle > v.end || v.at <= p.x0 + 1 || v.at >= p.x1 - 1) return [p];
      return split(p, v.at);
    });
  }
  return out;
}

/** Tables on the page. What they consist of is taken out of `page`, their text stays in the cells. */
export const strokeBox = (s: Stroke): Box => (s.axis === "h" ? { x: s.start, y: s.at, width: s.end - s.start, height: 0 } : { x: s.at, y: s.start, width: 0, height: s.end - s.start });

export function findRuledTables(page: PageContent, pieces: Piece[]): { grids: Grid[]; charts: Box[]; rest: Piece[]; loose: (Box & { op: number })[] } {
  const charts: Box[] = [];
  const colored = page.fills.filter((f) => f.width > 8 && f.height > 6 && !(f.width > page.width * 0.97 && f.height > page.height * 0.9) && pieces.some((p) => holds(f, p, 0)));
  const linesOf = (axis: "h" | "v"): Line[] => [
    ...page.strokes.filter((s) => s.axis === axis && s.end - s.start > 3).map((s) => ({ at: s.at, start: s.start, end: s.end, width: s.width, color: s.color, dashed: s.dashed, soft: false, source: s })),
    ...colored.flatMap((f) => (axis === "h"
      ? [f.y, f.y + f.height].map((at) => ({ at, start: f.x, end: f.x + f.width, width: 0, color: f.color, dashed: false, soft: true, source: f }))
      : [f.x, f.x + f.width].map((at) => ({ at, start: f.y, end: f.y + f.height, width: 0, color: f.color, dashed: false, soft: true, source: f })))),
  ];
  const hs = mergeLines(linesOf("h"));
  const vs = mergeLines(linesOf("v"));

  // Lines that touch belong together.
  const all = [...hs, ...vs];
  const parent = all.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  hs.forEach((h, i) => {
    vs.forEach((v, k) => {
      if (h.at >= v.start - JOIN && h.at <= v.end + JOIN && v.at >= h.start - JOIN && v.at <= h.end + JOIN) parent[find(i)] = find(hs.length + k);
    });
  });
  const parts = new Map<number, { hs: Line[]; vs: Line[] }>();
  all.forEach((line, i) => {
    const id = find(i);
    let part = parts.get(id);
    if (!part) parts.set(id, (part = { hs: [], vs: [] }));
    (i < hs.length ? part.hs : part.vs).push(line);
  });

  const grids: Grid[] = [];
  const frames: Line[] = [];
  for (const part of parts.values()) {
    if (part.hs.length < 2 && part.vs.length < 2) continue;
    if (!part.vs.length || !part.hs.length) continue;
    const grid = buildGrid(part.hs, part.vs, page);
    if (!grid || grid.box.width < 24 || grid.box.height < 9) continue;
    if (isDrawn(grid, page.drawings)) continue;
    if (hasBars(grid, page)) {
      charts.push(grid.box);
      continue;
    }
    // A frame around the page isn't a table: it stays a picture behind the text.
    if (grid.cells.length === 1 && grid.box.width > page.width * 0.8 && grid.box.height > page.height * 0.7) {
      frames.push(...part.hs, ...part.vs);
      continue;
    }
    const inside = pieces.filter((p) => holds(grid.box, p));
    for (const cell of grid.cells) cell.pieces = inside.filter((p) => holds(cell.box, p, 0));
    const filled = grid.cells.filter((c) => c.pieces.length).length;
    if (!filled) continue;
    // Two lines crossing under a title, not cells.
    if (grid.cells.length === 1 && !(part.hs.length >= 2 && part.vs.length >= 2)) continue;
    grids.push(grid);
  }
  // A table inside a cell of another one stays there.
  grids.sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height);
  const top: Grid[] = [];
  for (const grid of grids) {
    const outer = top.find((t) => overlapArea(t.box, grid.box) > grid.box.width * grid.box.height * 0.5);
    if (!outer) {
      top.push(grid);
      continue;
    }
    const cell = outer.cells.find((c) => overlapArea(c.box, grid.box) > grid.box.width * grid.box.height * 0.9);
    if (!cell || grid.cells.length < 2) continue;
    cell.inner.push(grid);
    const taken = new Set(grid.cells.flatMap((c) => c.pieces));
    cell.pieces = cell.pieces.filter((p) => !taken.has(p));
  }

  const inTable = new Set(top.flatMap((g) => g.cells.flatMap((c) => [...c.pieces, ...c.inner.flatMap((i) => i.cells.flatMap((k) => k.pieces))])));
  const within = (b: Box) => top.some((g) => b.x >= g.box.x - 3 && b.y >= g.box.y - 3 && b.x + b.width <= g.box.x + g.box.width + 3 && b.y + b.height <= g.box.y + g.box.height + 3);
  // What is drawn inside a table without being part of its lines: boxes to tick, lines to write on.
  const nested = top.flatMap((g) => [g, ...g.cells.flatMap((c) => c.inner)]);
  const loose: (Box & { op: number })[] = [];
  const framed = (s: Stroke) => frames.some((f) => !f.soft && Math.abs(f.at - s.at) < 1.6 && s.start > f.start - 2 && s.end < f.end + 2 && hs.includes(f) === (s.axis === "h"));
  page.strokes = page.strokes.filter((s) => {
    const box = strokeBox(s);
    if (frames.length && framed(s)) {
      loose.push({ ...box, op: s.op });
      return false;
    }
    if (!within(box)) return true;
    const middle = (s.start + s.end) / 2;
    const border = nested.some((g) => (s.axis === "h" ? g.ys : g.xs).some((at) => Math.abs(at - s.at) < 1.6) && (s.axis === "h" ? middle > g.box.x - 2 && middle < g.box.x + g.box.width + 2 : middle > g.box.y - 2 && middle < g.box.y + g.box.height + 2));
    if (!border) loose.push({ ...box, op: s.op });
    return false;
  });
  page.fills = page.fills.filter((f) => {
    if (!within(f)) return true;
    const thin = f.width < 2.5 || f.height < 2.5;
    const shade = nested.some((g) => g.cells.some((c) => c.shade && overlapArea(f, c.box) > c.box.width * c.box.height * 0.6));
    const border = thin && nested.some((g) => g.xs.some((x) => Math.abs(x - f.x - f.width / 2) < 2) || g.ys.some((y) => Math.abs(y - f.y - f.height / 2) < 2));
    if (!shade && !border && !/^#f[ef]f[ef]f[ef]$/.test(f.color)) loose.push({ x: f.x, y: f.y, width: f.width, height: f.height, op: f.op });
    return false;
  });
  return { loose, grids: top.sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x), charts, rest: pieces.filter((p) => !inTable.has(p)) };
}
