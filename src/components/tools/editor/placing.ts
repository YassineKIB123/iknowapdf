/** Turns what the pointer did on the page into items. */
import type { EditLine, EditorPage, EditRun, EditStyle } from "@/lib/pdf/editor/lines";
import type { EditItem, ItemKind } from "@/lib/pdf/editor/objects";
import type { Handle } from "./ItemBox";
import type { ItemLook } from "./useEditor";

export type Point = [number, number];

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

/** Lines and drawings: a box around the points, which are kept as fractions of it. */
export function boxAround(points: Point[]): Pick<EditItem, "x" | "y" | "width" | "height" | "points"> {
  const side = (values: number[]) => {
    const min = Math.min(...values);
    const size = Math.max(...values) - min;
    // A straight line has no width; browsers don't draw into an empty box.
    return size < 1 ? { start: min - (1 - size) / 2, size: 1 } : { start: min, size };
  };
  const h = side(points.map((p) => p[0]));
  const v = side(points.map((p) => p[1]));
  return { x: h.start, y: v.start, width: h.size, height: v.size, points: points.map(([x, y]) => [(x - h.start) / h.size, (y - v.start) / v.size]) };
}

/** Marks for text follow the lines and letters under the pointer. */
function textMarks(kind: "highlight" | "strike" | "underline", lines: EditLine[], from: Point, to: Point): Pick<EditItem, "x" | "y" | "width" | "height">[] {
  const [left, right] = [Math.min(from[0], to[0]), Math.max(from[0], to[0])];
  const [top, bottom] = [Math.min(from[1], to[1]), Math.max(from[1], to[1])];
  return lines.flatMap((line) => {
    if (line.angle) return [];
    const [high, low] = [line.y - line.size * 0.82, line.y + line.size * 0.24];
    if (Math.min(bottom, low) - Math.max(top, high) < Math.min(bottom - top, (low - high) * 0.35)) return [];
    if (bottom < high || top > low) return [];
    let [start, end] = [Infinity, -Infinity];
    for (let i = 0; i < line.spots.length; i += 2) {
      const middle = (line.spots[i] + line.spots[i + 1]) / 2;
      if (middle < left || middle > right) continue;
      start = Math.min(start, line.spots[i]);
      end = Math.max(end, line.spots[i + 1]);
    }
    if (end - start < 1) return [];
    if (kind === "highlight") return [{ x: start, y: high, width: end - start, height: low - high }];
    if (kind === "strike") return [{ x: start, y: line.y - line.size * 0.26 - 2, width: end - start, height: 4 }];
    return [{ x: start, y: line.y, width: end - start, height: Math.max(2, line.size * 0.16) }];
  });
}

export const lineArea = (line: EditLine): [Point, Point] => [[line.x - 1, line.y - line.size * 0.86], [line.x + line.width + 1, line.y + line.size * 0.28]];

/** The boxes an area on the page stands for. */
export function placeItem(kind: ItemKind, from: Point, to: Point, page: EditorPage, lines: EditLine[], even: boolean): Pick<EditItem, "x" | "y" | "width" | "height" | "points">[] {
  const inPage = ([x, y]: Point): Point => [clamp(x, 0, page.width), clamp(y, 0, page.height)];
  const [a, b] = [inPage(from), inPage(to)];
  if (kind === "line" || kind === "arrow") {
    if (even) {
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const angle = Math.round(Math.atan2(b[1] - a[1], b[0] - a[0]) / (Math.PI / 4)) * (Math.PI / 4);
      return [boxAround([a, [a[0] + Math.cos(angle) * length, a[1] + Math.sin(angle) * length]])];
    }
    return [boxAround([a, b])];
  }
  if (kind === "highlight" || kind === "strike" || kind === "underline") {
    const marks = textMarks(kind, lines, a, b);
    if (marks.length) return marks;
  }
  let [width, height] = [Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])];
  if (even && (kind === "rect" || kind === "ellipse")) width = height = Math.max(width, height);
  return [{ x: b[0] < a[0] ? a[0] - width : a[0], y: b[1] < a[1] ? a[1] - height : a[1], width: Math.max(4, width), height: Math.max(4, height) }];
}

/** The item after one of its handles was dragged to `to`. */
export function resizeItem(item: EditItem, handle: Handle, to: Point, free: boolean): EditItem {
  if (handle === "start" || handle === "end") {
    const points = (item.points ?? []).map(([x, y]): Point => [item.x + x * item.width, item.y + y * item.height]);
    points[handle === "start" ? 0 : 1] = to;
    return { ...item, ...boxAround(points) };
  }
  const west = handle === "nw" || handle === "sw";
  const north = handle === "nw" || handle === "ne";
  const right = item.x + item.width;
  const bottom = item.y + item.height;
  let width = Math.max(4, west ? right - to[0] : to[0] - item.x);
  let height = Math.max(4, north ? bottom - to[1] : to[1] - item.y);
  const fixed = ["image", "signature", "check", "cross", "dot"].includes(item.kind) !== free;
  if (fixed) {
    const scale = Math.max(width / item.width, height / item.height, 4 / Math.min(item.width, item.height));
    width = item.width * scale;
    height = item.height * scale;
  }
  return { ...item, x: west ? right - width : item.x, y: north ? bottom - height : item.y, width, height };
}

/** The colour of the paper around a place, from the page as it is drawn. */
export function paperColor(canvas: HTMLCanvasElement | null, page: EditorPage, box: { x: number; y: number; width: number; height: number }): string {
  const context = canvas?.getContext("2d");
  if (!canvas || !context || !canvas.width) return "#ffffff";
  const scale = canvas.width / page.width;
  const [x0, y0] = [clamp(Math.floor(box.x * scale) - 2, 0, canvas.width - 1), clamp(Math.floor(box.y * scale) - 2, 0, canvas.height - 1)];
  const [x1, y1] = [clamp(Math.ceil((box.x + box.width) * scale) + 2, x0, canvas.width - 1), clamp(Math.ceil((box.y + box.height) * scale) + 2, y0, canvas.height - 1)];
  const [w, h] = [x1 - x0 + 1, y1 - y0 + 1];
  const counts = new Map<number, number>();
  for (const [x, y, width, height] of [[x0, y0, w, 1], [x0, y1, w, 1], [x0, y0, 1, h], [x1, y0, 1, h]]) {
    const { data } = context.getImageData(x, y, width, height);
    for (let i = 0; i < data.length; i += 4) {
      const color = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
      counts.set(color, (counts.get(color) ?? 0) + 1);
    }
  }
  const [color] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [0xffffff];
  return `#${color.toString(16).padStart(6, "0")}`;
}

const light = (hex: string) => [1, 3, 5].reduce((sum, i, k) => sum + parseInt(hex.slice(i, i + 2), 16) * [0.3, 0.59, 0.11][k], 0);

/** New text looks like the text next to it. */
export function styleNear(page: EditorPage, [x, y]: Point, paper: string): EditStyle {
  const away = (l: EditLine) => Math.abs(l.y - y) + 0.4 * Math.max(0, l.x - x, x - l.x - l.width);
  const level = page.lines.filter((l) => !l.angle).sort((a, b) => away(a) - away(b));
  // Far from any text, the look most of the page has is the better guess.
  const close = level.length && away(level[0]) < level[0].size * 3 ? [level[0]] : level;
  const counts = new Map<string, { run: EditRun; letters: number }>();
  for (const run of close.flatMap((l) => l.runs)) {
    const key = `${run.style.font}|${run.style.family}|${run.style.size}|${run.style.color}`;
    counts.set(key, { run, letters: (counts.get(key)?.letters ?? 0) + run.text.length });
  }
  const run = [...counts.values()].sort((a, b) => b.letters - a.letters)[0]?.run;
  const style: EditStyle = run ? run.style : { font: "", family: "IKSans", twin: true, bold: false, italic: false, size: 12, color: "#000000", tracking: 0, rise: 0, underline: false, strike: false };
  const color = Math.abs(light(style.color) - light(paper)) < 90 ? (light(paper) > 128 ? "#000000" : "#ffffff") : style.color;
  return { ...style, color, tracking: 0, rise: 0, underline: false, strike: false };
}

/** A picture of `width` by `height` pixels, in the middle of the visible part of the page. */
export function pictureBox(page: EditorPage, visible: Point, width: number, height: number, share: number) {
  const scale = Math.min((page.width * share) / width, (page.height * share) / height, 0.75);
  const [w, h] = [width * scale, height * scale];
  return { x: clamp(visible[0] - w / 2, 0, page.width - w), y: clamp(visible[1] - h / 2, 0, page.height - h), width: w, height: h };
}

export const newItem = (id: string, page: number, kind: ItemKind, look: ItemLook, box: Pick<EditItem, "x" | "y" | "width" | "height" | "points">): EditItem => ({ id, page, kind, ...look, ...box });
