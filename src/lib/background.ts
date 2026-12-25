/**
 * Keeps long jobs going while the visitor looks at another tab. Browsers hold back timers there, and Chrome
 * and Edge need seconds for every `canvas.toBlob`, so the tools use these two instead. The third thing they
 * stop is animation frames: `public/pdfjs/pdf.min.js` is patched to draw pages without them.
 */

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

/** The same picture as `toBlob` gives, without waiting for a quiet moment. The page stands still meanwhile, which nobody sees. */
function blobNow(canvas: AnyCanvas, type: string, quality?: number): Blob | null {
  let own: HTMLCanvasElement;
  if ("toDataURL" in canvas) own = canvas;
  else {
    own = document.createElement("canvas");
    own.width = canvas.width;
    own.height = canvas.height;
    own.getContext("2d")?.drawImage(canvas, 0, 0);
  }
  try {
    const [head, data] = own.toDataURL(type, quality).split(",");
    if (!data) return null;
    const text = atob(data);
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = text.charCodeAt(i);
    return new Blob([bytes], { type: head.slice(5, head.indexOf(";")) });
  } catch {
    return null; // Too long for a text.
  } finally {
    if (own !== canvas) own.width = own.height = 0;
  }
}

/** Saves a canvas as a picture. Null when it is too large for the browser. */
export function canvasBlob(canvas: AnyCanvas, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (blob: Blob | null) => {
      done = true;
      document.removeEventListener("visibilitychange", hurry);
      resolve(blob);
    };
    const hurry = () => {
      if (done || !document.hidden) return;
      const blob = blobNow(canvas, type, quality);
      if (blob) finish(blob);
    };
    document.addEventListener("visibilitychange", hurry);
    hurry();
    if (done) return;
    const ready = (blob: Blob | null) => {
      if (!done) finish(blob);
    };
    if ("toBlob" in canvas) canvas.toBlob(ready, type, quality);
    else canvas.convertToBlob({ type, quality }).then(ready, () => ready(null));
  });
}

/** Runs `work` for 1 to `count`, at most `lanes()` at the same time. The first error stops it. */
export async function inLanes(count: number, lanes: () => number, work: (number: number) => Promise<void>): Promise<void> {
  const running = new Set<Promise<void>>();
  for (let number = 1; number <= count; number++) {
    const job: Promise<void> = work(number).finally(() => running.delete(job));
    job.catch(() => {}); // Waited for below; the others must not complain after an error.
    running.add(job);
    while (running.size >= Math.max(1, lanes())) await Promise.race(running);
  }
  await Promise.all(running);
}

/** Lets the browser draw and react before the work goes on. */
export function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(0);
  });
}
