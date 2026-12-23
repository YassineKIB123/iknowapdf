"use client";

import React, { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Loader2, Trash2 } from "lucide-react";
import type { PlacedMark } from "@/lib/pdf/sign-pdf";

export interface PageSize {
  width: number;
  height: number;
}

interface SignStageProps {
  pdf: PDFDocumentProxy;
  page: number;
  marks: PlacedMark[];
  selected: string | null;
  sheetRef: React.RefObject<HTMLDivElement | null>;
  labels: { remove: string; mark: string };
  onSize: (page: number, size: PageSize) => void;
  onSelect: (id: string | null) => void;
  onChange: (mark: PlacedMark) => void;
  onRemove: (id: string) => void;
  onError: () => void;
}

const SMALLEST = 0.015;
/** Widest view of a page: CSS pixels per point. */
const PER_POINT = 1.5;

/** One page of the PDF with the signatures on it. Remount it (key) for another page. */
export function SignStage({ pdf, page, marks, selected, sheetRef, labels, onSize, onSelect, onChange, onRemove, onError }: SignStageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<PageSize | null>(null);
  const [drawn, setDrawn] = useState(false);
  const drag = useRef<{ mark: PlacedMark; resize: boolean; x: number; y: number } | null>(null);

  useEffect(() => {
    let live = true;
    let stop = () => {};
    const draw = async () => {
      const source = await pdf.getPage(page);
      const canvas = canvasRef.current;
      if (!live || !canvas) return;
      const { width, height } = source.getViewport({ scale: 1 });
      // Drawn at the size it is shown: a canvas that is much larger looks rough when the browser shrinks it.
      const shown = Math.min(sheetRef.current?.clientWidth || 800, width * PER_POINT);
      const wanted = (shown * Math.max(1, Math.min(3, window.devicePixelRatio || 1))) / width;
      const viewport = source.getViewport({ scale: Math.min(wanted, 4000 / width, 4000 / height) });
      setSize({ width, height });
      onSize(page, { width, height });
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const task = source.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport });
      stop = () => task.cancel();
      await task.promise;
      if (live) setDrawn(true);
    };
    draw().catch(() => live && onError());
    return () => {
      live = false;
      stop();
    };
  }, [pdf, page, sheetRef, onSize, onError]);

  /** Keeps the whole mark on the page. */
  const settle = (mark: PlacedMark): PlacedMark => {
    if (!size) return mark;
    const perWidth = ((mark.picture.height / mark.picture.width) * size.width) / size.height;
    const width = Math.max(SMALLEST, Math.min(mark.width, 1, 1 / perWidth));
    return { ...mark, width, x: Math.max(0, Math.min(1 - width, mark.x)), y: Math.max(0, Math.min(1 - width * perWidth, mark.y)) };
  };

  const start = (e: React.PointerEvent<HTMLElement>, mark: PlacedMark, resize: boolean) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { mark, resize, x: e.clientX, y: e.clientY };
    onSelect(mark.id);
  };
  const follow = (e: React.PointerEvent<HTMLElement>) => {
    const sheet = sheetRef.current?.getBoundingClientRect();
    if (!drag.current || !sheet || !size) return;
    e.stopPropagation();
    const { mark, resize, x, y } = drag.current;
    const [dx, dy] = [(e.clientX - x) / sheet.width, (e.clientY - y) / sheet.height];
    if (!resize) return onChange(settle({ ...mark, x: mark.x + dx, y: mark.y + dy }));
    // The corner follows the pointer along the picture's own proportions.
    const perWidth = ((mark.picture.height / mark.picture.width) * size.width) / size.height;
    const wanted = mark.width + (Math.abs(dx) > Math.abs(dy / perWidth) ? dx : dy / perWidth);
    onChange(settle({ ...mark, width: Math.max(SMALLEST, Math.min(wanted, 1 - mark.x, (1 - mark.y) / perWidth)) }));
  };
  const end = () => {
    drag.current = null;
  };

  const onKey = (e: React.KeyboardEvent, mark: PlacedMark) => {
    const step = e.shiftKey ? 0.02 : 0.003;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (by) onChange(settle({ ...mark, x: mark.x + by[0], y: mark.y + by[1] }));
    else if (e.key === "Delete" || e.key === "Backspace") onRemove(mark.id);
    else if (e.key === "Escape") onSelect(null);
    else return;
    e.preventDefault();
  };

  return (
    <div
      ref={sheetRef}
      dir="ltr"
      data-testid="sign-page"
      className="relative mx-auto bg-white shadow-lg select-none"
      style={size ? { width: `min(100%, ${Math.round(size.width * PER_POINT)}px)`, aspectRatio: `${size.width} / ${size.height}` } : { width: "100%", height: 480 }}
    >
      <canvas ref={canvasRef} className={`block h-full w-full ${drawn ? "" : "invisible"}`} />
      {!drawn && <Loader2 className="absolute top-40 left-1/2 -ml-3.5 h-7 w-7 animate-spin text-rose-600" />}
      {size &&
        marks.map((mark) => {
          const active = mark.id === selected;
          return (
            <div
              key={mark.id}
              data-mark={mark.id}
              role="button"
              tabIndex={0}
              aria-label={labels.mark}
              aria-pressed={active}
              onClick={(e) => e.stopPropagation()}
              onFocus={() => onSelect(mark.id)}
              onKeyDown={(e) => onKey(e, mark)}
              onPointerDown={(e) => start(e, mark, false)}
              onPointerMove={follow}
              onPointerUp={end}
              onPointerCancel={end}
              style={{ left: `${mark.x * 100}%`, top: `${mark.y * 100}%`, width: `${mark.width * 100}%`, aspectRatio: `${mark.picture.width} / ${mark.picture.height}` }}
              className={`absolute cursor-move touch-none outline-offset-4 ${active ? "z-10 outline-2 outline-rose-500 outline-dashed" : "outline-1 outline-transparent hover:outline-slate-400"}`}
            >
              {/* Small marks stay easy to grab with a finger. */}
              <span className="absolute -inset-2.5" />
              {/* eslint-disable-next-line @next/next/no-img-element -- a data URL made in the browser */}
              <img src={mark.picture.src} alt="" draggable={false} className="pointer-events-none relative block h-full w-full" />
              {active && (
                <>
                  <button
                    type="button"
                    aria-label={labels.remove}
                    title={labels.remove}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemove(mark.id);
                    }}
                    className="absolute -top-9 -right-9 flex h-8 w-8 items-center justify-center rounded-full border border-slate-300 bg-white text-slate-600 shadow-md hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                  <span
                    data-handle
                    onPointerDown={(e) => start(e, mark, true)}
                    onPointerMove={follow}
                    onPointerUp={end}
                    onPointerCancel={end}
                    className="absolute -right-8 -bottom-8 flex h-9 w-9 cursor-nwse-resize touch-none items-center justify-center"
                  >
                    <span className="h-4 w-4 rounded-full border-2 border-rose-600 bg-white shadow" />
                  </span>
                </>
              )}
            </div>
          );
        })}
    </div>
  );
}
