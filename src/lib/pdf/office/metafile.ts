/**
 * Draws WMF and EMF pictures. They are lists of Windows drawing commands that browsers can't show,
 * and older Office files are full of them (clip art, logos, pasted charts).
 */

import { canvasBlob } from "@/lib/background";

type Point = [number, number];
type Pen = { kind: "pen"; color: string | null; width: number; dash: number[] };
type Brush = { kind: "brush"; color: string | null };
type Font = { kind: "font"; height: number; weight: number; italic: boolean; underline: boolean; angle: number; name: string };
type GdiObject = Pen | Brush | Font | null;

interface State {
  window: [number, number, number, number];
  viewport: [number, number, number, number];
  world: DOMMatrix;
  pen: Pen;
  brush: Brush;
  font: Font;
  textColor: string;
  background: string;
  opaque: boolean;
  align: number;
  evenOdd: boolean;
  at: Point;
}

const MAX_SIDE = 1800;
const colorRef = (v: number) => `rgb(${v & 255},${(v >> 8) & 255},${(v >> 16) & 255})`;
const STOCK: Record<number, GdiObject> = {
  0: { kind: "brush", color: "#fff" }, 1: { kind: "brush", color: "#c0c0c0" }, 2: { kind: "brush", color: "#808080" }, 3: { kind: "brush", color: "#404040" }, 4: { kind: "brush", color: "#000" }, 5: { kind: "brush", color: null },
  6: { kind: "pen", color: "#fff", width: 0, dash: [] }, 7: { kind: "pen", color: "#000", width: 0, dash: [] }, 8: { kind: "pen", color: null, width: 0, dash: [] },
};
const DASH: Record<number, number[]> = { 1: [6, 3], 2: [1, 2], 3: [6, 2, 1, 2], 4: [6, 2, 1, 2, 1, 2] };

export async function metafileToPng(data: Uint8Array): Promise<Blob | null> {
  if (data.length < 40) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  try {
    if (view.getUint32(0, true) === 1 && view.getUint32(40, true) === 0x464d4520) return await playEmf(data, view);
    if (view.getUint32(0, true) === 0x9ac6cdd7 || (view.getUint16(0, true) <= 2 && view.getUint16(2, true) === 9)) return await playWmf(data, view);
  } catch {
    // Damaged picture: reported to the user as skipped.
  }
  return null;
}

class Player {
  readonly canvas = document.createElement("canvas");
  readonly ctx: CanvasRenderingContext2D;
  drawn = 0;
  objects: GdiObject[] = [];
  stack: State[] = [];
  inPath = false;
  path = new Path2D();
  s: State;
  /** Canvas pixels for device units. */
  private readonly base: DOMMatrix;

  constructor(x: number, y: number, w: number, h: number, private readonly white: boolean) {
    const scale = MAX_SIDE / Math.max(w, h);
    this.canvas.width = Math.max(1, Math.round(w * scale));
    this.canvas.height = Math.max(1, Math.round(h * scale));
    this.ctx = this.canvas.getContext("2d")!;
    if (white) {
      this.ctx.fillStyle = "#fff";
      this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    }
    this.base = new DOMMatrix([scale, 0, 0, scale, -x * scale, -y * scale]);
    this.s = {
      window: [0, 0, 1, 1], viewport: [0, 0, 1, 1], world: new DOMMatrix(), pen: { kind: "pen", color: "#000", width: 0, dash: [] }, brush: { kind: "brush", color: "#fff" },
      font: { kind: "font", height: 12, weight: 400, italic: false, underline: false, angle: 0, name: "Arial" }, textColor: "#000", background: "#fff", opaque: true, align: 0, evenOdd: true, at: [0, 0],
    };
    this.ctx.lineJoin = "round";
    this.ctx.lineCap = "round";
  }

  matrix(): DOMMatrix {
    const [wx, wy, ww, wh] = this.s.window;
    const [vx, vy, vw, vh] = this.s.viewport;
    const sx = vw / (ww || 1);
    const sy = vh / (wh || 1);
    return this.base.multiply(new DOMMatrix([sx, 0, 0, sy, vx - wx * sx, vy - wy * sy])).multiply(this.s.world);
  }
  point = (x: number, y: number): Point => {
    const p = this.matrix().transformPoint(new DOMPoint(x, y));
    return [p.x, p.y];
  };

  save = () => {
    this.stack.push({ ...this.s, world: DOMMatrix.fromMatrix(this.s.world) });
    this.ctx.save();
  };
  restore = (n: number) => {
    let times = n < 0 ? -n : Math.max(1, this.stack.length - n + 1);
    while (times-- > 0 && this.stack.length > 0) {
      this.s = this.stack.pop()!;
      this.ctx.restore();
    }
  };

  paint(path: Path2D, fill: boolean, stroke: boolean) {
    const { ctx, s } = this;
    if (fill && s.brush.color) {
      ctx.fillStyle = s.brush.color;
      ctx.fill(path, s.evenOdd ? "evenodd" : "nonzero");
      this.drawn++;
    }
    if (stroke && s.pen.color) {
      const m = this.matrix();
      ctx.strokeStyle = s.pen.color;
      ctx.lineWidth = Math.max(1.2, s.pen.width * Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)));
      ctx.setLineDash(s.pen.dash.map((d) => d * ctx.lineWidth));
      ctx.stroke(path);
      this.drawn++;
    }
  }

  /** Draws now, or adds to the path being recorded. */
  shape(build: (p: Path2D) => void, fill: boolean, stroke = true) {
    if (this.inPath) {
      build(this.path);
      return;
    }
    const path = new Path2D();
    build(path);
    this.paint(path, fill, stroke);
  }
  poly(points: Point[], close: boolean, p: Path2D) {
    points.forEach(([x, y], i) => (i === 0 ? p.moveTo(...this.point(x, y)) : p.lineTo(...this.point(x, y))));
    if (close) p.closePath();
  }
  bezier(points: Point[], p: Path2D, from?: Point) {
    let i = 0;
    if (!from) p.moveTo(...this.point(...points[i++]));
    for (; i + 2 < points.length; i += 3) p.bezierCurveTo(...this.point(...points[i]), ...this.point(...points[i + 1]), ...this.point(...points[i + 2]));
  }
  ellipse(l: number, t: number, r: number, b: number, p: Path2D, start = 0, sweep = Math.PI * 2, close: "pie" | "chord" | "none" | "full" = "full") {
    const inner = new Path2D();
    const [cx, cy] = [(l + r) / 2, (t + b) / 2];
    if (close === "pie") inner.moveTo(cx, cy);
    inner.ellipse(cx, cy, Math.abs(r - l) / 2, Math.abs(b - t) / 2, 0, start, start + sweep);
    if (close !== "none") inner.closePath();
    p.addPath(inner, this.matrix());
  }
  /** Arc between two radial lines; GDI goes counter-clockwise. */
  arc(l: number, t: number, r: number, b: number, a: Point, z: Point, p: Path2D, close: "pie" | "chord" | "none") {
    const angle = ([x, y]: Point) => Math.atan2((y - (t + b) / 2) / Math.abs(b - t), (x - (l + r) / 2) / Math.abs(r - l));
    const [from, to] = [angle(a), angle(z)];
    let sweep = to - from;
    if (sweep >= 0) sweep -= Math.PI * 2;
    this.ellipse(l, t, r, b, p, from, sweep, close);
  }
  box(l: number, t: number, r: number, b: number, p: Path2D, rx = 0, ry = 0) {
    const inner = new Path2D();
    if (rx) inner.roundRect(Math.min(l, r), Math.min(t, b), Math.abs(r - l), Math.abs(b - t), new DOMPoint(Math.abs(rx) / 2, Math.abs(ry) / 2));
    else inner.rect(l, t, r - l, b - t);
    p.addPath(inner, this.matrix());
  }

  text(text: string, x: number, y: number, dx?: number[]) {
    const { ctx, s } = this;
    if (!text) return;
    const { font } = s;
    const m = this.matrix();
    const height = Math.abs(font.height) || 12;
    const size = height * (font.height > 0 ? 0.87 : 1);
    if (s.align & 1) [x, y] = s.at;
    ctx.save();
    const [px, py] = this.point(x, y);
    ctx.setTransform(new DOMMatrix([Math.sign(m.a) * Math.hypot(m.a, m.b), 0, 0, Math.hypot(m.c, m.d), px, py]).rotate(-font.angle / 10));
    ctx.font = `${font.italic ? "italic " : ""}${font.weight >= 600 ? 700 : 400} ${size}px "${font.name.replace(/"/g, "")}", Arial, sans-serif`;
    ctx.fillStyle = s.textColor;
    ctx.textAlign = "left";
    const vertical = s.align & 24;
    ctx.textBaseline = "alphabetic";
    const shift = vertical === 24 ? 0 : vertical === 8 ? -size * 0.21 : size * 0.9;
    const total = dx ? dx.reduce((a, b) => a + b, 0) : ctx.measureText(text).width;
    let at = (s.align & 6) === 6 ? -total / 2 : (s.align & 6) === 2 ? -total : 0;
    if (dx && dx.length >= text.length) {
      for (let i = 0; i < text.length; i++) {
        ctx.fillText(text[i], at, shift);
        at += dx[i];
      }
    } else ctx.fillText(text, at, shift);
    if (font.underline) ctx.fillRect(at - (dx ? total : 0), shift + size * 0.1, total, size * 0.06);
    ctx.restore();
    this.drawn++;
  }

  async bitmap(data: Uint8Array, header: number, bits: number, src: [number, number, number, number] | null, dst: [number, number, number, number], operation: number) {
    const image = await dibToBitmap(data, header, bits);
    if (!image) return;
    const { ctx } = this;
    ctx.save();
    ctx.setTransform(this.matrix());
    // Masks: AND keeps what is under white, OR adds the picture on top.
    ctx.globalCompositeOperation = operation === 0x8800c6 ? "multiply" : operation === 0xee0086 ? "lighter" : operation === 0x660046 ? "difference" : "source-over";
    const [sx, sy, sw, sh] = src && src[2] && src[3] ? src : [0, 0, image.width, image.height];
    ctx.drawImage(image, sx, sy, Math.min(sw, image.width), Math.min(sh, image.height), ...dst);
    ctx.restore();
    image.close();
    this.drawn++;
  }

  select(object: GdiObject | undefined) {
    if (object?.kind === "pen") this.s.pen = object;
    else if (object?.kind === "brush") this.s.brush = object;
    else if (object?.kind === "font") this.s.font = object;
  }

  async finish(): Promise<Blob | null> {
    const blank = this.drawn === 0;
    const png = blank ? null : await canvasBlob(this.canvas, "image/png");
    this.canvas.width = this.canvas.height = 0;
    void this.white;
    return png;
  }
}

async function dibToBitmap(data: Uint8Array, header: number, bits: number): Promise<ImageBitmap | null> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (header + 40 > data.length || view.getUint32(header, true) < 40) return null;
  const size = view.getUint32(header, true) + paletteSize(view, header);
  const start = bits || header + size;
  const pixels = data.subarray(start);
  const bmp = new Uint8Array(14 + size + pixels.length);
  const out = new DataView(bmp.buffer);
  bmp.set([0x42, 0x4d]);
  out.setUint32(2, bmp.length, true);
  out.setUint32(10, 14 + size, true);
  bmp.set(data.subarray(header, header + size), 14);
  bmp.set(pixels, 14 + size);
  const compression = view.getUint32(header + 16, true);
  const type = compression === 4 ? "image/jpeg" : compression === 5 ? "image/png" : "image/bmp";
  return createImageBitmap(new Blob([(type === "image/bmp" ? bmp : pixels) as unknown as BlobPart], { type })).catch(() => null);
}

function paletteSize(view: DataView, header: number): number {
  const depth = view.getUint16(header + 14, true);
  const compression = view.getUint32(header + 16, true);
  const used = view.getUint32(header + 32, true);
  if (compression === 3 && view.getUint32(header, true) === 40) return 12;
  return depth <= 8 ? (used || 1 << depth) * 4 : used * 4;
}

const utf16 = (data: Uint8Array, start: number, length: number) => new TextDecoder("utf-16le").decode(data.subarray(start, start + length * 2)).split("\0")[0];
const masks = (operation: number) => operation === 0x8800c6 || operation === 0xee0086 || operation === 0x660046;

async function playEmf(data: Uint8Array, view: DataView): Promise<Blob | null> {
  const i32 = (at: number) => view.getInt32(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  const i16 = (at: number) => view.getInt16(at, true);
  const f32 = (at: number) => view.getFloat32(at, true);
  let [l, t, r, b] = [i32(8), i32(12), i32(16), i32(20)];
  // The frame (in 0.01 mm) is the picture's real edge; bounds only cover the ink.
  const [fl, ft, fr, fb] = [i32(24), i32(28), i32(32), i32(36)];
  const [devW, devH, mmW, mmH] = [i32(72), i32(76), i32(80), i32(84)];
  if (fr > fl && fb > ft && mmW > 0 && mmH > 0) [l, t, r, b] = [(fl / 100 / mmW) * devW, (ft / 100 / mmH) * devH, (fr / 100 / mmW) * devW, (fb / 100 / mmH) * devH];
  if (r <= l || b <= t) return null;
  const records: [number, number, number][] = [];
  for (let at = 0; at + 8 <= data.length; ) {
    const size = u32(at + 4);
    if (size < 8 || at + size > data.length) break;
    records.push([u32(at), at, size]);
    at += size;
  }
  const white = records.some(([type, at]) => (type === 76 || type === 77) && masks(u32(at + 40))) || records.some(([type, at]) => type === 81 && masks(u32(at + 68)));
  const p = new Player(l, t, r - l, b - t, white);
  const mapped = records.some(([type]) => type === 9);
  // Pictures of embedded objects leave the size to the program that shows them: fill the frame.
  if (mapped && !records.some(([type]) => type === 11)) p.s.viewport = [l, t, r - l, b - t];
  if (!mapped) p.s.window = p.s.viewport = [0, 0, 1, 1];
  const points = (at: number, n: number, short: boolean): Point[] => Array.from({ length: n }, (_, i) => (short ? [i16(at + i * 4), i16(at + i * 4 + 2)] : [i32(at + i * 8), i32(at + i * 8 + 4)]));
  const rect = (at: number): [number, number, number, number] => [i32(at), i32(at + 4), i32(at + 8), i32(at + 12)];

  for (const [type, at] of records) {
    const { s } = p;
    const short = type >= 85 && type <= 92;
    switch (type) {
      case 9: s.window = [s.window[0], s.window[1], i32(at + 8), i32(at + 12)]; break;
      case 10: s.window = [i32(at + 8), i32(at + 12), s.window[2], s.window[3]]; break;
      case 11: s.viewport = [s.viewport[0], s.viewport[1], i32(at + 8), i32(at + 12)]; break;
      case 12: s.viewport = [i32(at + 8), i32(at + 12), s.viewport[2], s.viewport[3]]; break;
      case 17: if (u32(at + 8) === 1) { s.window = [s.window[0], s.window[1], 1, 1]; s.viewport = [s.viewport[0], s.viewport[1], 1, 1]; } break;
      case 18: s.opaque = u32(at + 8) === 2; break;
      case 19: s.evenOdd = u32(at + 8) !== 2; break;
      case 22: s.align = u32(at + 8); break;
      case 24: s.textColor = colorRef(u32(at + 8)); break;
      case 25: s.background = colorRef(u32(at + 8)); break;
      case 27: {
        s.at = [i32(at + 8), i32(at + 12)];
        if (p.inPath) p.path.moveTo(...p.point(...s.at));
        break;
      }
      case 30: { const [x1, y1, x2, y2] = rect(at + 8); const clip = new Path2D(); p.box(x1, y1, x2, y2, clip); p.ctx.clip(clip); break; }
      case 33: p.save(); break;
      case 34: p.restore(i32(at + 8)); break;
      case 35: s.world = new DOMMatrix([f32(at + 8), f32(at + 12), f32(at + 16), f32(at + 20), f32(at + 24), f32(at + 28)]); break;
      case 36: {
        const m = new DOMMatrix([f32(at + 8), f32(at + 12), f32(at + 16), f32(at + 20), f32(at + 24), f32(at + 28)]);
        const mode = u32(at + 32);
        s.world = mode === 1 ? new DOMMatrix() : mode === 2 ? s.world.multiply(m) : mode === 3 ? m.multiply(s.world) : m;
        break;
      }
      case 37: { const id = u32(at + 8); p.select(id & 0x80000000 ? STOCK[id & 0xff] : p.objects[id]); break; }
      case 38: p.objects[u32(at + 8)] = { kind: "pen", color: (u32(at + 12) & 15) === 5 ? null : colorRef(u32(at + 24)), width: i32(at + 16), dash: DASH[u32(at + 12) & 15] ?? [] }; break;
      case 95: p.objects[u32(at + 8)] = { kind: "pen", color: (u32(at + 28) & 15) === 5 ? null : colorRef(u32(at + 40)), width: u32(at + 32), dash: DASH[u32(at + 28) & 15] ?? [] }; break;
      case 39: p.objects[u32(at + 8)] = { kind: "brush", color: u32(at + 12) === 1 ? null : colorRef(u32(at + 16)) }; break;
      case 82: p.objects[u32(at + 8)] = { kind: "font", height: i32(at + 12), angle: i32(at + 20), weight: i32(at + 28), italic: data[at + 32] !== 0, underline: data[at + 33] !== 0, name: utf16(data, at + 40, 32) }; break;
      case 40: p.objects[u32(at + 8)] = null; break;
      case 2: case 85: { const pts = points(at + 28, u32(at + 24), short); p.shape((path) => p.bezier(pts, path), false); break; }
      case 3: case 86: { const pts = points(at + 28, u32(at + 24), short); p.shape((path) => p.poly(pts, true, path), true); break; }
      case 4: case 87: { const pts = points(at + 28, u32(at + 24), short); p.shape((path) => p.poly(pts, false, path), false); break; }
      case 5: case 88: case 6: case 89: {
        const pts = points(at + 28, u32(at + 24), short);
        const from = s.at;
        p.shape((path) => {
          if (!p.inPath) path.moveTo(...p.point(...from));
          if (type === 5 || type === 88) p.bezier(pts, path, from);
          else pts.forEach((pt) => path.lineTo(...p.point(...pt)));
        }, false);
        if (pts.length) s.at = pts[pts.length - 1];
        break;
      }
      case 7: case 8: case 90: case 91: {
        const n = u32(at + 24);
        let from = at + 32 + n * 4;
        const parts = Array.from({ length: n }, (_, i) => {
          const count = u32(at + 32 + i * 4);
          const pts = points(from, count, short);
          from += count * (short ? 4 : 8);
          return pts;
        });
        const close = type === 8 || type === 91;
        p.shape((path) => parts.forEach((pts) => p.poly(pts, close, path)), close);
        break;
      }
      case 54: {
        const to: Point = [i32(at + 8), i32(at + 12)];
        const from = s.at;
        p.shape((path) => { if (!p.inPath) path.moveTo(...p.point(...from)); path.lineTo(...p.point(...to)); }, false);
        s.at = to;
        break;
      }
      case 42: p.shape((path) => p.ellipse(...rect(at + 8), path), true); break;
      case 43: p.shape((path) => p.box(...rect(at + 8), path), true); break;
      case 44: p.shape((path) => p.box(...rect(at + 8), path, i32(at + 24), i32(at + 28)), true); break;
      case 45: case 46: case 47: p.shape((path) => p.arc(...rect(at + 8), [i32(at + 24), i32(at + 28)], [i32(at + 32), i32(at + 36)], path, type === 45 ? "none" : type === 46 ? "chord" : "pie"), type !== 45); break;
      case 59: p.inPath = true; p.path = new Path2D(); break;
      case 60: p.inPath = false; break;
      case 61: p.path.closePath(); break;
      case 62: p.paint(p.path, true, false); break;
      case 63: p.paint(p.path, true, true); break;
      case 64: p.paint(p.path, false, true); break;
      case 67: p.ctx.clip(p.path, s.evenOdd ? "evenodd" : "nonzero"); break;
      case 83: case 84: {
        const count = u32(at + 44);
        const text = type === 84 ? new TextDecoder("utf-16le").decode(data.subarray(at + u32(at + 48), at + u32(at + 48) + count * 2)) : new TextDecoder("windows-1252").decode(data.subarray(at + u32(at + 48), at + u32(at + 48) + count));
        const offDx = u32(at + 72);
        // Glyph numbers instead of characters can't be turned back into text.
        if (u32(at + 52) & 0x10) break;
        p.text(text, i32(at + 36), i32(at + 40), offDx ? Array.from({ length: count }, (_, i) => u32(at + offDx + i * 4)) : undefined);
        break;
      }
      case 76: case 77: {
        const dst: [number, number, number, number] = [i32(at + 24), i32(at + 28), i32(at + 32), i32(at + 36)];
        const operation = u32(at + 40);
        if (u32(at + 88) > 0) await p.bitmap(data, at + u32(at + 84), at + u32(at + 92), [i32(at + 44), i32(at + 48), type === 77 ? i32(at + 100) : dst[2], type === 77 ? i32(at + 104) : dst[3]], dst, operation);
        else if (operation === 0xf00021 && s.brush.color) p.shape((path) => p.box(dst[0], dst[1], dst[0] + dst[2], dst[1] + dst[3], path), true, false);
        break;
      }
      case 81: if (u32(at + 52) > 0) await p.bitmap(data, at + u32(at + 48), at + u32(at + 56), [i32(at + 32), i32(at + 36), i32(at + 40), i32(at + 44)], [i32(at + 24), i32(at + 28), i32(at + 72), i32(at + 76)], u32(at + 68)); break;
      case 114: if (u32(at + 88) > 0) await p.bitmap(data, at + u32(at + 84), at + u32(at + 92), [i32(at + 44), i32(at + 48), i32(at + 100), i32(at + 104)], [i32(at + 24), i32(at + 28), i32(at + 32), i32(at + 36)], 0); break;
    }
  }
  return p.finish();
}

async function playWmf(data: Uint8Array, view: DataView): Promise<Blob | null> {
  const i16 = (at: number) => view.getInt16(at, true);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  const placeable = u32(0) === 0x9ac6cdd7;
  let box = placeable ? [i16(6), i16(8), i16(10), i16(12)] : null;
  const records: [number, number, number][] = [];
  for (let at = (placeable ? 22 : 0) + 18; at + 6 <= data.length; ) {
    const size = u32(at) * 2;
    if (size < 6 || at + size > data.length) break;
    records.push([u16(at + 4), at + 6, size - 6]);
    at += size;
  }
  const org = records.find(([f]) => f === 0x020b);
  const ext = records.find(([f]) => f === 0x020c);
  if (ext) {
    const [ox, oy] = org ? [i16(org[1] + 2), i16(org[1])] : [0, 0];
    const [ex, ey] = [i16(ext[1] + 2), i16(ext[1])];
    if (!box || box[2] === box[0]) box = [ox, oy, ox + ex, oy + ey];
  }
  if (!box || box[2] === box[0] || box[3] === box[1]) return null;
  const [w, h] = [Math.abs(box[2] - box[0]), Math.abs(box[3] - box[1])];
  const white = records.some(([f, at]) => (f === 0x0f43 || f === 0x0b41 || f === 0x0940) && masks(u32(at)));
  const p = new Player(0, 0, w, h, white);
  p.s.window = [box[0], box[1], box[2] - box[0], box[3] - box[1]];
  p.s.viewport = [0, 0, w, h];
  const add = (object: GdiObject) => {
    let slot = p.objects.findIndex((o) => o === undefined);
    if (slot < 0) slot = p.objects.length;
    p.objects[slot] = object;
  };
  const free = (i: number) => delete p.objects[i];
  const points = (at: number, n: number): Point[] => Array.from({ length: n }, (_, i) => [i16(at + i * 4), i16(at + i * 4 + 2)]);
  for (const [f, at, size] of records) {
    const { s } = p;
    switch (f) {
      case 0x020b: s.window = [i16(at + 2), i16(at), s.window[2], s.window[3]]; break;
      case 0x020c: s.window = [s.window[0], s.window[1], i16(at + 2), i16(at)]; break;
      case 0x001e: p.save(); break;
      case 0x0127: p.restore(i16(at)); break;
      case 0x0102: s.opaque = u16(at) === 2; break;
      case 0x0106: s.evenOdd = u16(at) !== 2; break;
      case 0x012e: s.align = u16(at); break;
      case 0x0209: s.textColor = colorRef(u32(at)); break;
      case 0x0201: s.background = colorRef(u32(at)); break;
      case 0x012d: p.select(p.objects[u16(at)]); break;
      case 0x01f0: free(u16(at)); break;
      case 0x02fa: add({ kind: "pen", color: (u16(at) & 15) === 5 ? null : colorRef(u32(at + 6)), width: i16(at + 2), dash: DASH[u16(at) & 15] ?? [] }); break;
      case 0x02fc: add({ kind: "brush", color: u16(at) === 1 ? null : colorRef(u32(at + 2)) }); break;
      case 0x02fb: add({ kind: "font", height: i16(at), angle: i16(at + 4), weight: i16(at + 8), italic: data[at + 10] !== 0, underline: data[at + 11] !== 0, name: new TextDecoder("windows-1252").decode(data.subarray(at + 18, at + Math.min(size, 50))).split("\0")[0] }); break;
      case 0x0142: add({ kind: "brush", color: "#c0c0c0" }); break;
      case 0x00f7: case 0x06ff: case 0x01f9: case 0x0149: add(null); break;
      case 0x0214: s.at = [i16(at + 2), i16(at)]; break;
      case 0x0213: {
        const to: Point = [i16(at + 2), i16(at)];
        const from = s.at;
        p.shape((path) => p.poly([from, to], false, path), false);
        s.at = to;
        break;
      }
      case 0x0324: { const pts = points(at + 2, u16(at)); p.shape((path) => p.poly(pts, true, path), true); break; }
      case 0x0325: { const pts = points(at + 2, u16(at)); p.shape((path) => p.poly(pts, false, path), false); break; }
      case 0x0538: {
        const n = u16(at);
        let from = at + 2 + n * 2;
        const parts = Array.from({ length: n }, (_, i) => {
          const count = u16(at + 2 + i * 2);
          const pts = points(from, count);
          from += count * 4;
          return pts;
        });
        p.shape((path) => parts.forEach((pts) => p.poly(pts, true, path)), true);
        break;
      }
      case 0x0418: p.shape((path) => p.ellipse(i16(at + 6), i16(at + 4), i16(at + 2), i16(at), path), true); break;
      case 0x041b: p.shape((path) => p.box(i16(at + 6), i16(at + 4), i16(at + 2), i16(at), path), true); break;
      case 0x061c: p.shape((path) => p.box(i16(at + 10), i16(at + 8), i16(at + 6), i16(at + 4), path, i16(at + 2), i16(at)), true); break;
      case 0x0817: case 0x081a: case 0x0830: p.shape((path) => p.arc(i16(at + 14), i16(at + 12), i16(at + 10), i16(at + 8), [i16(at + 6), i16(at + 4)], [i16(at + 2), i16(at)], path, f === 0x0817 ? "none" : f === 0x081a ? "pie" : "chord"), f !== 0x0817); break;
      case 0x0416: { const clip = new Path2D(); p.box(i16(at + 6), i16(at + 4), i16(at + 2), i16(at), clip); p.ctx.clip(clip); break; }
      case 0x0521: {
        const n = u16(at);
        const end = at + 2 + n + (n & 1);
        p.text(new TextDecoder("windows-1252").decode(data.subarray(at + 2, at + 2 + n)), i16(end + 2), i16(end));
        break;
      }
      case 0x0a32: {
        const n = u16(at + 4);
        const start = at + 8 + (u16(at + 6) & 6 ? 8 : 0);
        const dx = start + n + (n & 1);
        p.text(new TextDecoder("windows-1252").decode(data.subarray(start, start + n)), i16(at + 2), i16(at), dx + n * 2 <= at + size ? Array.from({ length: n }, (_, i) => i16(dx + i * 2)) : undefined);
        break;
      }
      case 0x0f43: await p.bitmap(data, at + 22, 0, [i16(at + 12), i16(at + 10), i16(at + 8), i16(at + 6)], [i16(at + 20), i16(at + 18), i16(at + 16), i16(at + 14)], u32(at)); break;
      case 0x0b41: if (size > 60) await p.bitmap(data, at + 20, 0, [i16(at + 10), i16(at + 8), i16(at + 6), i16(at + 4)], [i16(at + 18), i16(at + 16), i16(at + 14), i16(at + 12)], u32(at)); break;
      case 0x0940: if (size > 56) await p.bitmap(data, at + 16, 0, null, [i16(at + 14), i16(at + 12), i16(at + 10), i16(at + 8)], u32(at)); break;
      case 0x061d: if (u32(at) === 0xf00021) p.shape((path) => p.box(i16(at + 10), i16(at + 8), i16(at + 10) + i16(at + 6), i16(at + 8) + i16(at + 4), path), true, false); break;
    }
  }
  return p.finish();
}
