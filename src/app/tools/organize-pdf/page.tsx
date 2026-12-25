"use client";

import React, { useEffect, useRef, useState } from "react";
import { ArrowDownUp, ArrowLeft, ArrowRight, CheckSquare, Copy, Download, FileOutput, FilePlus2, Loader2, Plus, RefreshCw, RotateCw, Square, Trash2, Undo2 } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { ToolSuccessAlert } from "@/components/common/ToolSuccessAlert";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { ToolLayout } from "@/components/tools/ToolLayout";
import { ErrorNote, FileHeader, messageOf, pages as pagesOf, Workspace, inputClass } from "@/components/tools/parts";
import { PICTURE_ACCEPT, pickerTypes } from "@/lib/file-types";
import type { Sheet } from "@/lib/pdf/organize-pdf";
import { downloadBlob, ensureUnlockedPdf, loadPdfJs, openPdfForEditing, parsePageRangeString, PDFJS_DOC_OPTIONS } from "@/lib/pdf/pdf-utils";
import { canvasBlob } from "@/lib/background";

interface Source {
  name: string;
  bytes: Uint8Array;
}

let serial = 0;

/** Moves the chosen sheets, in their order, so that they come before (or after) the one they are dropped on. */
function moveTo(sheets: Sheet[], moving: Set<number>, target: number): Sheet[] {
  const at = sheets.findIndex((sheet) => sheet.id === target);
  if (at < 0 || moving.has(target)) return sheets;
  const first = sheets.findIndex((sheet) => moving.has(sheet.id));
  const rest = sheets.filter((sheet) => !moving.has(sheet.id));
  const to = rest.findIndex((sheet) => sheet.id === target) + (first < at ? 1 : 0);
  return [...rest.slice(0, to), ...sheets.filter((sheet) => moving.has(sheet.id)), ...rest.slice(to)];
}

export default function OrganizePdfPage() {
  const [sources, setSources] = useState<Source[]>([]);
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [past, setPast] = useState<Sheet[][]>([]);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  /** Small pictures of the pages: "file-page" to an object URL. */
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [range, setRange] = useState("");
  const adding = useRef<HTMLInputElement>(null);
  const urls = useRef<string[]>([]);
  /** Changes when the file is closed: pictures that are still being drawn are no longer wanted. */
  const session = useRef(0);

  useEffect(
    () => () => {
      session.current = -1;
      urls.current.forEach((url) => URL.revokeObjectURL(url));
    },
    []
  );

  const drawPages = async (pdf: PDFDocumentProxy, source: number, wanted: number) => {
    const canvas = document.createElement("canvas");
    try {
      let batch: Record<string, string> = {};
      for (let i = 1; i <= pdf.numPages && session.current === wanted; i++) {
        const page = await pdf.getPage(i);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: 300 / Math.max(base.width, base.height) });
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        await page.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport }).promise.catch(() => {});
        const blob = await canvasBlob(canvas, "image/jpeg", 0.75);
        page.cleanup();
        if (!blob || session.current !== wanted) continue;
        const url = URL.createObjectURL(blob);
        urls.current.push(url);
        batch[`${source}-${i - 1}`] = url;
        if (i <= 12 || i % 12 === 0 || i === pdf.numPages) {
          const ready = batch;
          batch = {};
          setThumbs((all) => ({ ...all, ...ready }));
        }
      }
    } finally {
      canvas.width = canvas.height = 0;
      void pdf.loadingTask.destroy();
    }
  };

  const change = (next: Sheet[]) => {
    setPast((all) => [...all.slice(-49), sheets]);
    setSheets(next);
    setDone(null);
    setError(null);
  };

  /** New pages go after the last chosen page, or to the end. */
  const insertAt = () => {
    const last = sheets.reduce((at, sheet, i) => (chosen.has(sheet.id) ? i : at), -1);
    return last < 0 ? sheets.length : last + 1;
  };

  const addFiles = async (files: File[]) => {
    if (!files.length) return;
    setBusy("Opening…");
    setError(null);
    setDone(null);
    const at = insertAt();
    const added: Sheet[] = [];
    const opened: Source[] = [];
    const wanted = session.current;
    try {
      const pdfjs = await loadPdfJs();
      for (const file of files) {
        let data: ArrayBuffer | Uint8Array;
        if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) data = await (await ensureUnlockedPdf(file)).arrayBuffer();
        else {
          const { imagesToPDF } = await import("@/lib/pdf/images-to-pdf");
          data = await imagesToPDF([file], { orientation: "auto", margin: 0, pageSize: "A4" });
        }
        const { bytes, doc } = await openPdfForEditing(data, file.name);
        const source = sources.length + opened.length;
        opened.push({ name: file.name, bytes });
        for (let index = 0; index < doc.getPageCount(); index++) added.push({ id: ++serial, from: { source, index }, turn: 0 });
        const pdf: PDFDocumentProxy = await pdfjs.getDocument({ data: bytes.slice(), ...PDFJS_DOC_OPTIONS }).promise;
        void drawPages(pdf, source, wanted).catch(() => {});
      }
    } catch (reason) {
      setError(messageOf(reason, "This file couldn't be opened."));
    } finally {
      setBusy(null);
    }
    if (!added.length) return;
    setSources((all) => [...all, ...opened]);
    const next = [...sheets.slice(0, at), ...added, ...sheets.slice(at)];
    if (sheets.length) setPast((all) => [...all.slice(-49), sheets]);
    setSheets(next);
  };

  const close = () => {
    session.current++;
    urls.current.forEach((url) => URL.revokeObjectURL(url));
    urls.current = [];
    setSources([]);
    setSheets([]);
    setPast([]);
    setChosen(new Set());
    setThumbs({});
    setRange("");
    setError(null);
    setDone(null);
  };

  const undo = () => {
    const last = past[past.length - 1];
    if (!last) return;
    setSheets(last);
    setPast(past.slice(0, -1));
    setDone(null);
    setError(null);
  };
  const undoRef = useRef(undo);
  useEffect(() => {
    undoRef.current = undo;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== "z" || (e.target as HTMLElement).matches?.("input, textarea")) return;
      e.preventDefault();
      undoRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const turnOf = (sheet: Sheet): Sheet => ({ ...sheet, turn: ((sheet.turn + 90) % 360) as Sheet["turn"] });
  const remove = (ids: Set<number>) => {
    if (ids.size >= sheets.length) {
      setError("A PDF needs at least one page. Keep at least one page.");
      return;
    }
    change(sheets.filter((sheet) => !ids.has(sheet.id)));
    setChosen((all) => new Set([...all].filter((id) => !ids.has(id))));
  };
  const duplicate = (ids: Set<number>) => change(sheets.flatMap((sheet) => (ids.has(sheet.id) ? [sheet, { ...sheet, id: ++serial }] : [sheet])));
  const addBlank = () => {
    const at = insertAt();
    change([...sheets.slice(0, at), { id: ++serial, turn: 0 }, ...sheets.slice(at)]);
  };
  const toggle = (id: number) =>
    setChosen((all) => {
      const next = new Set(all);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const step = (at: number, by: 1 | -1) => {
    const next = [...sheets];
    [next[at], next[at + by]] = [next[at + by], next[at]];
    change(next);
  };
  const chooseRange = () => {
    if (!range.trim()) return;
    try {
      setChosen(new Set(parsePageRangeString(range, sheets.length).map((index) => sheets[index].id)));
      setError(null);
    } catch (reason) {
      setError(messageOf(reason, "Check the page numbers."));
    }
  };

  const save = async (list: Sheet[], suffix: string, verb: string) => {
    setBusy("Building PDF…");
    setError(null);
    setDone(null);
    try {
      const { buildFromSheets } = await import("@/lib/pdf/organize-pdf");
      const bytes = await buildFromSheets(list, sources.map((source) => source.bytes));
      const name = `${sources[0].name.replace(/\.[^.]+$/, "")}_${suffix}.pdf`;
      downloadBlob(bytes, name);
      setDone(`${verb} "${name}" with ${pagesOf(list.length)}.`);
    } catch (reason) {
      setError(messageOf(reason, "The PDF couldn't be saved."));
    } finally {
      setBusy(null);
    }
  };

  const some = chosen.size > 0;
  const btn =
    "inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800";
  const iconBtn =
    "rounded-lg p-1 text-slate-500 sm:p-1.5 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-30 dark:hover:bg-slate-800 dark:hover:text-white";

  return (
    <ToolLayout
      toolId="organizePdf"
      title="Organize PDF Pages"
      description="Reorder, rotate, duplicate and delete PDF pages, add blank pages or pages from other files, or pull pages out into a new PDF. Everything runs in your browser."
      faqs={[
        {
          question: "How do I change the order of pages in a PDF?",
          answer:
            "Upload the PDF, then drag a page to its new position. Select several pages first to move them together. On a phone, use the left and right arrows under each page. Click Save PDF to download the file in the new order.",
        },
        {
          question: "Can I add pages from another PDF, or a picture?",
          answer:
            "Yes. Click Add pages and choose PDFs or pictures. They are inserted after the last selected page, or at the end when nothing is selected. Blank page adds an empty page the same way.",
        },
        {
          question: "Can I delete pages from a PDF without uploading it?",
          answer:
            "Yes. Click the trash icon on a page, or select several pages and click Delete. The file is read and rebuilt in your browser with pdf-lib and is never sent to a server.",
        },
        {
          question: "How do I extract only some pages into a new PDF?",
          answer:
            "Select the pages you want and click Extract selected. You get a new PDF with just those pages, in the order they appear on screen. The original file is not changed.",
        },
        {
          question: "Do reordered pages lose quality, links or text?",
          answer:
            "No. Pages are copied as they are, so text stays selectable and images are not re-compressed. Bookmarks, links and form fields on the pages you keep stay in the new file.",
        },
      ]}
    >
      <div className="space-y-6">
        {sheets.length === 0 && !busy && <FileDropzone accept="application/pdf,.pdf" multiple={false} onFilesSelected={(files) => void addFiles(files)} />}
        {sheets.length === 0 && busy && (
          <div className="flex items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-8 text-slate-500 dark:border-slate-800 dark:bg-slate-900/40">
            <Loader2 className="h-5 w-5 animate-spin text-rose-600" />
            <span className="text-sm font-semibold">{busy}</span>
          </div>
        )}
        {sheets.length === 0 && error && <ErrorNote>{error}</ErrorNote>}

        {sheets.length > 0 && (
          <Workspace>
            <FileHeader
              name={sources.length > 1 ? `${sources[0].name} + ${sources.length - 1} more` : sources[0].name}
              detail={`${pagesOf(sheets.length)}${some ? ` · ${chosen.size} selected` : ""}`}
              onClose={close}
              disabled={Boolean(busy)}
            />

            <div className="sticky top-16 z-20 -mx-1 flex items-center gap-2 overflow-x-auto rounded-xl sm:flex-wrap border border-slate-200 bg-slate-50/95 p-2 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
              <button type="button" onClick={() => adding.current?.click()} disabled={Boolean(busy)} className={btn}>
                <FilePlus2 className="h-3.5 w-3.5 text-rose-600" />
                Add pages
              </button>
              <input
                ref={adding}
                type="file"
                multiple
                accept={pickerTypes(`application/pdf,.pdf,${PICTURE_ACCEPT}`)}
                aria-label="Add pages from PDFs or pictures"
                className="hidden"
                onChange={(e) => {
                  void addFiles(Array.from(e.target.files ?? []));
                  e.target.value = "";
                }}
              />
              <button type="button" onClick={addBlank} disabled={Boolean(busy)} className={btn}>
                <Plus className="h-3.5 w-3.5 text-rose-600" />
                Blank page
              </button>
              <span className="mx-1 hidden h-5 w-px bg-slate-300 sm:block dark:bg-slate-700" />
              <button type="button" onClick={() => change(sheets.map((sheet) => (!some || chosen.has(sheet.id) ? turnOf(sheet) : sheet)))} disabled={Boolean(busy)} className={btn}>
                <RotateCw className="h-3.5 w-3.5" />
                {some ? "Rotate" : "Rotate all"}
              </button>
              <button type="button" onClick={() => duplicate(chosen)} disabled={!some || Boolean(busy)} className={btn}>
                <Copy className="h-3.5 w-3.5" />
                Duplicate
              </button>
              <button type="button" onClick={() => remove(chosen)} disabled={!some || Boolean(busy)} className={btn}>
                <Trash2 className="h-3.5 w-3.5 text-red-600" />
                Delete
              </button>
              <button type="button" onClick={() => change([...sheets].reverse())} disabled={sheets.length < 2 || Boolean(busy)} className={btn}>
                <ArrowDownUp className="h-3.5 w-3.5" />
                Reverse
              </button>
              <span className="mx-1 hidden h-5 w-px bg-slate-300 sm:block dark:bg-slate-700" />
              <button type="button" onClick={undo} disabled={!past.length || Boolean(busy)} className={btn}>
                <Undo2 className="h-3.5 w-3.5" />
                Undo
              </button>
              <button
                type="button"
                onClick={() => {
                  const first = past[0];
                  if (!first) return;
                  setPast([]);
                  setSheets(first);
                  setChosen(new Set());
                  setDone(null);
                  setError(null);
                }}
                disabled={!past.length || Boolean(busy)}
                className={btn}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Reset
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <button type="button" onClick={() => setChosen(chosen.size === sheets.length ? new Set() : new Set(sheets.map((sheet) => sheet.id)))} className={btn}>
                {chosen.size === sheets.length ? <Square className="h-3.5 w-3.5" /> : <CheckSquare className="h-3.5 w-3.5 text-rose-600" />}
                {chosen.size === sheets.length ? "Select none" : "Select all"}
              </button>
              <form
                className="flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  chooseRange();
                }}
              >
                <input type="text" value={range} onChange={(e) => setRange(e.target.value)} placeholder="2, 5-8" aria-label="Pages to select" className={`${inputClass} max-w-28 py-1.5 font-mono text-xs`} />
                <button type="submit" disabled={!range.trim()} className={btn}>
                  Select
                </button>
              </form>
              <span>Click pages to select them. Drag to move.</span>
            </div>

            <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5">
              {sheets.map((sheet, position) => {
                const { id, from, turn } = sheet;
                const thumb = from && thumbs[`${from.source}-${from.index}`];
                const on = chosen.has(id);
                const target = drag && drag.over === id && drag.from !== id;
                const number = position + 1;
                return (
                  <li
                    key={id}
                    data-testid="sheet"
                    draggable={!busy}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", String(number));
                      setDrag({ from: id, over: id });
                    }}
                    onDragOver={(e) => {
                      if (!drag) return;
                      e.preventDefault();
                      if (drag.over !== id) setDrag({ ...drag, over: id });
                    }}
                    onDrop={(e) => {
                      if (!drag) return;
                      e.preventDefault();
                      const moving = chosen.has(drag.from) ? chosen : new Set([drag.from]);
                      if (!moving.has(id)) change(moveTo(sheets, moving, id));
                      setDrag(null);
                    }}
                    onDragEnd={() => setDrag(null)}
                    className={`group relative cursor-grab rounded-xl border bg-white p-2 transition-colors dark:bg-slate-900 ${drag && (drag.from === id || (chosen.has(drag.from) && on)) ? "opacity-40" : ""} ${
                      target ? "border-rose-500 ring-2 ring-rose-500/40" : on ? "border-rose-500 ring-2 ring-rose-500/20" : "border-slate-200 hover:border-slate-300 dark:border-slate-800"
                    }`}
                  >
                    <button type="button" onClick={() => toggle(id)} aria-pressed={on} aria-label={`Select page ${number}`} className="relative block w-full">
                      <span className="flex aspect-square items-center justify-center overflow-hidden rounded-lg bg-slate-100 dark:bg-slate-950">
                        {thumb ? (
                          // eslint-disable-next-line @next/next/no-img-element -- a picture made on this device
                          <img src={thumb} alt={`Page ${number}`} draggable={false} style={{ transform: `rotate(${turn}deg)` }} className="max-h-full max-w-full object-contain shadow-sm transition-transform" />
                        ) : from ? (
                          <Loader2 className="h-5 w-5 animate-spin text-slate-300" />
                        ) : (
                          <span style={{ transform: `rotate(${turn}deg)` }} className="flex h-full w-[71%] items-center justify-center bg-white text-[11px] font-semibold text-slate-400 shadow-sm">
                            Blank
                          </span>
                        )}
                      </span>
                      <span className="absolute top-1.5 left-1.5">
                        {on ? <CheckSquare className="h-4 w-4 rounded bg-white text-rose-600 dark:bg-slate-950" /> : <Square className="h-4 w-4 rounded bg-white/80 text-slate-400 dark:bg-slate-950/80" />}
                      </span>
                      <span className="absolute bottom-1.5 left-1.5 rounded bg-slate-900/90 px-1.5 py-0.5 font-mono text-[10px] text-white">{number}</span>
                      {sources.length > 1 && from && (
                        <span className="absolute right-1.5 bottom-1.5 max-w-[65%] truncate rounded bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600" title={sources[from.source].name}>
                          {sources[from.source].name}
                        </span>
                      )}
                    </button>
                    <div className="mt-1.5 flex items-center justify-between">
                      <button type="button" onClick={() => step(position, -1)} disabled={position === 0 || Boolean(busy)} aria-label={`Move page ${number} earlier`} title="Move earlier" className={iconBtn}>
                        <ArrowLeft className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" onClick={() => change(sheets.map((s) => (s.id === id ? turnOf(s) : s)))} disabled={Boolean(busy)} aria-label={`Rotate page ${number}`} title="Rotate" className={iconBtn}>
                        <RotateCw className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" onClick={() => duplicate(new Set([id]))} disabled={Boolean(busy)} aria-label={`Duplicate page ${number}`} title="Duplicate" className={iconBtn}>
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" onClick={() => remove(new Set([id]))} disabled={sheets.length <= 1 || Boolean(busy)} aria-label={`Delete page ${number}`} title="Delete page" className={`${iconBtn} hover:text-red-600`}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" onClick={() => step(position, 1)} disabled={position === sheets.length - 1 || Boolean(busy)} aria-label={`Move page ${number} later`} title="Move later" className={iconBtn}>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ol>

            {error && <ErrorNote>{error}</ErrorNote>}
            {done && <ToolSuccessAlert message={done} />}

            <div className="flex flex-col-reverse gap-2 border-t border-slate-200 pt-4 sm:flex-row sm:justify-end dark:border-slate-800">
              <button
                type="button"
                onClick={() => void save(sheets.filter((sheet) => chosen.has(sheet.id)), "extracted", "Extracted")}
                disabled={Boolean(busy) || !some}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
              >
                <FileOutput className="h-4 w-4 text-rose-600" />
                <span>Extract selected{some ? ` (${chosen.size})` : ""}</span>
              </button>
              <button
                type="button"
                onClick={() => void save(sheets, "organized", "Saved")}
                disabled={Boolean(busy)}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-6 py-2.5 text-sm font-semibold text-white shadow-md shadow-rose-600/20 transition-all hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                <span>{busy ?? "Save PDF"}</span>
              </button>
            </div>
          </Workspace>
        )}
      </div>
    </ToolLayout>
  );
}
