"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Loader2, X, ZoomIn, ZoomOut } from "lucide-react";
import { ToolSuccessAlert } from "@/components/common/ToolSuccessAlert";
import { SignatureDialog } from "@/components/tools/SignatureDialog";
import { useLanguage } from "@/context/LanguageContext";
import { fileToPicture, type PlacedPicture } from "@/lib/image/signature";
import type { FormField } from "@/lib/pdf/editor/fields";
import type { EditorPage } from "@/lib/pdf/editor/lines";
import type { EditorSession, SavedPdf } from "@/lib/pdf/editor/session";
import { downloadBlob } from "@/lib/pdf/pdf-utils";
import { EditorToolbar, FormatBar } from "./EditorToolbar";
import { FindBar, spotsOn, useFind } from "./FindBar";
import { PageStage } from "./PageStage";
import { newItem, pictureBox, type Point } from "./placing";
import { newId, useEditor, type Tool } from "./useEditor";

/** Pixels per point at 100 %. */
const FULL = 96 / 72;
const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const COMFORTABLE = 1.1;

interface OpenPage {
  page: EditorPage;
  fields: FormField[];
}

export function PdfEditor({ session, onClose }: { session: EditorSession; onClose: () => void }) {
  const { t } = useLanguage();
  const labels = t.toolUi.edit;
  const editor = useEditor(session);
  const { target, tool, setTool, select, undo, redo, duplicate, remove, move, format, addObjects, changed, doc } = editor;
  const [number, setNumber] = useState(1);
  const [open, setOpen] = useState<OpenPage | null>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  const [room, setRoom] = useState(0);
  const [finding, setFinding] = useState(false);
  const [signing, setSigning] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [saved, setSaved] = useState<(SavedPdf & { name: string; doc: typeof doc }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLInputElement>(null);
  const find = useFind(session, editor, finding);

  const showPage = useCallback((next: number) => {
    const page = Math.max(1, Math.min(session.count, next));
    if (!session.show(page)) return;
    setNumber(page);
    select(null);
    viewRef.current?.scrollTo({ top: 0 });
  }, [session, select]);

  useEffect(() => {
    let live = true;
    Promise.all([session.page(number), session.fieldsOn(number)]).then(
      ([page, fields]) => live && (setOpen({ page, fields }), setError(null)),
      () => live && setError(labels.pageFailed)
    );
    return () => {
      live = false;
    };
  }, [session, number, labels.pageFailed]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const observer = new ResizeObserver(() => setRoom(view.clientWidth));
    observer.observe(view);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!changed || saved?.doc === doc) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changed, saved, doc]);

  const page = open?.page.number === number ? open.page : null;
  const fit = open && room ? Math.min(COMFORTABLE, (room - 24) / (open.page.width * FULL)) : COMFORTABLE;
  const scale = zoom ?? fit;
  const unit = scale * FULL;
  const zoomTo = (step: 1 | -1) => setZoom((step > 0 ? ZOOMS.find((z) => z > scale * 1.02) : [...ZOOMS].reverse().find((z) => z < scale * 0.98)) ?? scale);

  /** The middle of the part of the page that is on screen. */
  const visibleMiddle = (): Point => {
    const view = viewRef.current?.getBoundingClientRect();
    const sheet = viewRef.current?.querySelector('[data-testid="editor-page"]')?.getBoundingClientRect();
    if (!view || !sheet) return [100, 100];
    const middle = (a: number, b: number, c: number, d: number) => (Math.max(a, c) + Math.min(b, d)) / 2;
    return [(middle(view.left, view.right, sheet.left, sheet.right) - sheet.left) / unit, (middle(view.top, view.bottom, sheet.top, sheet.bottom) - sheet.top) / unit];
  };
  const placePicture = (kind: "image" | "signature", picture: PlacedPicture) => {
    if (!page) return;
    const box = pictureBox(page, visibleMiddle(), picture.width, picture.height, kind === "image" ? 0.5 : 0.3);
    addObjects([{ ...newItem(newId(), page.number, kind, { color: "#000000", thickness: 1 }, box), src: picture.src }]);
  };

  const useTool = (next: Tool) => {
    // Pictures and signatures are placed once; after that the page can be edited again.
    if (next === "images") {
      setTool("text");
      imageRef.current?.click();
    } else if (next === "sign") {
      setTool("text");
      setSigning(true);
    } else if (next !== tool) {
      select(null);
      setTool(next);
    }
  };

  const pickImage = async (file: File | undefined) => {
    if (!file) return;
    try {
      placePicture("image", await fileToPicture(file));
      setError(null);
    } catch {
      setError(labels.badPicture);
    }
  };

  const save = async () => {
    setSaving(t.common.processing);
    setError(null);
    setSaved(null);
    try {
      const result = await session.save(doc, (done, total) => total > 3 && setSaving(`${t.common.processing} ${done + 1} / ${total}`));
      const name = `edited_${session.file.name}`;
      downloadBlob(result.bytes, name);
      setSaved({ ...result, name, doc });
    } catch (reason) {
      setError(`${labels.saveFailed}${reason instanceof Error && reason.message ? ` ${reason.message}` : ""}`);
    } finally {
      setSaving(null);
    }
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  useEffect(() => {
    keys.current = (e) => {
      if (signing) return;
      const element = e.target as HTMLElement;
      const typing = element.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName);
      const inText = element.isContentEditable;
      const command = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const run = (action: () => void) => {
        e.preventDefault();
        action();
      };
      if (command && !e.altKey) {
        // Undo in a form field or the find box belongs to the browser.
        if (key === "z" && (inText || !typing)) run(e.shiftKey ? redo : undo);
        else if (key === "y" && (inText || !typing)) run(redo);
        else if (key === "f") run(() => setFinding(true));
        else if (key === "s" && changed) run(() => void save());
        else if (key === "d" && target && (inText || !typing)) run(duplicate);
        else if (inText && target?.runs && (key === "b" || key === "i")) {
          const look = key === "b" ? "bold" : "italic";
          const on = !editor.style?.[look];
          run(() => format((s) => session.withLook(s, { [look]: on }, target.line?.runs)));
        } else if (inText && key === "u") run(() => format((s) => ({ ...s, underline: !editor.style?.underline })));
        return;
      }
      if (e.key === "Escape" && target) run(() => select(null));
      else if (typing || !target) return;
      else if (e.key === "Delete" || e.key === "Backspace") run(remove);
      else if (e.key.startsWith("Arrow")) {
        const step = e.shiftKey ? 10 : 1;
        run(() => move(e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0, e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0, "nudge"));
      }
    };
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);

  const onPageError = useCallback(() => setError(labels.pageFailed), [labels.pageFailed]);
  const side = "rounded p-2 text-sky-800 hover:bg-sky-50 disabled:opacity-30 dark:text-sky-200 dark:hover:bg-slate-800";

  return (
    <div className="space-y-3">
      <div className="flex h-[calc(100dvh-6rem)] min-h-[34rem] flex-col max-sm:-mx-4 overflow-hidden rounded-2xl border border-slate-300 bg-[#e8eaed] dark:border-slate-800 dark:bg-slate-950">
        <div className="z-40 flex w-full flex-col items-center border-b border-slate-200 bg-white pt-2 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <EditorToolbar editor={editor} labels={labels} onTool={useTool} onFind={() => setFinding((v) => !v)} />
          <FormatBar editor={editor} session={session} labels={labels} />
          {finding && <FindBar find={find} editor={editor} session={session} labels={labels} page={number} onShow={showPage} onClose={() => setFinding(false)} />}
        </div>

        {page?.picture && <p className="border-b border-amber-200 bg-amber-50 px-3 py-2 text-center text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">{labels.scanNote}</p>}

        <div ref={viewRef} className="flex flex-1 overflow-auto p-3" onClick={(e) => e.target === e.currentTarget && select(null)}>
          {page ? (
            <PageStage key={number} session={session} editor={editor} page={page} fields={open!.fields} unit={unit} found={finding ? spotsOn(number, find, session, doc) : []} labels={labels} onError={onPageError} />
          ) : (
            <Loader2 className="m-auto h-7 w-7 animate-spin text-sky-600" />
          )}
        </div>

        <div className="z-30 flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 border-t border-slate-200 bg-white px-2 py-2 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
          <div className="flex items-center" dir="ltr">
            <button type="button" onClick={() => zoomTo(-1)} disabled={scale <= ZOOMS[0]} aria-label={labels.zoomOut} title={labels.zoomOut} className={side}><ZoomOut className="h-4 w-4" /></button>
            <button type="button" onClick={() => setZoom(null)} className="w-11 text-center font-mono text-[11px] font-bold tabular-nums">{Math.round(scale * 100)}%</button>
            <button type="button" onClick={() => zoomTo(1)} disabled={scale >= ZOOMS[ZOOMS.length - 1]} aria-label={labels.zoomIn} title={labels.zoomIn} className={side}><ZoomIn className="h-4 w-4" /></button>
          </div>
          {session.count > 1 && (
            <div className="flex items-center" dir="ltr">
              <button type="button" onClick={() => showPage(number - 1)} disabled={number <= 1} aria-label={labels.previousPage} title={labels.previousPage} className={side}><ChevronLeft className="h-4 w-4" /></button>
              <span className="min-w-12 text-center font-mono text-[11px] font-bold tabular-nums">{number}/{session.count}</span>
              <button type="button" onClick={() => showPage(number + 1)} disabled={number >= session.count} aria-label={labels.nextPage} title={labels.nextPage} className={side}><ChevronRight className="h-4 w-4" /></button>
            </div>
          )}
          <button type="button" onClick={save} disabled={saving !== null || !page || !changed} className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg bg-emerald-700 px-5 text-sm font-bold text-white shadow-sm hover:bg-emerald-800 disabled:cursor-default disabled:opacity-50">
            {saving !== null && <Loader2 className="h-4 w-4 animate-spin" />}
            {saving ?? labels.apply}
          </button>
          <button type="button" onClick={() => (!changed || saved?.doc === doc || window.confirm(labels.closeConfirm)) && onClose()} aria-label={labels.closePdf} title={labels.closePdf} className="rounded p-2 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-slate-800"><X className="h-4 w-4" /></button>
        </div>
      </div>

      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">{error}</p>}
      {saved && (
        <div className="space-y-2">
          <ToolSuccessAlert message={labels.saved.replace("{name}", saved.name)} />
          {saved.covered.length > 0 && <p className="text-xs text-amber-800 dark:text-amber-300">{labels.coveredNote.replace("{pages}", saved.covered.join(", "))}</p>}
          {saved.failed.length > 0 && <p className="text-xs text-amber-800 dark:text-amber-300">{labels.fieldNote.replace("{names}", saved.failed.join(", "))}</p>}
          {saved.signed && <p className="text-xs text-amber-800 dark:text-amber-300">{labels.signedNote}</p>}
          <button type="button" onClick={() => downloadBlob(saved.bytes, saved.name)} className="inline-flex items-center gap-1.5 rounded-lg bg-sky-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-sky-800">
            <Download className="h-3.5 w-3.5" />
            {labels.download}
          </button>
        </div>
      )}

      <input
        ref={imageRef} type="file" accept="image/*,.heic,.heif" className="hidden" aria-label={labels.images}
        onChange={(e) => {
          void pickImage(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {signing && (
        <SignatureDialog
          onClose={() => setSigning(false)}
          onDone={(picture) => {
            setSigning(false);
            placePicture("signature", picture);
          }}
        />
      )}
    </div>
  );
}
