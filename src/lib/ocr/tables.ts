/**
 * Makes tables and forms easier to read. The engine takes ruled lines for letters and loses the words beside
 * them, and it misses light text on a dark bar, the usual head of a table. So the lines are taken out and
 * such bars become dark on white. Only the copy that is read changes, never the page itself.
 */

/** A line is clearly darker than the paper on both of its sides. Fainter ones don't disturb the engine. The sides are alike, unless a letter stands there. */
const isDarker = (value: number, left: number, right: number) => value < Math.min(left, right) * 0.82 && Math.min(left, right) - value > 10 && Math.min(left, right) > Math.max(left, right) * 0.6;

/** One line on its way down the page: where it was seen, row by row. */
interface Trail {
  /** Row, first and last column, three numbers for every row it was seen in. */
  marks: number[];
  middle: number;
  lastRow: number;
}

/** Thin dark lines that run down the page for at least `shortest` rows. They may lean and have small gaps. For every line its rows, with first and last column. */
function standingLines(gray: Uint8Array, width: number, height: number, thickest: number, shortest: number): number[][] {
  const reach = thickest + 1;
  const gap = Math.max(4, Math.round(shortest / 5));
  // Letters may come close to a thin line, so the paper beside it is looked for in two places.
  const near = (thickest >> 1) + 2;
  const isLine = (at: number) => isDarker(gray[at], Math.max(gray[at - near], gray[at - reach]), Math.max(gray[at + near], gray[at + reach]));
  const lines: number[][] = [];
  let open: Trail[] = [];
  const at: (Trail | undefined)[] = new Array(width);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = reach; x < width - reach; x++) {
      if (gray[row + x] > 210 || !isLine(row + x)) continue;
      const from = x;
      while (x < width - reach && isLine(row + x)) x++;
      if (x - from > thickest) continue;
      const middle = (from + x - 1) / 2;
      const place = Math.round(middle);
      let trail: Trail | undefined;
      for (const i of [place, place - 1, place + 1]) {
        const there = at[i];
        // The longest one: a speck of noise beside a line doesn't take its place.
        if (there && y - there.lastRow <= gap && there.lastRow < y && Math.abs(there.middle - middle) <= 1.5 && !(trail && trail.marks.length >= there.marks.length)) trail = there;
      }
      if (trail) {
        const before = Math.round(trail.middle);
        if (at[before] === trail) at[before] = undefined;
        // The middle follows slowly, so that one rough spot doesn't throw it off.
        trail.middle = trail.middle * 0.6 + middle * 0.4;
        trail.lastRow = y;
        trail.marks.push(y, from, x - 1);
      } else open.push((trail = { marks: [y, from, x - 1], middle, lastRow: y }));
      const now = Math.round(trail.middle);
      const other = at[now];
      if (!other || y - other.lastRow > gap || other.marks.length < trail.marks.length) at[now] = trail;
    }
    if (y % 64 === 63 || y === height - 1) {
      const going: Trail[] = [];
      for (const trail of open) {
        if (y - trail.lastRow <= gap && y < height - 1) going.push(trail);
        else if (trail.marks.length / 3 >= shortest * 0.6) {
          const line = solidParts(trail.marks, thickest, Math.round(Math.max(width, height) / 70), shortest * 0.6);
          if (line.length / 3 >= shortest * 0.75 && isThin(line, 12) && isStraight(line)) lines.push(line);
        }
      }
      open = going;
    }
  }
  return lines;
}

/** Only the parts without real gaps, when one of them is `long`. In line with a ruled line there may be letters, and they stay. */
function solidParts(marks: number[], gap: number, shortest: number, long: number): number[] {
  const kept: number[] = [];
  let longest = 0;
  let whole = 0; // Rows in unbroken stretches. The feet of printed letters stand in line too, but every stem parts them.
  for (let from = 0, start = 0, i = 0; i < marks.length; i += 3) {
    const next = i + 3 < marks.length ? marks[i + 3] - marks[i] : Infinity;
    if (next <= 2) continue;
    const stretch = marks[i] - marks[start] + 1;
    if (stretch >= shortest * 0.7) whole += stretch;
    start = i + 3;
    if (next <= gap) continue;
    const rows = marks[i] - marks[from] + 1;
    const solid = whole >= rows * 0.7;
    whole = 0;
    if (rows >= shortest && solid) {
      for (let k = from; k < i + 3; k++) kept.push(marks[k]);
      longest = Math.max(longest, rows);
    }
    from = i + 3;
  }
  return longest >= long ? kept : [];
}

/** The strokes of large letters are long too, but not for their width. */
function isThin(marks: number[], times: number): boolean {
  let sum = 0;
  for (let i = 0; i < marks.length; i += 3) sum += marks[i + 2] - marks[i + 1] + 1;
  return sum / (marks.length / 3) <= marks.length / 3 / times;
}

/** Whether a line that runs down the page meets one that runs across it. The stem of a letter stands alone. */
function meets(down: number[], across: number[], reach: number): boolean {
  const last = down.length - 3;
  // `across` was found on the turned page: its rows are columns here.
  for (const at of [0, last]) {
    const x = (down[at + 1] + down[at + 2]) / 2;
    let [from, to] = [0, across.length / 3 - 1];
    while (from < to) {
      const half = (from + to) >> 1;
      if (across[half * 3] < x) from = half + 1;
      else to = half;
    }
    if (Math.abs(across[from * 3] - x) <= reach && across[from * 3 + 1] <= down[last] + reach && across[from * 3 + 2] >= down[0] - reach) return true;
  }
  return false;
}

function isStraight(marks: number[]): boolean {
  const count = marks.length / 3;
  const average = (from: number, to: number) => {
    let [row, middle] = [0, 0];
    for (let i = from * 3; i < to * 3; i += 3) {
      row += marks[i];
      middle += (marks[i + 1] + marks[i + 2]) / 2;
    }
    return [row / (to - from), middle / (to - from)];
  };
  const part = Math.max(1, Math.floor(count / 5));
  const half = Math.floor((count - part) / 2);
  const [[y0, x0], [y, x], [y1, x1]] = [average(0, part), average(half, half + part), average(count - part, count)];
  // The middle of a bent stroke lies beside the line between its ends.
  return Math.abs(x - x0 - ((x1 - x0) * (y - y0)) / Math.max(1, y1 - y0)) <= Math.max(1.5, (y1 - y0) * 0.012);
}

/** Paints over the lines with what is beside them, so letters that cross a line stay whole. */
function paintOver(gray: Uint8Array, width: number, height: number, lines: number[][], thickest: number) {
  const paint = (y: number, x0: number, x1: number, sure: boolean) => {
    if (y < 0 || y >= height) return;
    const row = y * width;
    // The edge of a line is soft: up to where it doesn't get lighter any more.
    let from = Math.max(0, x0 - 1);
    let to = Math.min(width - 1, x1 + 1);
    for (let i = 0; i < 2 && from > 0 && gray[row + from - 1] > gray[row + from]; i++) from--;
    for (let i = 0; i < 2 && to < width - 1 && gray[row + to + 1] > gray[row + to]; i++) to++;
    const [left, right] = [gray[row + from], gray[row + to]];
    if (!sure && !isDarker(gray[row + ((x0 + x1) >> 1)], left, right)) return;
    // Something dark on one side only ends at the line. On both sides it goes on across it.
    const apart = Math.abs(left - right) > 40;
    for (let x = from + 1; x < to; x++) gray[row + x] = apart ? Math.max(left, right) : left + ((right - left) * (x - from)) / (to - from);
  };
  for (const marks of lines) {
    for (let i = 0; i < marks.length; i += 3) {
      const [y, x0, x1] = [marks[i], marks[i + 1], marks[i + 2]];
      paint(y, x0, x1, true);
      // Where another line crossed there is a gap, or an end. That line is gone by now, only the crossing is left.
      const before = i ? y - marks[i - 3] : Infinity;
      const after = i + 3 < marks.length ? marks[i + 3] - y : Infinity;
      if (before > thickest) for (let k = 1; k <= thickest; k++) paint(y - k, x0, x1, false);
      for (let k = 1; k < Math.min(after, thickest + 1); k++) paint(y + k, x0, x1, false);
    }
  }
}

/** A dark area. `marks`: row, first and last column, three numbers for every stretch. */
interface Bar {
  marks: number[];
  /** Its ends in the last row, and in the row that is being looked at. */
  ends: [number, number];
  now: [number, number] | null;
  rows: number;
  /** Rows without any letters in them. */
  solid: number;
}

/** Dark bars and boxes, which may hold light text. Every row keeps its own ends, so they may lean. */
function darkBars(gray: Uint8Array, width: number, height: number, widest: number): Bar[] {
  const long = Math.max(width, height);
  const gap = Math.max(6, Math.round(long / 150));
  const [shortest, lowest] = [Math.round(long / 40), Math.max(8, Math.round(long / 130))];
  const bars: Bar[] = [];
  let open: Bar[] = [];
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (gray[row + x] >= 170) continue;
      const from = x;
      let last = x;
      let dark = 0;
      for (; x < width && x - last <= gap; x++) {
        if (gray[row + x] < 170) {
          last = x;
          dark++;
        }
      }
      const length = last - from + 1;
      if (length < shortest || dark < length * 0.4) continue;
      // Between the strokes of large light letters a bar goes on. A sheet of paper on a dark desk parts it.
      let bar = open.find(({ ends: [x0, x1], now }) => Math.min(x1, last) - Math.max(x0, from) > Math.min(x1 - x0, length) * 0.5 && (!now || from - now[1] <= widest));
      if (!bar) open.push((bar = { marks: [], ends: [from, last], now: null, rows: 0, solid: 0 }));
      bar.marks.push(y, from, last);
      bar.now = bar.now ? [bar.now[0], last] : [from, last];
      if (dark > length * 0.95) bar.solid++;
    }
    const still: Bar[] = [];
    for (const bar of open) {
      if (bar.now) {
        bar.rows++;
        bar.ends = bar.now;
        bar.now = null;
        still.push(bar);
      } else bars.push(bar);
    }
    open = still;
  }
  // Above and below its text a bar is plain. Large bold letters aren't.
  return [...bars, ...open].filter((bar) => bar.rows >= lowest && bar.solid >= bar.rows * 0.15);
}

/** Light text on a dark page, like a slide or a screenshot in dark mode: the whole page is turned around. */
function lightenPage(gray: Uint8Array, width: number, height: number): boolean {
  const counts = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) counts[gray[i]]++;
  let left = gray.length / 2;
  const ground = counts.findIndex((n) => (left -= n) < 0);
  if (ground > 100) return false;
  // Light letters fill the smaller part of a square. On a white sheet on a dark desk the letters are the dark part.
  const size = Math.max(8, Math.round(Math.max(width, height) / 120));
  let [bright, lightLetters, darkLetters, all] = [0, 0, 0, 0];
  for (let y = 0; y + size <= height; y += size) {
    for (let x = 0; x + size <= width; x += size) {
      let light = 0;
      for (let j = 0; j < size; j += 2) for (let i = 0; i < size; i += 2) if (gray[(y + j) * width + x + i] > ground + 70) light++;
      const share = light / Math.ceil(size / 2) ** 2;
      if (share > 0.9) bright++;
      else if (share >= 0.5) darkLetters++;
      else if (share > 0.05) lightLetters++;
      all++;
    }
  }
  if (bright > all * 0.35 || lightLetters < Math.max(all * 0.01, darkLetters * 2)) return false;
  for (let i = 0; i < gray.length; i++) gray[i] = 255 - gray[i];
  return true;
}

/** Whether nearly all columns end on one line, which may lean. */
function hasStraightEdge(edge: Int32Array, x0: number, x1: number): boolean {
  const across = x1 - x0 + 1;
  const level = (from: number, to: number) => edge.slice(x0 + Math.floor(across * from), x0 + Math.ceil(across * to)).sort((a, b) => a - b);
  const [left, right] = [level(0.05, 0.25), level(0.75, 0.95)];
  const [a, b] = [left[left.length >> 1], right[right.length >> 1]];
  let near = 0;
  for (let x = x0; x <= x1; x++) if (Math.abs(edge[x] - (a + ((b - a) * ((x - x0) / across - 0.15)) / 0.7)) <= 4) near++;
  return near > across * 0.8;
}

/** Turns light text on a dark ground into dark text on white. False when that isn't what the bar holds. */
function lighten(gray: Uint8Array, width: number, { marks }: Bar, widest: number): boolean {
  // The bar goes from its first to its last row in every column. The strokes of wide letters part some of the rows between.
  const [top, bottom] = [new Int32Array(width).fill(-1), new Int32Array(width)];
  let [x0, x1] = [width, 0];
  for (let i = 0; i < marks.length; i += 3) {
    x0 = Math.min(x0, marks[i + 1]);
    x1 = Math.max(x1, marks[i + 2]);
    for (let x = marks[i + 1]; x <= marks[i + 2]; x++) {
      if (top[x] < 0) top[x] = marks[i];
      bottom[x] = marks[i];
    }
  }
  const counts = new Uint32Array(256);
  let total = 0;
  for (let y = marks[0]; y <= marks[marks.length - 3]; y++) {
    for (let x = x0; x <= x1; x++) {
      if (top[x] < 0 || y < top[x] || y > bottom[x]) continue;
      counts[gray[y * width + x]]++;
      total++;
    }
  }
  const share = (from: number, to: number) => counts.slice(Math.max(0, from), Math.max(0, to)).reduce((sum, n) => sum + n, 0) / total;
  const level = (part: number) => {
    let left = total * part;
    return counts.findIndex((n) => (left -= n) < 0);
  };
  const ground = level(0.4);
  const light = share(ground + 60, 256);
  // One even color with light letters on it. Photos have many shades, and grey table rows have dark letters.
  if (ground > 190 || light < 0.015 || light > 0.4 || share(0, ground - 40) > Math.min(light * 0.5, 0.01) || share(ground - 14, ground + 15) < 0.5) return false;

  // Letters are narrow. A wide light area is paper beside a dark desk.
  let wide = 0;
  for (let y = marks[0]; y <= marks[marks.length - 3]; y++) {
    let run = 0;
    for (let x = x0; x <= x1 + 1; x++) {
      if (x <= x1 && top[x] >= 0 && y >= top[x] && y <= bottom[x] && gray[y * width + x] >= ground + 60) run++;
      else {
        if (run > widest) wide += run;
        run = 0;
      }
    }
  }
  if (wide > light * total * 0.3) return false;

  // The first and last rows of a leaning bar are short, and were left out.
  for (let x = x0; x <= x1; x++) {
    if (top[x] < 0) continue;
    for (let k = 0; k < widest && top[x] > 0 && gray[(top[x] - 1) * width + x] < ground + 40; k++) top[x]--;
    for (let k = 0; k < widest && (bottom[x] + 2) * width < gray.length && gray[(bottom[x] + 1) * width + x] < ground + 40; k++) bottom[x]++;
  }
  // A bar has straight edges and is wide or long. Large letters are neither.
  const tall = marks[marks.length - 3] - marks[0] + 1;
  const across = x1 - x0 + 1;
  if (across < widest * 5 && tall < widest * 5 && across < tall * 2.5) return false;
  if (!hasStraightEdge(top, x0, x1) || !hasStraightEdge(bottom, x0, x1)) return false;
  // Right above and below a bar it is lighter. A shadow fades out.
  const isLighter = (at: number) => at < 0 || at >= gray.length || gray[at] > ground + 40;
  let [columns, above, below] = [0, 0, 0];
  for (let x = x0; x <= x1; x++) {
    if (top[x] < 0) continue;
    columns++;
    if (isLighter((top[x] - 4) * width + x)) above++;
    if (isLighter((bottom[x] + 4) * width + x)) below++;
  }
  if (Math.min(above, below) < columns * 0.7) return false;

  const reach = Math.max(60, level(0.995) - ground);
  const holds = (x: number, y: number) => x < 0 || x >= width || (top[x] >= 0 && y >= top[x] && y <= bottom[x]);
  for (let y = Math.max(0, marks[0] - widest); y <= marks[marks.length - 3] + widest; y++) {
    for (let x = x0, at = y * width + x0; x <= x1; x++, at++) {
      if (!holds(x, y)) continue;
      // Its soft edge isn't part of a letter.
      const edge = y < top[x] + 3 || y > bottom[x] - 3 || !holds(x - 3, y) || !holds(x + 3, y);
      gray[at] = edge ? 255 : 255 - Math.min(1, Math.max(0, gray[at] - ground) / reach) * 235;
    }
  }
  for (let x = x0; x <= x1; x++) {
    if (top[x] < 0) continue;
    for (let k = 1; k <= 3; k++) {
      if (top[x] >= k) gray[(top[x] - k) * width + x] = 255;
      if ((bottom[x] + k) * width + x < gray.length) gray[(bottom[x] + k) * width + x] = 255;
    }
  }
  return true;
}

/** The page in even light: as bright as the paper is around every spot. The page itself when it is evenly bright already. */
function inEvenLight(gray: Uint8Array, width: number, height: number): Uint8Array {
  const size = Math.max(16, Math.round(Math.max(width, height) / 24));
  const [across, down] = [Math.ceil(width / size), Math.ceil(height / size)];
  const bright = new Uint8Array(across * down);
  for (let cy = 0; cy < down; cy++) {
    for (let cx = 0; cx < across; cx++) {
      const counts = new Uint32Array(256);
      let left = 0;
      for (let y = cy * size; y < Math.min(height, (cy + 1) * size); y += 3) for (let x = cx * size; x < Math.min(width, (cx + 1) * size); x += 3, left++) counts[gray[y * width + x]]++;
      left *= 0.1;
      let value = 255;
      while (value > 0 && (left -= counts[value]) >= 0) value--;
      bright[cy * across + cx] = value;
    }
  }
  const least = bright.reduce((most, value) => Math.max(most, value), 0) * 0.5;
  // Inside a dark bar the paper is some way off.
  const paper = bright.map((_, i) => {
    let most = least;
    for (let cy = Math.max(0, Math.floor(i / across) - 3); cy <= Math.min(down - 1, Math.floor(i / across) + 3); cy++) {
      for (let cx = Math.max(0, (i % across) - 3); cx <= Math.min(across - 1, (i % across) + 3); cx++) most = Math.max(most, bright[cy * across + cx]);
    }
    return most;
  });
  if (paper.every((value) => value > 235)) return gray;
  const out = new Uint8Array(gray.length);
  /** The two cells around each row or column, and how far it is from the first to the second. */
  const places = (length: number, count: number) => {
    const [first, second, part] = [new Int32Array(length), new Int32Array(length), new Float32Array(length)];
    for (let i = 0; i < length; i++) {
      const middle = Math.min(count - 1, Math.max(0, (i + 0.5) / size - 0.5));
      first[i] = Math.floor(middle);
      second[i] = Math.min(count - 1, first[i] + 1);
      part[i] = middle - first[i];
    }
    return { first, second, part };
  };
  const [columns, rows] = [places(width, across), places(height, down)];
  const cells = new Float32Array(across);
  const factors = new Float32Array(width);
  for (let y = 0, at = 0; y < height; y++) {
    // The light hardly changes from one row to the next.
    if (y % 4 === 0) {
      for (let cx = 0; cx < across; cx++) cells[cx] = paper[rows.first[y] * across + cx] * (1 - rows.part[y]) + paper[rows.second[y] * across + cx] * rows.part[y];
      for (let x = 0; x < width; x++) factors[x] = 255 / (cells[columns.first[x]] * (1 - columns.part[x]) + cells[columns.second[x]] * columns.part[x]);
    }
    for (let x = 0; x < width; x++, at++) out[at] = Math.min(255, gray[at] * factors[x]);
  }
  return out;
}

function turned(gray: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(gray.length);
  // In small tiles: jumping through the whole page for every column is slow.
  for (let ty = 0; ty < height; ty += 64) {
    for (let tx = 0; tx < width; tx += 64) {
      for (let y = ty; y < Math.min(height, ty + 64); y++) for (let x = tx, at = y * width + tx; x < Math.min(width, tx + 64); x++, at++) out[x * height + y] = gray[at];
    }
  }
  return out;
}

/** A copy of the page without ruled lines and dark bars, or null when it has none. `joined`: the letters of the script are joined by long strokes, as in Arabic and Hindi. */
export function withPlainTables(canvas: HTMLCanvasElement, joined = false): HTMLCanvasElement | null {
  const { width, height } = canvas;
  const context = canvas.getContext("2d");
  const long = Math.max(width, height);
  if (!context || Math.min(width, height) < 100) return null;
  const image = context.getImageData(0, 0, width, height);
  const { data } = image;
  let gray: Uint8Array = new Uint8Array(width * height);
  for (let i = 0, at = 0; i < gray.length; i++, at += 4) gray[i] = (data[at] * 77 + data[at + 1] * 150 + data[at + 2] * 29) >> 8;

  const around = lightenPage(gray, width, height);
  const widest = Math.round(long / 60); // stroke of a large letter
  const even = inEvenLight(gray, width, height);
  const bars = darkBars(even, width, height, widest).filter((bar) => lighten(even, width, bar, widest)).length;
  if (bars) gray = even;
  const thickest = Math.max(3, Math.round(long / 300));
  const side = turned(gray, width, height);
  const lying = standingLines(side, height, width, thickest, Math.round(long / (joined ? 5 : 12))).filter((line) => isThin(line, 40));
  const standing = standingLines(gray, width, height, thickest, Math.round(long / 30)).filter((line) => line.length / 3 > long / 6 || lying.some((other) => meets(line, other, thickest)));
  if (!around && !bars && !standing.length && !lying.length) return null;
  if (lying.length) {
    paintOver(side, height, width, lying, thickest);
    gray = turned(side, height, width);
  }
  paintOver(gray, width, height, standing, thickest);

  for (let i = 0, at = 0; i < gray.length; i++, at += 4) data[at] = data[at + 1] = data[at + 2] = gray[i];
  const out = document.createElement("canvas");
  out.width = width;
  out.height = height;
  out.getContext("2d")!.putImageData(image, 0, 0);
  return out;
}
