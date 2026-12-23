/** Changes to styled text. Positions count UTF-16 units, like the browser's selection does. */
import { tidyRuns, type EditRun, type EditStyle } from "./lines";

/** Text that became empty keeps the look it had. */
const orEmpty = (runs: EditRun[], style: EditStyle): EditRun[] => (runs.length ? runs : [{ text: "", style }]);

export function sliceRuns(runs: EditRun[], from: number, to = Infinity): EditRun[] {
  const out: EditRun[] = [];
  let at = 0;
  for (const run of runs) {
    const text = run.text.slice(Math.max(0, from - at), Math.max(0, to - at));
    if (text) out.push({ ...run, text });
    at += run.text.length;
  }
  return out;
}

/** The look of the letter before `at`, which is what typing continues with. */
export function styleAt(runs: EditRun[], at: number): EditStyle {
  let end = 0;
  for (const run of runs) {
    end += run.text.length;
    if (at <= end && (run.text || runs.length === 1)) return run.style;
  }
  return runs[runs.length - 1].style;
}

export function replaceText(runs: EditRun[], from: number, to: number, text: string): EditRun[] {
  // A replaced word keeps its own look, new letters take that of the letter before.
  const style = styleAt(runs, to > from ? from + 1 : from);
  return orEmpty(tidyRuns([...sliceRuns(runs, 0, from), { text, style }, ...sliceRuns(runs, to)]), style);
}

export function restyle(runs: EditRun[], from: number, to: number, change: (style: EditStyle) => EditStyle): EditRun[] {
  const restyled = (part: EditRun[]) => part.map((r) => ({ ...r, style: change(r.style) }));
  if (!runs.some((r) => r.text)) return restyled(runs);
  return tidyRuns([...sliceRuns(runs, 0, from), ...restyled(sliceRuns(runs, from, to)), ...sliceRuns(runs, to)]);
}

/** What was typed: `before` turned into `after`, with the caret at `caret` now. */
export function findChange(before: string, after: string, caret: number): { from: number; to: number; text: string } {
  let end = after.length - caret;
  if (caret < 0 || !before.endsWith(after.slice(caret))) {
    end = 0;
    while (end < Math.min(before.length, after.length) && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  }
  const most = Math.min(before.length, after.length) - end;
  let from = 0;
  while (from < most && before[from] === after[from]) from++;
  return { from, to: before.length - end, text: after.slice(from, after.length - end) };
}

const FIRST_RTL = /^[^\p{L}]*[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/u;
/** Whether text starts with a right-to-left letter. */
export const startsRtl = (text: string) => FIRST_RTL.test(text);
