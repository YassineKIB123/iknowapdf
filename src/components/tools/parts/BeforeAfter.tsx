"use client";

import React, { useEffect, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { loadPdfJs, PDFJS_DOC_OPTIONS } from "@/lib/pdf/pdf-utils";
import { Pager, PageView } from "./PageView";
import { useWords } from "./useWords";

interface BeforeAfterProps {
  before: File;
  after: Uint8Array;
  /** Shown in the corners, such as the sizes. */
  labels: [string, string];
}

/** The same page of two files on top of each other, with a line to drag between them. */
export function BeforeAfter({ before, after, labels }: BeforeAfterProps) {
  const say = useWords();
  const [open, setOpen] = useState<{ before: PDFDocumentProxy; after: PDFDocumentProxy } | null>(null);
  const [page, setPage] = useState(1);
  const [line, setLine] = useState(50);

  useEffect(() => {
    let live = true;
    let close = () => {};
    const load = async () => {
      const [pdfjs, original] = await Promise.all([loadPdfJs(), before.arrayBuffer()]);
      const tasks = [new Uint8Array(original), after.slice()].map((data) => pdfjs.getDocument({ data, ...PDFJS_DOC_OPTIONS }));
      close = () => tasks.forEach((task) => void task.destroy());
      const [a, b] = await Promise.all(tasks.map((task) => task.promise));
      if (live) setOpen({ before: a, after: b });
      else close();
    };
    load().catch(() => {}); // Only an extra: the file itself is ready.
    return () => {
      live = false;
      close();
    };
  }, [before, after]);

  if (!open) return null;
  const corner = "pointer-events-none absolute top-2 rounded bg-slate-900/85 px-2 py-1 text-[11px] font-semibold text-white";
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-100 p-3 dark:border-slate-800 dark:bg-slate-950" data-testid="before-after">
      <PageView pdf={open.before} page={page} tallest={0.8}>
        <div className="absolute inset-0" style={{ clipPath: `inset(0 0 0 ${line}%)` }}>
          <PageView pdf={open.after} page={page} tallest={0.8} />
        </div>
        <div className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-rose-600" style={{ left: `${line}%` }}>
          <span className="absolute top-1/2 left-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-rose-600 text-sm font-bold text-white shadow-md">↔</span>
        </div>
        <span className={`${corner} left-2`}>{labels[0]}</span>
        <span className={`${corner} right-2`}>{labels[1]}</span>
        <input
          type="range"
          min={0}
          max={100}
          value={line}
          onChange={(e) => setLine(Number(e.target.value))}
          aria-label={say("Compare before and after", "Comparer avant et après", "Comparar antes y después", "Сравнить до и после", "قارن قبل وبعد")}
          className="absolute inset-0 h-full w-full cursor-ew-resize touch-pan-y opacity-0"
        />
      </PageView>
      <Pager page={page} count={Math.min(open.before.numPages, open.after.numPages)} onChange={setPage} />
    </div>
  );
}
