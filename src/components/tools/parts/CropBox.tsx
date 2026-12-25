"use client";

import React, { useRef } from "react";

/** A rectangle on a page or picture, as shares (0 to 1) of its width and height, from the top left. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
type Handle = (typeof HANDLES)[number];
const CURSOR: Record<Handle, string> = { nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize" };

const between = (low: number, value: number, high: number) => Math.max(low, Math.min(high, value));

interface CropBoxProps {
  box: Box;
  onChange: (box: Box) => void;
  /** Smallest side, as a share. */
  smallest?: number;
  /** Width divided by height of the box in shares: keeps the proportions. */
  ratio?: number;
  round?: boolean;
  label: string;
  onSelect?: () => void;
  /** Delete and Backspace remove the box. */
  onRemove?: () => void;
  selected?: boolean;
  className?: string;
  children?: React.ReactNode;
}

/** Moves the sides named by `handle` by (dx, dy) and keeps the box inside, not too small and in proportion. */
export function resizeBox(start: Box, handle: Handle, dx: number, dy: number, smallest: number, ratio?: number): Box {
  let left = start.x;
  let top = start.y;
  let right = start.x + start.width;
  let bottom = start.y + start.height;
  if (handle.includes("w")) left = between(0, left + dx, right - smallest);
  if (handle.includes("e")) right = between(left + smallest, right + dx, 1);
  if (handle.includes("n")) top = between(0, top + dy, bottom - smallest);
  if (handle.includes("s")) bottom = between(top + smallest, bottom + dy, 1);
  if (!ratio) return { x: left, y: top, width: right - left, height: bottom - top };

  // The corner across from the handle stays; on a side handle the middle of that side does.
  const sideways = handle === "e" || handle === "w";
  const upright = handle === "n" || handle === "s";
  let width = upright ? (bottom - top) * ratio : sideways ? right - left : Math.max(right - left, (bottom - top) * ratio);
  const middleX = start.x + start.width / 2;
  const middleY = start.y + start.height / 2;
  const roomX = upright ? 2 * Math.min(middleX, 1 - middleX) : handle.includes("w") ? start.x + start.width : 1 - start.x;
  const roomY = sideways ? 2 * Math.min(middleY, 1 - middleY) : handle.includes("n") ? start.y + start.height : 1 - start.y;
  width = Math.min(Math.max(width, smallest, smallest * ratio), roomX, roomY * ratio);
  const height = width / ratio;
  return {
    x: upright ? middleX - width / 2 : handle.includes("w") ? start.x + start.width - width : start.x,
    y: sideways ? middleY - height / 2 : handle.includes("n") ? start.y + start.height - height : start.y,
    width,
    height,
  };
}

const placeOf = (box: Box) => ({ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` });

/** Darkens everything outside the box. */
export function Shade({ box, round }: { box: Box; round?: boolean }) {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="absolute" style={{ ...placeOf(box), borderRadius: round ? "50%" : undefined, boxShadow: "0 0 0 9999px rgba(15, 23, 42, 0.5)" }} />
    </div>
  );
}

/** A box that can be moved and resized with a finger, the mouse or the arrow keys. It fills its parent's coordinates. */
export function CropBox({ box, onChange, smallest = 0.02, ratio, round, label, onSelect, onRemove, selected = true, className = "", children }: CropBoxProps) {
  const element = useRef<HTMLDivElement>(null);
  const drag = useRef<{ box: Box; handle: Handle | null; x: number; y: number } | null>(null);

  const start = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const handle = ((e.target as HTMLElement).closest<HTMLElement>("[data-handle]")?.dataset.handle ?? null) as Handle | null;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { box, handle, x: e.clientX, y: e.clientY };
    onSelect?.();
  };
  const follow = (e: React.PointerEvent<HTMLElement>) => {
    const room = element.current?.parentElement?.getBoundingClientRect();
    if (!drag.current || !room) return;
    e.stopPropagation();
    const { box: from, handle, x, y } = drag.current;
    const dx = (e.clientX - x) / room.width;
    const dy = (e.clientY - y) / room.height;
    if (handle) onChange(resizeBox(from, handle, dx, dy, smallest, ratio));
    else onChange({ ...from, x: between(0, from.x + dx, 1 - from.width), y: between(0, from.y + dy, 1 - from.height) });
  };
  const end = () => {
    drag.current = null;
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (onRemove && (e.key === "Delete" || e.key === "Backspace")) {
      e.preventDefault();
      return onRemove();
    }
    const step = e.altKey ? 0.002 : 0.01;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!by) return;
    e.preventDefault();
    if (e.shiftKey) onChange(resizeBox(box, ratio ? (by[0] ? "e" : "s") : "se", by[0], by[1], smallest, ratio));
    else onChange({ ...box, x: between(0, box.x + by[0], 1 - box.width), y: between(0, box.y + by[1], 1 - box.height) });
  };

  return (
    <div
      ref={element}
      role="group"
      tabIndex={0}
      aria-label={label}
      aria-roledescription="Movable box. Arrow keys move it, Shift and the arrow keys resize it."
      onKeyDown={onKeyDown}
      onFocus={onSelect}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={start}
      onPointerMove={follow}
      onPointerUp={end}
      onPointerCancel={end}
      style={{
        ...placeOf(box),
        borderRadius: round ? "50%" : undefined,
      }}
      className={`absolute cursor-move touch-none outline-none focus-visible:ring-2 focus-visible:ring-rose-400 ${selected ? "z-10" : ""} ${className}`}
    >
      {children}
      {selected &&
        HANDLES.map((handle) => (
          <span
            key={handle}
            data-handle={handle}
            style={{
              cursor: CURSOR[handle],
              left: handle.includes("w") ? 0 : handle.includes("e") ? "100%" : "50%",
              top: handle.includes("n") ? 0 : handle.includes("s") ? "100%" : "50%",
            }}
            className="absolute flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center"
          >
            <span className="h-3.5 w-3.5 rounded-full border-2 border-rose-600 bg-white shadow" />
          </span>
        ))}
    </div>
  );
}
