"use client";

import React, { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";

export interface PageSize {
  width: number;
  height: number;
}

/** Widest view of a page: CSS pixels per point. */
const PER_POINT = 1.6;

interface PageViewProps {
  pdf: PDFDocumentProxy;
  page: number;
  /** Tallest view, as a share of the window. Without it the page takes the width there is. */
  tallest?: number;
  onSize?: (size: PageSize) => void;
  onError?: () => void;
  /** Drawn over the page. */
  children?: React.ReactNode;
  sheetRef?: React.RefObject<HTMLDivElement | null>;
  sheetProps?: React.HTMLAttributes<HTMLDivElement>;
}

/** One page of a PDF, drawn as sharp as it is shown, with room for something on top. */
export function PageView({ pdf, page, tallest, onSize, onError, children, sheetRef, sheetProps }: PageViewProps) {
  const holder = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<PageSize | null>(null);
  const [drawn, setDrawn] = useState<string | null>(null);
  const report = useRef({ onSize, onError });
  useEffect(() => {
    report.current = { onSize, onError };
  });
  const key = `${pdf.fingerprints[0]}-${page}`;

  useEffect(() => {
    let live = true;
    let stop = () => {};
    const draw = async () => {
      const source = await pdf.getPage(page);
      const { width, height } = source.getViewport({ scale: 1 });
      if (!live) return;
      setSize({ width, height });
      report.current.onSize?.({ width, height });
      const limit = tallest ? (window.innerHeight * tallest * width) / height : Infinity;
      const shown = Math.min(holder.current?.clientWidth || 800, width * PER_POINT, limit);
      const wanted = (shown * Math.max(1, Math.min(3, window.devicePixelRatio || 1))) / width;
      const viewport = source.getViewport({ scale: Math.min(wanted, 4000 / width, 4000 / height) });
      // Drawn aside first, so that the old page stays until the new one is ready.
      const buffer = document.createElement("canvas");
      buffer.width = Math.max(1, Math.round(viewport.width));
      buffer.height = Math.max(1, Math.round(viewport.height));
      const task = source.render({ canvas: buffer, canvasContext: buffer.getContext("2d")!, viewport });
      stop = () => task.cancel();
      await task.promise;
      const canvas = canvasRef.current;
      if (!live || !canvas) return;
      canvas.width = buffer.width;
      canvas.height = buffer.height;
      canvas.getContext("2d")!.drawImage(buffer, 0, 0);
      setDrawn(key);
    };
    draw().catch(() => live && report.current.onError?.());
    return () => {
      live = false;
      stop();
    };
  }, [pdf, page, key, tallest]);

  const width = size && `min(100%, ${Math.round(size.width * PER_POINT)}px${tallest ? `, ${((tallest * 100 * size.width) / size.height).toFixed(2)}vh` : ""})`;
  return (
    <div ref={holder} dir="ltr" className="w-full">
      <div
        {...sheetProps}
        ref={sheetRef}
        data-testid="page-view"
        data-drawn={drawn === key}
        className={`relative mx-auto bg-white shadow-md select-none ${sheetProps?.className ?? ""}`}
        style={{ ...(size ? { width: width!, aspectRatio: `${size.width} / ${size.height}` } : { width: "100%", height: 360 }), ...sheetProps?.style }}
      >
        <canvas ref={canvasRef} role="img" aria-label={`Page ${page}`} className={`block h-full w-full ${drawn ? "" : "invisible"}`} />
        {drawn !== key && <Loader2 className="absolute top-1/2 left-1/2 -mt-3.5 -ml-3.5 h-7 w-7 animate-spin text-rose-600" />}
        {size && children}
      </div>
    </div>
  );
}

export function Pager({ page, count, onChange }: { page: number; count: number; onChange: (page: number) => void }) {
  if (count < 2) return null;
  const button = "rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300";
  return (
    <div dir="ltr" className="flex items-center justify-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
      <button type="button" className={button} disabled={page <= 1} onClick={() => onChange(page - 1)} aria-label="Previous page">
        <ChevronLeft className="h-4 w-4" />
      </button>
      <input
        key={page}
        type="text"
        inputMode="numeric"
        defaultValue={page}
        aria-label="Page"
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        onBlur={(e) => {
          const wanted = Math.round(Number(e.target.value));
          if (wanted >= 1 && wanted <= count) onChange(wanted);
          else e.target.value = String(page);
        }}
        className="w-12 rounded-lg border border-slate-200 bg-white py-1.5 text-center dark:border-slate-700 dark:bg-slate-950"
      />
      <span>of {count}</span>
      <button type="button" className={button} disabled={page >= count} onClick={() => onChange(page + 1)} aria-label="Next page">
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  );
}
