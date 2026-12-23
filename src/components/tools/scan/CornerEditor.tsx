"use client";

import React, { useRef, useState } from "react";
import type { Point } from "@/lib/scanner/image-processing";
import type { ScanPhoto } from "@/lib/scanner/scan-page";

const LOUPE = 112;
const LOUPE_ZOOM = 3;

/** True when the four corners go around the page without crossing. */
export function isPageShape(corners: Point[]): boolean {
  return corners.every((b, i) => {
    const a = corners[(i + 3) % 4];
    const c = corners[(i + 1) % 4];
    return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 0.0005;
  });
}

interface CornerEditorProps {
  photo: ScanPhoto;
  corners: Point[];
  onChange: (corners: Point[]) => void;
  /** Named "Corner 1" to "Corner 4". */
  label: string;
}

/** The photo with four pins on the corners of the page. */
export function CornerEditor({ photo, corners, onChange, label }: CornerEditorProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<{ corner: number; dx: number; dy: number; width: number; height: number } | null>(null);

  const place = (corner: number, x: number, y: number) =>
    onChange(corners.map((c, i) => (i === corner ? { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) } : c)));

  const pin = held && { x: corners[held.corner].x * held.width, y: corners[held.corner].y * held.height };

  return (
    <div className="flex justify-center rounded-2xl border border-slate-200 bg-slate-100 p-3 select-none sm:p-4 dark:border-slate-800 dark:bg-slate-950">
      <div ref={boxRef} dir="ltr" className="relative touch-none" style={{ aspectRatio: `${photo.width} / ${photo.height}`, width: `min(100%, ${(62 * photo.width) / photo.height}vh)` }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a picture made in the browser */}
        <img src={photo.url} alt="" draggable={false} className="pointer-events-none block h-full w-full rounded-lg shadow-lg" />
        <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 1 1" preserveAspectRatio="none">
          <polygon points={corners.map((c) => `${c.x},${c.y}`).join(" ")} fill="rgba(225, 29, 72, 0.18)" stroke="#e11d48" strokeWidth="2.5" strokeDasharray="6 3" vectorEffect="non-scaling-stroke" />
        </svg>
        {corners.map((corner, i) => (
          <button
            key={i}
            type="button"
            data-corner={i}
            aria-label={`${label} ${i + 1}`}
            onPointerDown={(e) => {
              const box = boxRef.current?.getBoundingClientRect();
              if (!box || e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              setHeld({ corner: i, dx: corner.x - (e.clientX - box.left) / box.width, dy: corner.y - (e.clientY - box.top) / box.height, width: box.width, height: box.height });
            }}
            onPointerMove={(e) => {
              const box = boxRef.current?.getBoundingClientRect();
              if (box && held?.corner === i) place(i, (e.clientX - box.left) / box.width + held.dx, (e.clientY - box.top) / box.height + held.dy);
            }}
            onPointerUp={() => setHeld(null)}
            onPointerCancel={() => setHeld(null)}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 0.02 : 0.003;
              const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
              if (!by) return;
              e.preventDefault();
              place(i, corner.x + by[0], corner.y + by[1]);
            }}
            style={{ left: `${corner.x * 100}%`, top: `${corner.y * 100}%` }}
            className="group absolute z-20 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none items-center justify-center active:cursor-grabbing"
          >
            <span className={`flex h-4 w-4 items-center justify-center rounded-full border-2 border-rose-600 bg-white/70 ring-1 ring-white transition-transform group-hover:scale-125 group-focus-visible:ring-4 group-focus-visible:ring-rose-400 ${held?.corner === i ? "scale-125 ring-4 ring-rose-500/40" : ""}`}>
              <span className="h-1 w-1 rounded-full bg-rose-600" />
            </span>
          </button>
        ))}
        {held && pin && (
          // Shows what is under the finger.
          <div
            aria-hidden="true"
            className="pointer-events-none absolute z-30 overflow-hidden rounded-full border-2 border-white bg-slate-900 shadow-xl ring-1 ring-black/30"
            style={{
              width: LOUPE,
              height: LOUPE,
              left: Math.max(-8, Math.min(held.width - LOUPE + 8, pin.x - LOUPE / 2)),
              top: pin.y - LOUPE - 28 >= -12 ? pin.y - LOUPE - 28 : pin.y + 28,
              backgroundImage: `url(${photo.url})`,
              backgroundRepeat: "no-repeat",
              backgroundSize: `${held.width * LOUPE_ZOOM}px ${held.height * LOUPE_ZOOM}px`,
              backgroundPosition: `${LOUPE / 2 - pin.x * LOUPE_ZOOM}px ${LOUPE / 2 - pin.y * LOUPE_ZOOM}px`,
            }}
          >
            <div className="absolute top-0 left-1/2 h-full w-px -translate-x-1/2 bg-rose-500/90" />
            <div className="absolute top-1/2 left-0 h-px w-full -translate-y-1/2 bg-rose-500/90" />
          </div>
        )}
      </div>
    </div>
  );
}
