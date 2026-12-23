"use client";

import React from "react";
import { cssColor, itemShape, svgPath, type EditItem } from "@/lib/pdf/editor/objects";

export type Handle = "nw" | "ne" | "sw" | "se" | "start" | "end";

const CORNERS: Record<string, string> = {
  nw: "left-0 top-0 cursor-nwse-resize", ne: "left-full top-0 cursor-nesw-resize", sw: "left-0 top-full cursor-nesw-resize", se: "left-full top-full cursor-nwse-resize",
};
const OUTLINES = new Set(["rect", "ellipse", "line", "arrow", "freehand", "strike", "underline"]);

function Grip({ handle, style, className }: { handle: Handle; style?: React.CSSProperties; className: string }) {
  return (
    <span data-handle={handle} style={style} className={`absolute z-30 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center ${className}`}>
      <span className="h-2.5 w-2.5 rounded-full border-2 border-sky-600 bg-white shadow" />
    </span>
  );
}

/** A shape, mark, picture, link or field that was put on the page. */
export function ItemBox({ item, unit, selected, active, onText, label }: { item: EditItem; unit: number; selected: boolean; active: boolean; onText?: (text: string) => void; label?: string }) {
  const { kind, width, height } = item;
  const shape = itemShape(item);
  const line = kind === "line" || kind === "arrow";
  const outline = OUTLINES.has(kind);
  const box: React.CSSProperties = { left: item.x * unit, top: item.y * unit, width: width * unit, height: height * unit };
  if (kind === "whiteout" || kind === "highlight") box.backgroundColor = item.color;
  if (kind === "highlight") box.mixBlendMode = "multiply";
  const cursor = active ? "cursor-move" : "";

  return (
    <>
      <div data-object={outline ? undefined : item.id} style={box} className={`absolute ${outline ? "pointer-events-none" : cursor} ${selected ? "touch-none" : ""} ${kind === "link" ? "border border-dashed border-sky-600 bg-sky-400/15" : ""}`}>
        {(kind === "image" || kind === "signature") && item.src && (
          // eslint-disable-next-line @next/next/no-img-element -- a data URL made in the browser
          <img src={item.src} alt="" draggable={false} className="pointer-events-none block h-full w-full select-none" />
        )}
        {kind === "link" && item.url && <span className="block truncate px-1 text-[10px] leading-tight text-sky-800">{item.url}</span>}
        {kind === "field" && (
          <textarea
            value={item.text ?? ""}
            readOnly={!selected}
            tabIndex={selected ? 0 : -1}
            aria-label={label}
            onChange={(e) => onText?.(e.target.value)}
            data-field={selected || undefined}
            style={{ fontSize: Math.max(6, Math.min(12, height * 0.62)) * unit, lineHeight: height > 40 ? 1.2 : `${height * unit - 2}px` }}
            className={`block h-full w-full resize-none overflow-hidden border border-slate-700 bg-white/80 px-1 font-sans text-black outline-none ${selected ? "cursor-text" : "pointer-events-none"}`}
          />
        )}
        {shape && (
          <svg viewBox={`0 0 ${Math.max(0.01, width)} ${Math.max(0.01, height)}`} width={width * unit} height={height * unit} preserveAspectRatio="none" className="pointer-events-none absolute left-0 top-0 overflow-visible">
            {shape.paths.map((p, i) => (
              <path key={i} d={svgPath(p.segments)} fill={p.fill && "color" in p.fill ? cssColor(p.fill.color) : "none"} stroke={p.stroke ? cssColor(p.stroke.color) : "none"} strokeWidth={p.stroke?.width} strokeLinecap={p.stroke?.cap === 1 ? "round" : "butt"} strokeLinejoin={p.stroke?.cap === 1 ? "round" : "miter"} />
            ))}
            {outline && shape.paths.map((p, i) => (
              <path key={`hit${i}`} data-object={item.id} d={svgPath(p.segments)} fill="none" stroke="transparent" strokeWidth={Math.max(item.thickness, 16 / unit)} className={`pointer-events-[stroke] ${cursor}`} style={{ pointerEvents: "stroke", touchAction: selected ? "none" : undefined }} />
            ))}
          </svg>
        )}
      </div>
      {selected && (
        <div style={{ ...box, backgroundColor: undefined, mixBlendMode: undefined }} className={`pointer-events-none absolute z-20 ${line ? "" : "outline-1 outline-offset-1 outline-sky-500 outline-solid"}`}>
          {line
            ? (item.points ?? []).map(([x, y], i) => <Grip key={i} handle={i ? "end" : "start"} style={{ left: `${x * 100}%`, top: `${y * 100}%` }} className="pointer-events-auto cursor-move" />)
            : (["nw", "ne", "sw", "se"] as const).map((h) => <Grip key={h} handle={h} className={`pointer-events-auto ${CORNERS[h]}`} />)}
        </div>
      )}
    </>
  );
}
