/** Things people put on a page. Preview and export draw them from the same paths. */
import { parseColor, type PathSegment, type VectorPath, type VectorShape } from "../office/display-list";
import type { EditRun } from "./lines";

export type ShapeKind = "strike" | "underline" | "rect" | "ellipse" | "line" | "arrow" | "check" | "cross" | "dot" | "freehand";
export type ItemKind = ShapeKind | "whiteout" | "highlight" | "link" | "image" | "signature" | "field";

interface Placed {
  id: string;
  page: number;
  x: number;
  y: number;
}

/** A box with something in it. */
export interface EditItem extends Placed {
  kind: ItemKind;
  width: number;
  height: number;
  color: string;
  /** Line width in points. */
  thickness: number;
  /** Lines and drawings, as fractions of the box. */
  points?: [number, number][];
  url?: string;
  /** Picture as a data URL. */
  src?: string;
  /** Content of a form field. */
  text?: string;
}

/** New text. `y` is the baseline of its first line, `x` the side it starts on: right for right-to-left text. */
export interface EditText extends Placed {
  kind: "text";
  runs: EditRun[];
  rtl: boolean;
  url?: string;
}

export type EditObject = EditItem | EditText;

/** What happened to a line that was on the page. */
export interface LineChange {
  runs: EditRun[];
  x: number;
  y: number;
  deleted?: boolean;
  /** A new address, or "" to remove the link. */
  url?: string;
}

export const LINE_SPACING = 1.2;

export function rgba(hex: string, alpha = 1): [number, number, number, number] {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return parseColor(`rgba(${r},${g},${b},${alpha})`) ?? [0, 0, 0, alpha];
}

/** The outline of an item in points, from the top left of its box. */
export function itemShape(item: EditItem): VectorShape | null {
  const { width: w, height: h, thickness } = item;
  const color = rgba(item.color);
  const stroke = (segments: PathSegment[], width = thickness, cap: 0 | 1 | 2 = 0): VectorPath => ({ segments, stroke: { color, width, cap } });
  const shape = (...paths: VectorPath[]): VectorShape => ({ width: w, height: h, paths });
  const ellipse = (x: number, y: number, rx: number, ry: number): PathSegment[] => {
    const k = 0.5523;
    return [
      ["M", x + rx, y], ["C", x + rx, y + ry * k, x + rx * k, y + ry, x, y + ry], ["C", x - rx * k, y + ry, x - rx, y + ry * k, x - rx, y],
      ["C", x - rx, y - ry * k, x - rx * k, y - ry, x, y - ry], ["C", x + rx * k, y - ry, x + rx, y - ry * k, x + rx, y], ["Z"],
    ];
  };
  switch (item.kind) {
    case "strike": return shape(stroke([["M", 0, h / 2], ["L", w, h / 2]]));
    case "underline": return shape(stroke([["M", 0, h - thickness / 2], ["L", w, h - thickness / 2]]));
    case "rect": return shape(stroke([["M", 0, 0], ["L", w, 0], ["L", w, h], ["L", 0, h], ["Z"]]));
    case "ellipse": return shape(stroke(ellipse(w / 2, h / 2, w / 2, h / 2)));
    case "line": case "arrow": {
      const [from, to] = (item.points ?? [[0, 0.5], [1, 0.5]]).map(([x, y]) => [x * w, y * h]);
      if (item.kind === "line") return shape(stroke([["M", from[0], from[1]], ["L", to[0], to[1]]], thickness, 1));
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
      const [ux, uy] = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
      const head = Math.min(length, 5 + thickness * 3);
      const base = [to[0] - ux * head, to[1] - uy * head];
      const half = head * 0.42;
      return shape(stroke([["M", from[0], from[1]], ["L", base[0] + ux * head * 0.2, base[1] + uy * head * 0.2]]), {
        segments: [["M", to[0], to[1]], ["L", base[0] - uy * half, base[1] + ux * half], ["L", base[0] + uy * half, base[1] - ux * half], ["Z"]], fill: { color },
      });
    }
    case "check": return shape(stroke([["M", w * 0.12, h * 0.55], ["L", w * 0.4, h * 0.84], ["L", w * 0.9, h * 0.16]], Math.min(w, h) * 0.13, 1));
    case "cross": return shape(stroke([["M", w * 0.16, h * 0.16], ["L", w * 0.84, h * 0.84], ["M", w * 0.84, h * 0.16], ["L", w * 0.16, h * 0.84]], Math.min(w, h) * 0.13, 1));
    case "dot": return shape({ segments: ellipse(w / 2, h / 2, w * 0.34, h * 0.34), fill: { color } });
    case "freehand": {
      const points = (item.points ?? []).map(([x, y]) => [x * w, y * h]);
      if (!points.length) return null;
      if (points.length === 1) return shape({ segments: ellipse(points[0][0], points[0][1], thickness / 2, thickness / 2), fill: { color } });
      // Curves through the middles of the drawn points: no corners.
      const segments: PathSegment[] = [["M", points[0][0], points[0][1]]];
      let [px, py] = points[0];
      for (let i = 1; i < points.length; i++) {
        const [cx, cy] = points[i];
        const next = points[i + 1];
        const [ex, ey] = next ? [(cx + next[0]) / 2, (cy + next[1]) / 2] : [cx, cy];
        segments.push(["C", px + ((cx - px) * 2) / 3, py + ((cy - py) * 2) / 3, ex + ((cx - ex) * 2) / 3, ey + ((cy - ey) * 2) / 3, ex, ey]);
        [px, py] = [ex, ey];
      }
      return shape(stroke(segments, thickness, 1));
    }
    default: return null;
  }
}

/** The same outline for an SVG `path`. */
export const svgPath = (segments: PathSegment[]) => segments.map((s) => (s[0] === "Z" ? "Z" : `${s[0]}${s.slice(1).map((v) => Math.round(Number(v) * 100) / 100).join(" ")}`)).join("");
export const cssColor = (c: [number, number, number, number]) => `rgba(${c.slice(0, 3).map((v) => Math.round(v * 255)).join(",")},${c[3]})`;
