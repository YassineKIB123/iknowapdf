"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Move } from "lucide-react";
import { baselineOf, fitFor, NO_FIT, settleFit, type Fit } from "@/lib/pdf/editor/compose";
import { textOf, type EditLine, type EditRun } from "@/lib/pdf/editor/lines";
import { LINE_SPACING } from "@/lib/pdf/editor/objects";
import { findChange, replaceText } from "@/lib/pdf/editor/runs";
import { lineStart } from "@/lib/pdf/editor/save";
import type { EditorSession } from "@/lib/pdf/editor/session";

export interface TextRange {
  from: number;
  to: number;
}

export type CaretPlace = { x: number; y: number } | TextRange;

interface LineBoxProps {
  session: EditorSession;
  /** Pixels per point. */
  unit: number;
  runs: EditRun[];
  x: number;
  y: number;
  rtl: boolean;
  /** The line of the page this text replaces; none for new text. */
  line?: EditLine;
  editing: boolean;
  /** False while the page still shows the old text. */
  shown: boolean;
  /** Where the caret goes first. */
  caret?: CaretPlace;
  /** The text can be shown. */
  onReady?: () => void;
  onType?: (runs: EditRun[], range: TextRange) => void;
  onRange?: (range: TextRange) => void;
  /** Enter was pressed in a line of the page. */
  onEnter?: () => void;
  label?: string;
  /** Title of the handle that moves the text; it is shown while editing. */
  moveLabel?: string;
}

function offsetIn(box: HTMLElement, node: Node, offset: number): number {
  const range = document.createRange();
  range.selectNodeContents(box);
  range.setEnd(node, offset);
  return range.toString().length;
}

/** The selected part of the text in `box`, or null when the selection is somewhere else. */
function readRange(box: HTMLElement): TextRange | null {
  const selection = document.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!box.contains(range.startContainer) || !box.contains(range.endContainer)) return null;
  return { from: offsetIn(box, range.startContainer, range.startOffset), to: offsetIn(box, range.endContainer, range.endOffset) };
}

function pointAt(box: HTMLElement, at: number): [Node, number] {
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  let left = at;
  let last: Node | null = null;
  while (walker.nextNode()) {
    last = walker.currentNode;
    const { length } = last.textContent ?? "";
    if (left < length || (left === length && !last.textContent?.endsWith("\n"))) return [last, left];
    left -= length;
  }
  return last && left === 0 && !last.textContent?.endsWith("\n") ? [last, last.textContent?.length ?? 0] : [box, box.childNodes.length ? box.childNodes.length - (box.lastChild?.nodeName === "BR" ? 1 : 0) : 0];
}

function writeRange(box: HTMLElement, { from, to }: TextRange) {
  const [start, end] = [pointAt(box, from), pointAt(box, to)];
  document.getSelection()?.setBaseAndExtent(start[0], start[1], end[0], end[1]);
}

/** The caret position under a point on the screen. */
function rangeAtPoint(box: HTMLElement, x: number, y: number): TextRange | null {
  const doc = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  const position = doc.caretPositionFromPoint?.(x, y);
  const range = position ? null : doc.caretRangeFromPoint?.(x, y);
  const node = position?.offsetNode ?? range?.startContainer;
  if (!node || !box.contains(node)) return null;
  const at = offsetIn(box, node, position?.offset ?? range?.startOffset ?? 0);
  return { from: at, to: at };
}

/** One text on the page, laid out by the same code that writes it into the PDF. */
export function LineBox({ session, unit, runs, x, y, rtl, line, editing, shown, caret, onReady, onType, onRange, onEnter, label, moveLabel }: LineBoxProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const gripRef = useRef<HTMLSpanElement>(null);
  const composing = useRef(false);
  const range = useRef<TextRange | null>(null);
  const [ready, setReady] = useState<{ fit: Fit; room?: number } | null>(null);
  /** The caret is put again once the fonts are there, unless it was moved before that. */
  const first = useRef<TextRange | null>(null);
  const placed = useRef(false);
  const text = textOf(runs);
  // Fonts are loaded by look and letters, not on every key.
  const wanted = runs.map((r) => `${r.style.font}|${r.style.family}|${r.style.bold}|${r.style.italic}|${/[^\u0000-\u024f]/.test(r.text) ? r.text.replace(/[\u0000-\u024f]/g, "") : ""}`).join();
  const latest = useRef(runs);
  useLayoutEffect(() => {
    latest.current = runs;
  });

  useEffect(() => {
    let live = true;
    void (async () => {
      await session.loadFonts(latest.current).catch(() => undefined);
      const measured = line ? await session.measure(line).catch(() => ({ fit: NO_FIT, room: undefined })) : { fit: NO_FIT };
      if (!live) return;
      setReady({ ...measured });
      onReady?.();
      if (!editing) return;
      // The next letter may not be in the document's own font.
      await session.loadFonts(latest.current, true).catch(() => undefined);
      if (live) setReady({ ...measured });
    })();
    return () => {
      live = false;
    };
  }, [session, line, wanted, editing, onReady]);

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    // Keys pressed while the fonts were loading have already moved the caret.
    if (first.current && !placed.current && document.activeElement === box) range.current = readRange(box) ?? range.current;
    box.style.transform = "none";
    if (!composing.current) {
      const fit = ready ? (line ? fitFor(ready.fit, line.runs, runs) : ready.fit) : NO_FIT;
      settleFit(box, { runs, rtl, fit, room: ready?.room }, unit, session.fonts);
      // The browser only shows an empty last row when something follows it.
      if (!text || text.endsWith("\n")) box.append(document.createElement("br"));
      if (!line) {
        const size = Math.max(...runs.map((r) => r.style.size));
        box.style.fontSize = `${size * unit}px`;
        box.style.lineHeight = `${size * LINE_SPACING * unit}px`;
      }
    }
    const stretch = line?.stretch ?? 1;
    const width = (box.getBoundingClientRect().width / unit) * stretch;
    const left = line ? lineStart(line, x, width) : rtl ? x - width : x;
    box.style.transform = `rotate(${line?.angle ?? 0}deg) translate(${left * unit}px, ${y * unit - baselineOf(box)}px) scaleX(${stretch})`;
    if (gripRef.current) {
      // Beside the start of the text, or above it when there is no room.
      const size = Math.max(...runs.map((r) => r.style.size)) * unit;
      const beside = rtl || left * unit > 24;
      const [gx, gy] = beside ? [rtl ? (left + width) * unit + 6 : left * unit - 30, y * unit - size * 0.35 - 12] : [left * unit, y * unit - size - 30];
      gripRef.current.style.transform = `rotate(${line?.angle ?? 0}deg) translate(${gx}px, ${gy}px)`;
    }

    if (!editing || composing.current) return;
    if (!first.current || (ready && !placed.current)) {
      if (!first.current) box.focus({ preventScroll: true });
      placed.current = ready !== null;
      if (!first.current || (range.current?.from === first.current.from && range.current.to === first.current.to)) {
        const start = caret && "x" in caret ? rangeAtPoint(box, caret.x, caret.y) : caret;
        range.current = first.current = start ?? { from: text.length, to: text.length };
        onRange?.(range.current);
      }
    }
    if (range.current && document.activeElement === box) writeRange(box, { from: Math.min(range.current.from, text.length), to: Math.min(range.current.to, text.length) });
  });

  useEffect(() => {
    if (!editing) return;
    const onSelect = () => {
      const box = boxRef.current;
      const next = box && !composing.current && document.activeElement === box ? readRange(box) : null;
      if (!next || (next.from === range.current?.from && next.to === range.current?.to)) return;
      range.current = next;
      onRange?.(next);
    };
    document.addEventListener("selectionchange", onSelect);
    return () => document.removeEventListener("selectionchange", onSelect);
  }, [editing, onRange]);

  const read = () => {
    const box = boxRef.current;
    if (!box) return;
    const after = (box.textContent ?? "").replace(/\u00a0/g, text.includes("\u00a0") ? "\u00a0" : " ");
    const caretNow = readRange(box)?.to ?? after.length;
    if (after === text) return;
    const { from, to, text: typed } = findChange(text, after, caretNow);
    range.current = { from: caretNow, to: caretNow };
    onType?.(replaceText(runs, from, to, typed), range.current);
  };

  const insert = (value: string) => {
    const box = boxRef.current;
    if (!box || !value) return;
    const { from, to } = readRange(box) ?? range.current ?? { from: text.length, to: text.length };
    const at = from + value.length;
    range.current = { from: at, to: at };
    onType?.(replaceText(runs, from, to, value), range.current);
  };

  const enter = () => (line ? onEnter?.() : insert("\n"));

  // React's onBeforeInput doesn't report line breaks and drops of every browser.
  const beforeInput = useRef<(e: InputEvent) => void>(() => undefined);
  useLayoutEffect(() => {
    beforeInput.current = (e) => {
      if (e.inputType === "insertParagraph" || e.inputType === "insertLineBreak") {
        e.preventDefault();
        enter();
      } else if (/^(format|history)/.test(e.inputType) || e.inputType === "insertFromDrop") e.preventDefault();
    };
  });
  useEffect(() => {
    const box = boxRef.current;
    if (!box || !editing) return;
    const listen = (e: InputEvent) => beforeInput.current(e);
    box.addEventListener("beforeinput", listen);
    return () => box.removeEventListener("beforeinput", listen);
  }, [editing]);

  return (
    <>
      <div
        ref={boxRef}
        data-edit={editing || undefined}
        role={editing ? "textbox" : undefined}
        aria-label={editing ? label : undefined}
        aria-multiline={editing && !line ? true : undefined}
        contentEditable={editing}
        suppressContentEditableWarning
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        dir={rtl ? "rtl" : "ltr"}
        onInput={() => {
          read();
        }}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
          read();
          // The browser's own text nodes are replaced even when the text is the same.
          setReady((r) => r && { ...r });
        }}
        onPaste={(e) => {
          e.preventDefault();
          const pasted = e.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n").replace(/\n+$/, "");
          insert(line ? pasted.replace(/\s*\n\s*/g, " ") : pasted);
        }}
        style={{ transformOrigin: "0 0", opacity: ready && shown ? 1 : 0, fontSynthesis: "none", minWidth: 2 }}
        className={`absolute left-0 top-0 ${editing ? "z-20 cursor-text select-text outline-1 outline-offset-2 outline-sky-500 outline-dashed" : ""}`}
      />
      {editing && (
        <span ref={gripRef} data-handle="move" title={moveLabel} style={{ transformOrigin: "0 0" }} className="absolute left-0 top-0 z-30 flex h-6 w-6 cursor-move touch-none items-center justify-center rounded-md border border-sky-500 bg-white text-sky-700 shadow">
          <Move className="h-3.5 w-3.5" />
        </span>
      )}
    </>
  );
}
