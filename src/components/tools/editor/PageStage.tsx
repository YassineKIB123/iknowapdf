"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Loader2 } from "lucide-react";
import type { FormField } from "@/lib/pdf/editor/fields";
import type { EditLine, EditorPage } from "@/lib/pdf/editor/lines";
import { itemShape, svgPath, type EditItem, type ItemKind } from "@/lib/pdf/editor/objects";
import type { EditorSession } from "@/lib/pdf/editor/session";
import type { Translations } from "@/lib/i18n/translations";
import { FieldBox } from "./FieldBox";
import { ItemBox, type Handle } from "./ItemBox";
import { LineBox } from "./LineBox";
import { boxAround, lineArea, newItem, paperColor, placeItem, resizeItem, styleNear, type Point } from "./placing";
import { newId, type Editor } from "./useEditor";

/** Canvases larger than this fail on phones. */
const MOST_PIXELS = 16_000_000;

export interface FoundSpot {
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  current: boolean;
}

/** `moved`: the pointer went far enough to not be a click. */
type Drag = { moved?: boolean } & (
  | { kind: "wait"; start: Point }
  | { kind: "draw"; item: ItemKind; start: Point; to: Point; even: boolean }
  | { kind: "free"; start: Point; points: Point[] }
  | { kind: "move"; start: Point; to: Point }
  | { kind: "size"; start: Point; handle: Handle; from: EditItem; now: EditItem }
);

interface PageStageProps {
  session: EditorSession;
  editor: Editor;
  page: EditorPage;
  fields: FormField[];
  /** Pixels per point. */
  unit: number;
  found: FoundSpot[];
  labels: Translations["toolUi"]["edit"];
  onError: () => void;
}

const near = (a: Point, b: Point, distance: number) => Math.hypot(a[0] - b[0], a[1] - b[1]) < distance;

/** One page: the drawn page, the text that can be edited and everything put on top. */
export function PageStage({ session, editor, page, fields, unit, found, labels, onError }: PageStageProps) {
  const pageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState<ReadonlySet<string> | null>(null);
  const [drag, setDragState] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const moved = useRef(false);
  const { doc, draft, target, tool } = editor;

  const setDrag = (next: Drag | null) => {
    dragRef.current = next;
    setDragState(next);
  };

  // The kind of item the current tool draws.
  const drawing: ItemKind | null =
    tool === "whiteout" ? "whiteout" : tool === "links" ? "link" : tool === "annotate" ? editor.annotation : tool === "shapes" ? editor.shape : tool === "forms" ? editor.formMark : null;
  const marking = drawing === "check" || drawing === "cross" || drawing === "dot";
  const picking = !drawing;
  const activeId = tool === "links" ? null : (target?.line?.id ?? null);
  // The page keeps its own text until the editable one can take its place.
  const [readyId, setReadyId] = useState<string | null>(null);
  const onLineReady = useCallback(() => setReadyId(activeId), [activeId]);

  const hidden = useMemo(() => page.lines.filter((l) => doc.changes[l.id] || (l.id === activeId && l.id === readyId)), [page, doc.changes, activeId, readyId]);
  const hiddenIds = hidden.map((l) => l.id).join();
  const hiddenRef = useRef(hidden);
  useEffect(() => {
    hiddenRef.current = hidden;
  }, [hidden]);

  useEffect(() => {
    let live = true;
    const lines = hiddenRef.current;
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    const scale = Math.min(unit * ratio, Math.sqrt(MOST_PIXELS / (page.width * page.height)));
    session.draw(page, lines, scale).then(
      (picture) => {
        const canvas = canvasRef.current;
        if (live && canvas) {
          canvas.width = picture.width;
          canvas.height = picture.height;
          canvas.getContext("2d")?.drawImage(picture, 0, 0);
          setDrawn(new Set(lines.map((l) => l.id)));
        }
        picture.width = picture.height = 0;
      },
      () => live && onError()
    );
    return () => {
      live = false;
    };
  }, [session, page, unit, hiddenIds, onError]);

  const pointOf = (e: { clientX: number; clientY: number }): Point => {
    const box = pageRef.current!.getBoundingClientRect();
    return [(e.clientX - box.left) / unit, (e.clientY - box.top) / unit];
  };
  /** What lies under the pointer, by data attribute. */
  const under = (e: { clientX: number; clientY: number }, name: "object" | "line"): string | null => {
    for (const element of document.elementsFromPoint(e.clientX, e.clientY)) {
      if (!pageRef.current?.contains(element)) continue;
      const holder = element.closest<HTMLElement>(`[data-${name}]`);
      if (holder) return holder.getAttribute(`data-${name}`);
    }
    return null;
  };

  const add = (kind: ItemKind, boxes: Pick<EditItem, "x" | "y" | "width" | "height" | "points">[]) => {
    const look = editor.lookOf(kind);
    editor.addObjects(boxes.map((box) => newItem(newId(), page.number, kind, kind === "whiteout" ? { ...look, color: paperColor(canvasRef.current, page, box) } : look, box)));
  };
  const untouched = () => page.lines.filter((l) => !doc.changes[l.id]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || dragRef.current) return;
    moved.current = false;
    const element = e.target as HTMLElement;
    const start = pointOf(e);
    const begin = (next: Drag) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag(next);
    };
    const handle = element.closest("[data-handle]")?.getAttribute("data-handle");
    if (handle === "move") return begin({ kind: "move", start, to: start });
    if (handle && target?.object && target.object.kind !== "text") return begin({ kind: "size", start, handle: handle as Handle, from: target.object, now: target.object });
    if (element.closest("[data-edit],[data-field]")) return;
    const id = under(e, "object");
    const chosen = id !== null && id === target?.object?.id;
    if (chosen && target?.object?.kind !== "text") return begin({ kind: "move", start, to: start });
    if (drawing === "freehand") return begin({ kind: "free", start, points: [start] });
    if (drawing && !marking) return begin({ kind: "draw", item: drawing, start, to: start, even: e.shiftKey });
    const object = id ? doc.objects.find((o) => o.id === id) : undefined;
    // With a finger the first touch selects, so that the page can still be scrolled.
    if (picking && object && object.kind !== "text" && e.pointerType === "mouse") {
      editor.select({ kind: "object", id: object.id });
      return begin({ kind: "move", start, to: start });
    }
    dragRef.current = { kind: "wait", start };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const now = dragRef.current;
    if (!now) return;
    const to = pointOf(e);
    if (!moved.current && near(now.start, to, 4 / unit)) return;
    moved.current = true;
    if (now.kind === "draw") setDrag({ ...now, moved: true, to, even: e.shiftKey });
    else if (now.kind === "move") setDrag({ ...now, moved: true, to });
    else if (now.kind === "size") setDrag({ ...now, moved: true, now: resizeItem(now.from, now.handle, to, e.shiftKey) });
    else if (now.kind === "free") {
      const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
      const points = [...now.points];
      for (const event of events.length ? events : [e.nativeEvent]) {
        const point = pointOf(event);
        if (!near(points[points.length - 1], point, 0.8 / unit)) points.push(point);
      }
      setDrag({ ...now, points });
    }
  };

  const onPointerUp = () => {
    const now = dragRef.current;
    setDrag(null);
    if (!now || !moved.current) return;
    if (now.kind === "draw") add(now.item, placeItem(now.item, now.start, now.to, page, untouched(), now.even));
    else if (now.kind === "free") add("freehand", [boxAround(now.points)]);
    else if (now.kind === "move") editor.move(now.to[0] - now.start[0], now.to[1] - now.start[1]);
    else if (now.kind === "size") editor.setObject(now.from.id, { x: now.now.x, y: now.now.y, width: now.now.width, height: now.now.height, points: now.now.points });
  };

  const onClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (moved.current) {
      moved.current = false;
      return;
    }
    if ((e.target as HTMLElement).closest("[data-edit],[data-field],[data-handle]")) return;
    const at = pointOf(e);
    const objectId = under(e, "object");
    const lineId = under(e, "line");
    const line = lineId ? page.lines.find((l) => l.id === lineId) : undefined;
    const caret = { x: e.clientX, y: e.clientY };
    // Phones only open the keyboard when the text gets the focus right now.
    if (objectId) flushSync(() => editor.select({ kind: "object", id: objectId, caret }));
    else if (marking) add(drawing, [{ x: at[0] - 7, y: at[1] - 7, width: 14, height: 14 }]);
    else if (drawing === "field") add("field", [{ x: Math.min(at[0], page.width - 144), y: at[1] - 9, width: 140, height: 18 }]);
    else if (line && drawing && ["whiteout", "highlight", "strike", "underline"].includes(drawing) && !line.angle && !doc.changes[line.id]) add(drawing, placeItem(drawing, ...lineArea(line), page, [line], false));
    else if (line && (picking || drawing === "link")) flushSync(() => editor.select({ kind: "line", id: line.id, caret }));
    else if (picking && !target) {
      const paper = paperColor(canvasRef.current, page, { x: at[0] - 4, y: at[1] - 4, width: 8, height: 8 });
      const style = styleNear(page, at, paper);
      flushSync(() => editor.startText({ id: newId(), kind: "text", page: page.number, x: at[0], y: at[1] + style.size * 0.35, runs: [{ text: "", style }], rtl: false }));
    } else editor.select(null);
  };

  // New text goes on below a line, unless there is text already.
  const startBelow = (line: EditLine) => {
    const now = doc.changes[line.id] ?? line;
    const style = { ...now.runs[now.runs.length - 1].style, rise: 0, underline: false, strike: false };
    const taken = page.lines.some((l) => l.id !== line.id && !l.angle && !doc.changes[l.id]?.deleted && l.y > now.y + 1 && l.y - l.size * 0.7 < now.y + style.size * 1.2 && l.x < now.x + line.width && l.x + l.width > now.x);
    if (line.angle || taken) return editor.select(null);
    editor.startText({ id: newId(), kind: "text", page: page.number, x: line.rtl ? now.x + line.width : now.x, y: now.y + style.size * 1.2, runs: [{ text: "", style }], rtl: line.rtl });
  };

  const shift: Point = drag?.kind === "move" ? [drag.to[0] - drag.start[0], drag.to[1] - drag.start[1]] : [0, 0];
  const shiftFor = (angle: number): Point => {
    const a = (angle * Math.PI) / 180;
    return [shift[0] * Math.cos(a) + shift[1] * Math.sin(a), shift[1] * Math.cos(a) - shift[0] * Math.sin(a)];
  };
  const objects = [...doc.objects, ...(draft ? [draft] : [])].filter((o) => o.page === page.number);
  const lineBoxes = page.lines.filter((l) => (l.id === activeId || hidden.includes(l) || drawn?.has(l.id)) && !doc.changes[l.id]?.deleted);
  const preview = drag?.kind === "draw" && drag.moved ? placeItem(drag.item, drag.start, drag.to, page, untouched(), drag.even).map((box, i) => newItem(`preview${i}`, page.number, drag.item, editor.lookOf(drag.item), box)) : [];
  const free = drag?.kind === "free" && drag.points.length > 1 ? newItem("free", page.number, "freehand", editor.lookOf("freehand"), boxAround(drag.points)) : null;

  return (
    <div
      ref={pageRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        moved.current = false;
        setDrag(null);
      }}
      onClick={onClick}
      onDragStart={(e) => e.preventDefault()}
      dir="ltr"
      style={{ width: page.width * unit, height: page.height * unit }}
      className={`relative isolate mx-auto shrink-0 select-none bg-white shadow-[0_4px_24px_rgba(0,0,0,0.12)] ${drawing ? "cursor-crosshair" : "cursor-text"} ${drawing && !marking ? "touch-none" : ""}`}
      data-testid="editor-page"
    >
      <canvas ref={canvasRef} className="pointer-events-none block h-full w-full" />
      {!drawn && (
        <div className="absolute inset-0 flex items-center justify-center">
          <Loader2 className="h-7 w-7 animate-spin text-sky-600" />
        </div>
      )}

      {page.lines.map((l) => (
        !doc.changes[l.id] && l.id !== activeId && (
          <div
            key={l.id}
            data-line={l.id}
            style={{ transform: `rotate(${l.angle}deg) translate(${l.x * unit}px, ${(l.y - l.size * 0.9) * unit}px)`, transformOrigin: "0 0", width: l.width * unit, height: l.size * 1.2 * unit }}
            className={`absolute left-0 top-0 ${picking || drawing === "link" ? "hover:bg-sky-500/10 hover:outline-1 hover:outline-sky-400 hover:outline-solid" : ""} ${l.id === target?.line?.id ? "bg-sky-500/15 outline-2 outline-sky-500 outline-solid" : ""}`}
          />
        )
      ))}

      {found.map((f, i) => (
        <div
          key={i}
          style={{ transform: `rotate(${f.angle}deg) translate(${f.x * unit}px, ${f.y * unit}px)`, transformOrigin: "0 0", width: f.width * unit, height: f.height * unit }}
          className={`pointer-events-none absolute left-0 top-0 mix-blend-multiply ${f.current ? "bg-orange-400" : "bg-yellow-300"}`}
        />
      ))}

      {fields.map((f) => (
        <FieldBox key={f.id} field={f} unit={unit} active={picking || marking} value={doc.values[f.name] ?? session.initialValue(f.name)} onChange={(value, typed) => editor.setValue(f.name, value, typed)} />
      ))}

      {lineBoxes.map((l) => {
        const now = doc.changes[l.id] ?? l;
        const editing = l.id === activeId;
        const [dx, dy] = editing ? shiftFor(l.angle) : [0, 0];
        return (
          <div key={l.id} data-line={editing ? undefined : l.id} className={picking ? "cursor-text" : ""}>
            <LineBox
              session={session} unit={unit} runs={now.runs} x={now.x + dx} y={now.y + dy} rtl={l.rtl} line={l} editing={editing} shown={drawn?.has(l.id) ?? false} label={labels.editText} moveLabel={labels.move}
              caret={editing ? editor.selected?.caret : undefined} onReady={editing ? onLineReady : undefined} onType={editor.type} onRange={editor.setRange} onEnter={() => startBelow(l)}
            />
          </div>
        );
      })}

      {objects.map((o) => {
        const chosen = o.id === target?.object?.id;
        const [dx, dy] = chosen ? shift : [0, 0];
        if (o.kind === "text") {
          const size = Math.max(...o.runs.map((r) => r.style.size));
          const empty = !o.runs.some((r) => r.text);
          return (
            <React.Fragment key={o.id}>
              <div data-object={chosen ? undefined : o.id} className={picking ? "cursor-text" : ""}>
                <LineBox session={session} unit={unit} runs={o.runs} x={o.x + dx} y={o.y + dy} rtl={o.rtl} editing={chosen} shown label={labels.editText} moveLabel={labels.move} caret={chosen ? editor.selected?.caret : undefined} onType={editor.type} onRange={editor.setRange} />
              </div>
              {empty && chosen && (
                <span style={{ left: (o.x + dx) * unit + 3, top: (o.y + dy - size * 0.92) * unit, fontSize: size * unit, lineHeight: 1.2 }} className="pointer-events-none absolute whitespace-nowrap font-sans text-slate-400">
                  {labels.typeHere}
                </span>
              )}
            </React.Fragment>
          );
        }
        const item = drag?.kind === "size" && drag.from.id === o.id ? drag.now : { ...o, x: o.x + dx, y: o.y + dy };
        return <ItemBox key={o.id} item={item} unit={unit} selected={chosen} active={picking || chosen} label={labels.textField} onText={(text) => editor.setObject(o.id, { text }, `field ${o.id}`)} />;
      })}

      {preview.map((item) => (
        <ItemBox key={item.id} item={item.kind === "whiteout" ? { ...item, color: "#ffffffcc" } : item} unit={unit} selected={false} active={false} />
      ))}
      {drag?.kind === "draw" && drag.moved && (drag.item === "whiteout" || drag.item === "field" || drag.item === "link") && (
        <div
          style={{ left: Math.min(drag.start[0], drag.to[0]) * unit, top: Math.min(drag.start[1], drag.to[1]) * unit, width: Math.abs(drag.to[0] - drag.start[0]) * unit, height: Math.abs(drag.to[1] - drag.start[1]) * unit }}
          className="pointer-events-none absolute border border-sky-500"
        />
      )}
      {free && (
        <svg viewBox={`0 0 ${page.width} ${page.height}`} className="pointer-events-none absolute inset-0 h-full w-full">
          <g transform={`translate(${free.x} ${free.y})`}>
            {itemShape(free)?.paths.map((p, i) => (
              <path key={i} d={svgPath(p.segments)} fill="none" stroke={free.color} strokeWidth={free.thickness} strokeLinecap="round" strokeLinejoin="round" />
            ))}
          </g>
        </svg>
      )}
    </div>
  );
}
