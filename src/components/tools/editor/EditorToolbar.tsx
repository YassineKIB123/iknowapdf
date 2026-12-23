"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  ArrowRight, Bold, Check, CheckSquare, ChevronDown, Circle, Copy, Dot, Eraser, Highlighter, Image as ImageIcon, Italic, Link as LinkIcon, Minus, PenLine, PenTool, Redo2, Search, Shapes, Square, Strikethrough,
  TextCursorInput, Trash2, Type, Underline, Undo2, X,
} from "lucide-react";
import type { EditStyle } from "@/lib/pdf/editor/lines";
import type { EditorSession } from "@/lib/pdf/editor/session";
import type { Translations } from "@/lib/i18n/translations";
import type { Annotation, Editor, FormMark, Shape, Tool } from "./useEditor";

type Labels = Translations["toolUi"]["edit"];

const COLORS = ["#000000", "#475569", "#dc2626", "#ea580c", "#fde047", "#16a34a", "#2563eb", "#7c3aed", "#ffffff"];
/** The fonts the editor can write with, by the font people know them as. */
const FONTS = [
  ["IKSans", "\u2248 Arial"],
  ["IKSerif", "\u2248 Times New Roman"],
  ["IKHumanist", "\u2248 Calibri"],
  ["IKBook", "\u2248 Cambria"],
  ["IKMono", "\u2248 Courier New"],
] as const;
const THICK = new Set(["rect", "ellipse", "line", "arrow", "strike", "underline", "freehand"]);
const PLAIN = new Set(["image", "signature", "link", "field"]);

/** Buttons leave the text selection on the page alone. */
const keepFocus = (e: React.PointerEvent | React.MouseEvent) => e.preventDefault();

function useOutsideClose(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && close();
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [open, close]);
  return ref;
}

interface MenuEntry<T> {
  id: T;
  label: string;
  icon: React.ReactNode;
}

function ToolButton<T extends string>({ label, icon, active, onClick, entries, chosen, onChoose, always }: {
  label: string;
  icon: React.ReactNode;
  active: boolean;
  onClick: () => void;
  entries?: MenuEntry<T>[];
  chosen?: T;
  onChoose?: (id: T) => void;
  /** The button acts by itself; only its arrow opens the menu. */
  always?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const close = React.useCallback(() => setOpen(false), []);
  const ref = useOutsideClose(open, close);
  const current = entries?.find((e) => e.id === chosen);
  return (
    <div ref={ref} className="relative flex items-stretch">
      <button
        type="button"
        aria-label={label}
        aria-pressed={active}
        title={label}
        onClick={() => {
          onClick();
          if (entries && !always) setOpen((o) => !o);
        }}
        className={`inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors sm:px-2.5 ${active ? "bg-sky-100 font-semibold text-sky-900 dark:bg-sky-900/60 dark:text-sky-100" : "text-sky-700 hover:bg-sky-50 dark:text-sky-300 dark:hover:bg-slate-800"}`}
      >
        {active && current ? current.icon : icon}
        <span className="hidden sm:inline">{label}</span>
        {entries && !always && <ChevronDown className="h-3 w-3 opacity-70" />}
      </button>
      {always && (
        <button type="button" aria-label={`${label}: ${entries?.map((e) => e.label).join(", ")}`} onClick={() => setOpen((o) => !o)} className="rounded-md px-1 text-sky-600 hover:bg-sky-50 dark:hover:bg-slate-800">
          <ChevronDown className="h-3 w-3" />
        </button>
      )}
      {open && entries && (
        <div role="menu" className="absolute start-0 top-full z-50 mt-1 w-52 rounded-lg border border-slate-200 bg-white py-1 text-xs shadow-xl dark:border-slate-700 dark:bg-slate-900">
          {entries.map((e) => (
            <button
              key={e.id}
              type="button"
              role="menuitem"
              onClick={() => {
                onChoose?.(e.id);
                setOpen(false);
              }}
              className="flex w-full items-center gap-2 px-3 py-2.5 text-start text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <span className="text-sky-600">{e.icon}</span>
              <span className="flex-1">{e.label}</span>
              {!always && chosen === e.id && <Check className="h-3.5 w-3.5 text-sky-600" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const icon = (Icon: React.ComponentType<{ className?: string }>) => <Icon className="h-4 w-4 text-sky-600 dark:text-sky-400" />;

export function EditorToolbar({ editor, labels, onTool, onFind }: { editor: Editor; labels: Labels; onTool: (tool: Tool) => void; onFind: () => void }) {
  const { tool } = editor;
  const forms: MenuEntry<FormMark>[] = [
    { id: "check", label: labels.check, icon: icon(Check) }, { id: "cross", label: labels.cross, icon: icon(X) }, { id: "dot", label: labels.dot, icon: icon(Dot) }, { id: "field", label: labels.textField, icon: icon(TextCursorInput) },
  ];
  const annotations: MenuEntry<Annotation>[] = [
    { id: "highlight", label: labels.highlight, icon: icon(Highlighter) }, { id: "strike", label: labels.strike, icon: icon(Strikethrough) }, { id: "underline", label: labels.underline, icon: icon(Underline) }, { id: "freehand", label: labels.freehand, icon: icon(PenLine) },
  ];
  const shapes: MenuEntry<Shape>[] = [
    { id: "rect", label: labels.rect, icon: icon(Square) }, { id: "ellipse", label: labels.ellipse, icon: icon(Circle) }, { id: "line", label: labels.line, icon: icon(Minus) }, { id: "arrow", label: labels.arrow, icon: icon(ArrowRight) },
  ];
  const use = (next: Tool) => () => onTool(next);
  return (
    <div className="flex flex-wrap items-center justify-center gap-0.5 rounded-lg border border-sky-300/90 bg-white p-0.5 shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <ToolButton
        label={labels.text} icon={icon(Type)} active={tool === "text"} onClick={use("text")} always
        entries={[{ id: "edit", label: labels.editText, icon: icon(Type) }, { id: "find", label: `${labels.findReplace} (Ctrl+F)`, icon: icon(Search) }]}
        onChoose={(id) => (id === "find" ? onFind() : onTool("text"))}
      />
      <ToolButton label={labels.links} icon={icon(LinkIcon)} active={tool === "links"} onClick={use("links")} />
      <ToolButton label={labels.forms} icon={icon(CheckSquare)} active={tool === "forms"} onClick={use("forms")} entries={forms} chosen={editor.formMark} onChoose={editor.setFormMark} />
      <ToolButton label={labels.images} icon={icon(ImageIcon)} active={tool === "images"} onClick={use("images")} />
      <ToolButton label={labels.sign} icon={icon(PenTool)} active={tool === "sign"} onClick={use("sign")} />
      <ToolButton label={labels.whiteout} icon={icon(Eraser)} active={tool === "whiteout"} onClick={use("whiteout")} />
      <ToolButton label={labels.annotate} icon={icon(Highlighter)} active={tool === "annotate"} onClick={use("annotate")} entries={annotations} chosen={editor.annotation} onChoose={editor.setAnnotation} />
      <ToolButton label={labels.shapes} icon={icon(Shapes)} active={tool === "shapes"} onClick={use("shapes")} entries={shapes} chosen={editor.shape} onChoose={editor.setShape} />
      <button type="button" onPointerDown={keepFocus} onClick={editor.undo} disabled={!editor.canUndo} title={`${labels.undo} (Ctrl+Z)`} aria-label={labels.undo} className="inline-flex min-h-9 items-center rounded-md px-2 text-sky-700 hover:bg-sky-50 disabled:opacity-35 dark:text-sky-300 dark:hover:bg-slate-800">
        <Undo2 className="h-4 w-4" />
      </button>
      <button type="button" onPointerDown={keepFocus} onClick={editor.redo} disabled={!editor.canRedo} title={`${labels.redo} (Ctrl+Y)`} aria-label={labels.redo} className="inline-flex min-h-9 items-center rounded-md px-2 text-sky-700 hover:bg-sky-50 disabled:opacity-35 dark:text-sky-300 dark:hover:bg-slate-800">
        <Redo2 className="h-4 w-4" />
      </button>
    </div>
  );
}

const small = "inline-flex h-8 min-w-8 items-center justify-center rounded-md px-1.5 text-sky-800 hover:bg-sky-100 disabled:opacity-35 dark:text-sky-200 dark:hover:bg-slate-800";
const input = "h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 outline-none focus:border-sky-500 dark:border-slate-600 dark:bg-slate-800 dark:text-white";

function Toggle({ on, label, onClick, children }: { on: boolean; label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={on} onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={onClick} className={`${small} ${on ? "bg-sky-200 dark:bg-sky-900" : ""}`}>
      {children}
    </button>
  );
}

function ColorPicker({ value, label, onPick }: { value: string; label: string; onPick: (color: string) => void }) {
  const [open, setOpen] = useState(false);
  const close = React.useCallback(() => setOpen(false), []);
  const ref = useOutsideClose(open, close);
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-label={label} title={label} onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={() => setOpen((o) => !o)} className={small}>
        <span style={{ backgroundColor: value }} className="h-4 w-4 rounded-full border border-slate-400" />
        <ChevronDown className="ms-0.5 h-3 w-3 opacity-70" />
      </button>
      {open && (
        <div className="absolute start-1/2 top-full z-50 mt-1 grid w-44 -translate-x-1/2 grid-cols-5 gap-1 rounded-lg border border-slate-200 bg-white p-2 shadow-xl rtl:translate-x-1/2 dark:border-slate-700 dark:bg-slate-900">
          {COLORS.map((color) => (
            <button
              key={color} type="button" aria-label={color} onPointerDown={keepFocus} onMouseDown={keepFocus}
              onClick={() => {
                onPick(color);
                setOpen(false);
              }}
              className="flex h-7 w-7 items-center justify-center"
            >
              <span style={{ backgroundColor: color }} className={`h-6 w-6 rounded-full border border-slate-300 ${value.toLowerCase() === color ? "ring-2 ring-sky-500" : ""}`} />
            </button>
          ))}
          <input type="color" aria-label={label} value={value} onChange={(e) => onPick(e.target.value)} className="h-7 w-7 cursor-pointer border-0 bg-transparent p-0" />
        </div>
      )}
    </div>
  );
}

/** A number that is taken over when it makes sense, not on every half-typed digit. */
function NumberInput({ value, min, max, label, onSet }: { value: number; min: number; max: number; label: string; onSet: (value: number) => void }) {
  const shown = String(Math.round(value * 10) / 10);
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <input
      type="text" inputMode="decimal" aria-label={label} title={label} value={typed ?? shown}
      onChange={(e) => {
        setTyped(e.target.value);
        const next = Number(e.target.value.replace(",", "."));
        if (next >= min && next <= max) onSet(next);
      }}
      onBlur={() => setTyped(null)}
      onKeyDown={(e) => {
        const step = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        setTyped(null);
        onSet(Math.max(min, Math.min(max, value + step)));
      }}
      className={`${input} w-12 text-center`}
    />
  );
}

/** Settings of what is selected, or how the current tool works. */
export function FormatBar({ editor, session, labels }: { editor: Editor; session: EditorSession; labels: Labels }) {
  const { target, style, tool } = editor;
  const [linking, setLinking] = useState(false);
  const linkRef = useRef<HTMLInputElement>(null);
  const id = target?.line?.id ?? target?.object?.id ?? "";
  const [lastId, setLastId] = useState(id);
  if (lastId !== id) {
    setLastId(id);
    setLinking(false);
  }
  const item = target?.object && target.object.kind !== "text" ? target.object : null;
  const asksLink = target !== null && (item?.kind === "link" || linking || (tool === "links" && target.runs !== null));

  useEffect(() => {
    if (asksLink) linkRef.current?.focus({ preventScroll: true });
  }, [asksLink, id]);

  const bar = "flex min-h-11 w-full flex-wrap items-center justify-center gap-1 px-2 py-1 text-xs";
  if (!target) {
    const hint = tool === "links" ? labels.hintLink : tool === "forms" ? (editor.formMark === "field" ? labels.hintField : labels.hintMark) : tool === "whiteout" || tool === "annotate" || tool === "shapes" ? labels.hintDraw : labels.hintText;
    return <p className={`${bar} text-center text-slate-600 dark:text-slate-300`}>{hint}</p>;
  }
  const original = target.line?.runs ?? [];
  const set = (patch: Partial<EditStyle>, key = "") => editor.format((s) => ({ ...s, ...patch }), key);
  const look = (patch: Partial<Pick<EditStyle, "bold" | "italic">>) => editor.format((s) => session.withLook(s, patch, original));
  const ownFont = original[0]?.style.font || style?.font || "";

  return (
    <div className={bar}>
      {target.runs && style && tool !== "links" && (
        <>
          <select
            aria-label={labels.font} title={labels.font} value={style.font ? "own" : style.family}
            onChange={(e) => (e.target.value === "own" ? editor.format((s) => ({ ...s, font: ownFont, family: original[0]?.style.family ?? s.family })) : set({ font: "", family: e.target.value }))}
            className={`${input} max-w-36`}
          >
            {ownFont && <option value="own">{labels.originalFont}</option>}
            {FONTS.map(([family, name]) => <option key={family} value={family}>{name}</option>)}
            {!style.font && !FONTS.some(([f]) => f === style.family) && <option value={style.family}>{style.family}</option>}
          </select>
          <NumberInput label={labels.size} value={style.size} min={2} max={400} onSet={(size) => set({ size }, `size ${id}`)} />
          <Toggle on={style.bold} label={`${labels.bold} (Ctrl+B)`} onClick={() => look({ bold: !style.bold })}><Bold className="h-4 w-4" /></Toggle>
          <Toggle on={style.italic} label={`${labels.italic} (Ctrl+I)`} onClick={() => look({ italic: !style.italic })}><Italic className="h-4 w-4" /></Toggle>
          <Toggle on={style.underline} label={`${labels.underline} (Ctrl+U)`} onClick={() => set({ underline: !style.underline })}><Underline className="h-4 w-4" /></Toggle>
          <Toggle on={style.strike} label={labels.strike} onClick={() => set({ strike: !style.strike })}><Strikethrough className="h-4 w-4" /></Toggle>
          <ColorPicker value={style.color} label={labels.color} onPick={(color) => set({ color }, `color ${id}`)} />
          <Toggle on={Boolean(target.url) || linking} label={labels.linkAddress} onClick={() => setLinking((v) => !v)}><LinkIcon className="h-4 w-4" /></Toggle>
        </>
      )}
      {item && !PLAIN.has(item.kind) && <ColorPicker value={item.color} label={labels.color} onPick={(color) => editor.setLook({ color })} />}
      {item && THICK.has(item.kind) && (
        <input type="range" min={0.5} max={12} step={0.5} value={item.thickness} aria-label={labels.thickness} title={labels.thickness} onChange={(e) => editor.setLook({ thickness: Number(e.target.value) })} className="w-28 accent-sky-600" />
      )}
      {asksLink && (
        <input
          ref={linkRef} type="text" inputMode="url" autoComplete="off" spellCheck={false} value={target.url} placeholder="https://" aria-label={labels.linkAddress} title={labels.linkAddress} dir="ltr"
          onChange={(e) => editor.setUrl(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && (setLinking(false), tool === "links" && editor.select(null))}
          className={`${input} w-56 max-w-full`}
        />
      )}
      {!target.line?.angle && (
        <Toggle on={false} label={`${labels.duplicate} (Ctrl+D)`} onClick={editor.duplicate}><Copy className="h-4 w-4" /></Toggle>
      )}
      <button type="button" aria-label={labels.remove} title={labels.remove} onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={editor.remove} className={`${small} text-red-600 hover:bg-red-50 dark:text-red-400`}>
        <Trash2 className="h-4 w-4" />
      </button>
    </div>
  );
}
