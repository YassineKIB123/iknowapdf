"use client";

import { useCallback, useMemo, useState } from "react";
import type { EditLine, EditRun, EditStyle } from "@/lib/pdf/editor/lines";
import { textOf } from "@/lib/pdf/editor/lines";
import type { EditItem, EditObject, EditText, ItemKind, LineChange } from "@/lib/pdf/editor/objects";
import { restyle, startsRtl, styleAt } from "@/lib/pdf/editor/runs";
import { EMPTY_DOC, isUnchanged, type EditorDoc, type EditorSession } from "@/lib/pdf/editor/session";
import type { CaretPlace, TextRange } from "./LineBox";

export type Tool = "text" | "links" | "forms" | "images" | "sign" | "whiteout" | "annotate" | "shapes";
export type FormMark = "check" | "cross" | "dot" | "field";
export type Annotation = "highlight" | "strike" | "underline" | "freehand";
export type Shape = "rect" | "ellipse" | "line" | "arrow";

export interface Selected {
  kind: "line" | "object";
  id: string;
  caret?: CaretPlace;
}

interface History {
  past: EditorDoc[];
  doc: EditorDoc;
  future: EditorDoc[];
  /** Steps with the same key that follow quickly are one step for undo. */
  key: string;
  time: number;
}

const START: History = { past: [], doc: EMPTY_DOC, future: [], key: "", time: 0 };
const STEPS = 200;
const MERGE = 1500;

/** Colour and line width per kind of item; the last choice is used for the next one. */
export type ItemLook = Pick<EditItem, "color" | "thickness">;
const RED: ItemLook = { color: "#dc2626", thickness: 2 };
const INK: ItemLook = { color: "#111827", thickness: 1 };
const LOOKS: Partial<Record<ItemKind, ItemLook>> = { highlight: { color: "#fde047", thickness: 1 }, strike: { ...RED, thickness: 1 }, underline: { ...RED, thickness: 1 }, check: INK, cross: INK, dot: INK, field: INK };

let serial = 0;
export const newId = () => `o${++serial}`;

const lineNow = (doc: EditorDoc, line: EditLine): LineChange => doc.changes[line.id] ?? { runs: line.runs, x: line.x, y: line.y };

/** Everything that can be done to the document, with undo. */
export function useEditor(session: EditorSession) {
  const [history, setHistory] = useState<History>(START);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [range, setRange] = useState<TextRange>({ from: 0, to: 0 });
  /** New text nobody has typed in yet: it isn't part of the document. */
  const [draft, setDraft] = useState<EditText | null>(null);
  const [tool, setTool] = useState<Tool>("text");
  const [formMark, setFormMark] = useState<FormMark>("check");
  const [annotation, setAnnotation] = useState<Annotation>("highlight");
  const [shape, setShape] = useState<Shape>("rect");
  const [looks, setLooks] = useState(LOOKS);
  const { doc } = history;

  const change = useCallback((make: (doc: EditorDoc) => EditorDoc, key = "") => {
    const time = Date.now();
    setHistory((h) => {
      const next = make(h.doc);
      if (next === h.doc) return h;
      const merge = key !== "" && key === h.key && time - h.time < MERGE;
      return { past: merge ? h.past : [...h.past.slice(-STEPS), h.doc], doc: next, future: [], key, time };
    });
  }, []);

  const undo = useCallback(() => setHistory((h) => (h.past.length ? { past: h.past.slice(0, -1), doc: h.past[h.past.length - 1], future: [h.doc, ...h.future], key: "", time: 0 } : h)), []);
  const redo = useCallback(() => setHistory((h) => (h.future.length ? { past: [...h.past, h.doc], doc: h.future[0], future: h.future.slice(1), key: "", time: 0 } : h)), []);

  const setLine = useCallback((line: EditLine, patch: Partial<LineChange>, key = "") => {
    change((d) => {
      const next = { ...lineNow(d, line), ...patch };
      const changes = { ...d.changes };
      if (isUnchanged(line, next)) delete changes[line.id];
      else changes[line.id] = next;
      return { ...d, changes };
    }, key);
  }, [change]);

  const setObject = useCallback((id: string, patch: Partial<EditItem> | Partial<EditText>, key = "") => {
    change((d) => ({ ...d, objects: d.objects.map((o) => (o.id === id ? ({ ...o, ...patch } as EditObject) : o)) }), key);
  }, [change]);

  const lineById = useCallback((id: string): EditLine | null => session.knownText(parseInt(id, 10))?.find((l) => l.id === id) ?? null, [session]);

  const select = useCallback((next: Selected | null) => {
    setSelected(next);
    setRange({ from: 0, to: 0 });
    setDraft((d) => (d && next?.id === d.id ? d : null));
    // Text that was emptied and left behind is gone.
    setHistory((h) => {
      const left = h.doc.objects.filter((o) => o.kind !== "text" || o.id === next?.id || textOf(o.runs).trim());
      return left.length === h.doc.objects.length ? h : { ...h, doc: { ...h.doc, objects: left } };
    });
  }, []);

  const addObjects = useCallback((objects: EditObject[]) => {
    if (!objects.length) return;
    change((d) => ({ ...d, objects: [...d.objects, ...objects] }));
    setDraft(null);
    setSelected({ kind: "object", id: objects[objects.length - 1].id });
    setRange({ from: 0, to: 0 });
  }, [change]);

  const startText = useCallback((text: EditText) => {
    select(null);
    setDraft(text);
    setSelected({ kind: "object", id: text.id });
  }, [select]);

  /** What is selected, as it is now. Undo may have taken it away. */
  const target = useMemo(() => {
    if (!selected) return null;
    if (selected.kind === "line") {
      const line = lineById(selected.id);
      if (!line) return null;
      const now = lineNow(doc, line);
      return now.deleted ? null : { line, runs: now.runs, url: now.url ?? line.url ?? "", object: null };
    }
    const object = draft?.id === selected.id ? draft : doc.objects.find((o) => o.id === selected.id);
    return object ? { line: null, object, runs: object.kind === "text" ? object.runs : null, url: object.url ?? "" } : null;
  }, [selected, lineById, doc, draft]);

  const type = useCallback((runs: EditRun[], next: TextRange) => {
    if (!target) return;
    setRange(next);
    if (target.line) return setLine(target.line, { runs }, `type ${target.line.id}`);
    const { object } = target;
    if (object?.kind !== "text") return;
    const text = textOf(runs);
    const patch = { runs, rtl: /\p{L}/u.test(text) ? startsRtl(text) : object.rtl };
    if (draft?.id === object.id) {
      setDraft(null);
      change((d) => ({ ...d, objects: [...d.objects, { ...object, ...patch }] }), `type ${object.id}`);
    } else setObject(object.id, patch, `type ${object.id}`);
  }, [target, draft, setLine, setObject, change]);

  /** Changes the look of the selected letters, or of the whole text when none are. */
  const format = useCallback((make: (style: EditStyle) => EditStyle, key = "") => {
    if (!target?.runs) return;
    const all = range.from === range.to;
    const runs = restyle(target.runs, all ? 0 : range.from, all ? Infinity : range.to, make);
    if (target.line) setLine(target.line, { runs }, key);
    else if (draft?.id === target.object.id) setDraft({ ...draft, runs });
    else setObject(target.object.id, { runs }, key);
  }, [target, range, draft, setLine, setObject]);

  const lookOf = useCallback((kind: ItemKind): ItemLook => looks[kind] ?? RED, [looks]);

  const setLook = useCallback((look: Partial<ItemLook>) => {
    const object = target?.object;
    if (!object || object.kind === "text") return;
    if (object.kind !== "whiteout") setLooks((all) => ({ ...all, [object.kind]: { ...(all[object.kind] ?? RED), ...look } }));
    setObject(object.id, look, `look ${object.id}`);
  }, [target, setObject]);

  const setUrl = useCallback((url: string) => {
    if (target?.line) setLine(target.line, { url }, `url ${target.line.id}`);
    else if (target?.object && draft?.id === target.object.id) setDraft({ ...draft, url });
    else if (target?.object) setObject(target.object.id, { url }, `url ${target.object.id}`);
  }, [target, draft, setLine, setObject]);

  const remove = useCallback(() => {
    if (!target) return;
    if (target.line) setLine(target.line, { deleted: true });
    else change((d) => ({ ...d, objects: d.objects.filter((o) => o.id !== target.object.id) }));
    select(null);
  }, [target, setLine, change, select]);

  const duplicate = useCallback(() => {
    if (!target) return;
    const shift = 12;
    const id = newId();
    if (target.line) {
      const now = lineNow(doc, target.line);
      const { line } = target;
      if (line.angle) return;
      const copy: EditText = { id, kind: "text", page: line.page, x: (line.rtl ? now.x + line.width : now.x) + shift, y: now.y + shift, runs: now.runs, rtl: line.rtl, url: target.url || undefined };
      addObjects([copy]);
    } else if (draft?.id !== target.object.id) addObjects([{ ...target.object, id, x: target.object.x + shift, y: target.object.y + shift }]);
  }, [target, doc, draft, addObjects]);

  /** Moves the selection by points on the page. */
  const move = useCallback((dx: number, dy: number, key = "") => {
    if (!target || (!dx && !dy)) return;
    if (target.line) {
      const now = lineNow(doc, target.line);
      const a = (target.line.angle * Math.PI) / 180;
      setLine(target.line, { x: now.x + dx * Math.cos(a) + dy * Math.sin(a), y: now.y - dx * Math.sin(a) + dy * Math.cos(a) }, key);
    } else if (draft?.id === target.object.id) setDraft({ ...draft, x: draft.x + dx, y: draft.y + dy });
    else setObject(target.object.id, { x: target.object.x + dx, y: target.object.y + dy }, key);
  }, [target, doc, draft, setLine, setObject]);

  const setValue = useCallback((name: string, value: string, typed: boolean) => {
    change((d) => {
      const values = { ...d.values };
      if (value === session.initialValue(name)) delete values[name];
      else values[name] = value;
      return { ...d, values };
    }, typed ? `field ${name}` : "");
  }, [change, session]);

  const style = target?.runs?.length ? styleAt(target.runs, range.to > range.from ? range.from + 1 : range.from) : null;
  const changed = doc !== EMPTY_DOC && (Object.keys(doc.changes).length > 0 || doc.objects.length > 0 || Object.keys(doc.values).length > 0);

  return {
    doc, draft, selected, target, range, style, changed,
    canUndo: history.past.length > 0, canRedo: history.future.length > 0,
    tool, setTool, formMark, setFormMark, annotation, setAnnotation, shape, setShape,
    change, undo, redo, select, setRange, setLine, setObject, addObjects, startText, type, format, lookOf, setLook, setUrl, remove, duplicate, move, setValue, lineById,
  };
}

export type Editor = ReturnType<typeof useEditor>;
