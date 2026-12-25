"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, ChevronDown, ChevronUp, Download, FileText, RotateCcw, X } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { ToolLayout, type HowTo } from "@/components/tools/ToolLayout";
import { Check, Choice, ErrorNote, fileSize, messageOf, Note, pages, QuietButton, Waiting, Workspace } from "@/components/tools/parts";
import { Pager, PageView, type PageSize } from "@/components/tools/parts/PageView";
import { usePdf, type OpenPdf } from "@/components/tools/parts/usePdf";
import { compareLook, ONLY_AFTER, ONLY_BEFORE, type LookComparison } from "@/lib/pdf/compare-look";
import { compareWords, pagePairs, readVersion, type Change, type TextComparison, type Version } from "@/lib/pdf/compare-text";
import { downloadBlob } from "@/lib/pdf/pdf-utils";

const HOW_TO: HowTo = {
  heading: "How to compare two PDFs",
  steps: [
    { title: "Add both versions", text: "Put the old file on the left and the new one on the right. If they are the wrong way round, swap them with one click." },
    { title: "Go through the changes", text: "The list shows every word that was added, removed or changed. Click one to see it in both files. For drawings and scans, switch to 'How it looks'." },
    { title: "Save the result", text: "Download a PDF with both versions side by side and the changes marked, to print or send to someone." },
  ],
};

const FAQS = [
  {
    question: "How do I compare two PDF files?",
    answer:
      "Add the old version and the new version. The tool reads the text of both and lists every change. Click a change to see it in both files: removed words are marked red in the old one, added words blue in the new one.",
  },
  {
    question: "Does it notice when text only moved to another line or page?",
    answer:
      "Yes. Words are compared in reading order through the whole document, not line by line. If a new paragraph pushes everything down, only that paragraph is shown as a change. Text that was cut in one place and pasted in another shows up as removed and added.",
  },
  {
    question: "Can it compare scans or drawings?",
    answer:
      "Yes, with 'How it looks'. It puts the pages on top of each other and marks what differs, which works for plans, pictures and scans. To compare the words of a scan, run both files through OCR PDF first.",
  },
  {
    question: "Are changes in font or color shown?",
    answer: "Not in the list of words, because the text is the same. Switch to 'How it looks' to see differences in size, color, lines and pictures.",
  },
  {
    question: "Can I save the comparison?",
    answer: "Yes. 'Download as PDF' gives you both versions side by side with the changes marked, to print or send to someone.",
  },
  { question: "Are my files uploaded?", answer: "No. Both PDFs are read and compared inside your browser. That matters for contracts and other private documents: they never leave your device." },
];

const RED = "border-red-600 text-red-700 dark:text-red-400";
const BLUE = "border-blue-600 text-blue-700 dark:text-blue-400";

function VersionSlot({ label, color, slot, onRemove, disabled }: { label: string; color: string; slot: ReturnType<typeof usePdf>; onRemove: () => void; disabled: boolean }) {
  const { open, opening, error, openFile } = slot;
  return (
    <div className="min-w-0 space-y-2">
      <p className={`border-s-4 ps-2 text-xs font-bold uppercase tracking-wider ${color}`}>{label}</p>
      {open ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex min-w-0 items-center gap-2.5">
            <FileText className="h-5 w-5 shrink-0 text-rose-600" aria-hidden="true" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{open.file.name}</p>
              <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {fileSize(open.file.size)} • {pages(open.pdf.numPages)}
              </p>
            </div>
          </div>
          <button type="button" onClick={onRemove} disabled={disabled} aria-label={`Remove ${open.file.name}`} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 dark:hover:bg-slate-800">
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <>
          <FileDropzone accept="application/pdf,.pdf" onFilesSelected={openFile} title={`Add the ${label.toLowerCase()}`} description="PDF file" />
          {opening && <Waiting text="Opening the PDF…" />}
          {error && !opening && <ErrorNote>{error}</ErrorNote>}
        </>
      )}
    </div>
  );
}

/** One version, with its changes marked. */
function Marked({ pdf, page, changes, side, current, zoom, onPick }: { pdf: PDFDocumentProxy; page: number; changes: Change[]; side: "before" | "after"; current: number; zoom: number; onPick: (index: number) => void }) {
  const [size, setSize] = useState<PageSize | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const here = changes[current]?.[side].at;
  const target = here?.page === page ? here : null;

  useEffect(() => {
    const box = scroller.current;
    if (!box || !size || !target) return;
    const sheet = box.querySelector<HTMLElement>("[data-testid=page-view]");
    if (!sheet) return;
    const scale = sheet.clientWidth / size.width;
    box.scrollTo({ top: sheet.offsetTop + target.y * scale - box.clientHeight / 3, left: target.x * scale - box.clientWidth / 3, behavior: "smooth" });
  }, [target, size, zoom]);

  const share = (value: number, of: number) => `${(value / of) * 100}%`;
  return (
    <div ref={scroller} className="relative h-[70vh] overflow-auto rounded-xl border border-slate-200 bg-slate-200/60 p-2 dark:border-slate-800 dark:bg-slate-950">
      <div style={{ width: `${zoom * 100}%` }}>
        <PageView key={zoom} pdf={pdf} page={page} onSize={setSize}>
          {size &&
            changes.map((change, index) => {
              const own = change[side];
              const boxes = own.boxes.length ? own.boxes : own.at ? [own.at] : [];
              return boxes
                .filter((box) => box.page === page)
                .map((box, i) => (
                  <button
                    key={`${index}-${i}`}
                    type="button"
                    tabIndex={-1}
                    aria-label={`Change ${index + 1}`}
                    data-testid={own.boxes.length ? "changed-text" : "changed-place"}
                    onClick={() => onPick(index)}
                    className={`absolute ${own.boxes.length ? (side === "before" ? "bg-red-500/30" : "bg-blue-500/30") : side === "before" ? "bg-blue-600" : "bg-red-600"} ${index === current ? `outline-2 outline-offset-1 ${side === "before" ? "outline-red-600" : "outline-blue-600"}` : ""}`}
                    style={{ left: share(box.x, size.width), top: share(box.y, size.height), width: own.boxes.length ? share(box.width, size.width) : 2, height: share(box.height, size.height) }}
                  />
                ));
            })}
        </PageView>
      </div>
    </div>
  );
}

const shorten = (text: string, most = 220) => (text.length > most ? `${text.slice(0, most).trimEnd()}…` : text);
const LABEL = { changed: "Changed", removed: "Removed", added: "Added" };

export default function ComparePdfPage() {
  const older = usePdf();
  const newer = usePdf();
  const [versions, setVersions] = useState<{ before: Version; after: Version; of: [OpenPdf, OpenPdf] } | null>(null);
  const [share, setShare] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ignoreCase, setIgnoreCase] = useState(false);
  const [mode, setMode] = useState<"text" | "look">("text");
  const [current, setCurrent] = useState(0);
  const [page, setPage] = useState({ before: 1, after: 1 });
  const [visible, setVisible] = useState<"before" | "after">("after");
  const [zoom, setZoom] = useState(1);
  const [saving, setSaving] = useState<number | null>(null);
  const [row, setRow] = useState(0);
  const [look, setLook] = useState<{ key: string; result: LookComparison } | null>(null);
  const lookCanvas = useRef<HTMLCanvasElement>(null);
  const listRef = useRef<HTMLOListElement>(null);

  const before = older.open;
  const after = newer.open;
  useEffect(() => {
    if (!before || !after) return;
    const stop = new AbortController();
    const total = before.pdf.numPages + after.pdf.numPages;
    void (async () => {
      setShare({ done: 0, total });
      setError(null);
      const first = await readVersion(before.pdf, (done) => setShare({ done, total }), stop.signal);
      const second = await readVersion(after.pdf, (done) => setShare({ done: before.pdf.numPages + done, total }), stop.signal);
      if (stop.signal.aborted) return;
      setVersions({ before: first, after: second, of: [before, after] });
      setCurrent(0);
      setRow(0);
      // The first change is shown straight away.
      const start = compareWords(first, second, false).changes[0];
      setIgnoreCase(false);
      setPage({ before: start?.before.at?.page ?? 1, after: start?.after.at?.page ?? 1 });
      // Pictures of text can only be compared by what they look like.
      setMode(first.words.length && second.words.length ? "text" : "look");
      setShare(null);
    })().catch((reason) => {
      if (stop.signal.aborted) return;
      setShare(null);
      setError(messageOf(reason, "These PDFs couldn't be read."));
    });
    return () => {
      stop.abort();
      setVersions(null);
      setLook(null);
    };
  }, [before, after]);

  const comparison: TextComparison | null = useMemo(() => versions && compareWords(versions.before, versions.after, ignoreCase), [versions, ignoreCase]);
  const rows = useMemo(() => (comparison && versions ? pagePairs(comparison, versions.before.pageCount, versions.after.pageCount) : []), [comparison, versions]);
  const changes = comparison?.changes ?? [];

  const pick = (index: number) => {
    const change = changes[index];
    if (!change) return;
    setCurrent(index);
    setPage((now) => ({ before: change.before.at?.page ?? now.before, after: change.after.at?.page ?? now.after }));
    const list = listRef.current;
    const item = list?.children[index] as HTMLElement | undefined;
    if (list && item) list.scrollTo({ top: item.offsetTop - list.offsetTop - 40, behavior: "smooth" });
  };
  const turn = (side: "before" | "after", number: number) => {
    const other = comparison?.partners[side][number];
    setPage(side === "before" ? { before: number, after: other ?? page.after } : { after: number, before: other ?? page.before });
  };

  const pair = rows[row];
  const lookKey = pair ? `${pair[0]}-${pair[1]}` : "";
  useEffect(() => {
    if (mode !== "look" || !versions || !lookKey) return;
    let live = true;
    const [a, b] = lookKey.split("-").map((n) => (n === "null" ? null : Number(n)));
    const [first, second] = versions.of;
    compareLook(a ? { pdf: first.pdf, page: a } : null, b ? { pdf: second.pdf, page: b } : null)
      .then((result) => live && setLook({ key: lookKey, result }))
      .catch(() => live && setError("These pages couldn't be drawn."));
    return () => {
      live = false;
    };
  }, [mode, versions, lookKey]);
  useEffect(() => {
    const target = lookCanvas.current;
    if (!target || !look) return;
    const source = look.result.canvas;
    target.width = source.width;
    target.height = source.height;
    target.getContext("2d")?.drawImage(source, 0, 0);
  }, [look, mode]);

  const reset = () => {
    older.close();
    newer.close();
    setMode("text");
    setError(null);
  };
  const swap = () => {
    if (!before || !after) return;
    const [a, b] = [before.file, after.file];
    older.close();
    newer.close();
    void older.openFile([b]);
    void newer.openFile([a]);
  };
  const addBoth = ([first, second]: File[]) => {
    void older.openFile([first]);
    if (second) void newer.openFile([second]);
  };
  const save = async () => {
    if (!before || !after || !comparison) return;
    setSaving(0);
    setError(null);
    try {
      const { writeReport } = await import("@/lib/pdf/compare-report");
      const data = await writeReport({ bytes: before.bytes, name: before.file.name }, { bytes: after.bytes, name: after.file.name }, changes, rows, (done, total) => setSaving(done / total));
      downloadBlob(data, `${after.file.name.replace(/\.[^.]+$/, "")}_comparison.pdf`);
    } catch (reason) {
      setError(messageOf(reason, "The comparison couldn't be saved."));
    } finally {
      setSaving(null);
    }
  };

  const count = { changed: 0, removed: 0, added: 0 };
  for (const change of changes) count[change.kind]++;
  const kinds = [count.changed && `${count.changed} changed`, count.added && `${count.added} added`, count.removed && `${count.removed} removed`].filter(Boolean).join(", ");
  const noText = versions && (!versions.before.words.length || !versions.after.words.length);
  const someEmpty = versions && !noText && (versions.before.empty.length > 0 || versions.after.empty.length > 0);
  const nothingIn = !before && !after && !older.opening && !newer.opening && !older.error && !newer.error;
  const lookShown = look && look.key === lookKey ? look.result : null;

  return (
    <ToolLayout
      toolId="comparePdf"
      title="Compare PDF Files"
      description="Put two versions of a PDF side by side and see every word that was added, removed or changed. Both files stay on your device."
      howTo={HOW_TO}
      faqs={FAQS}
    >
      <div className="space-y-5">
        {nothingIn ? (
          <FileDropzone accept="application/pdf,.pdf" multiple onFilesSelected={addBoth} title="Drop both PDF files here" description="First the old version, then the new one. You can also add them one at a time." />
        ) : (
          <Workspace>
            <div className="grid gap-4 md:grid-cols-2">
              <VersionSlot label="Old version" color={RED} slot={older} onRemove={older.close} disabled={saving !== null} />
              <VersionSlot label="New version" color={BLUE} slot={newer} onRemove={newer.close} disabled={saving !== null} />
            </div>
            <div className="flex flex-wrap gap-2">
              {before && after && <QuietButton icon={ArrowLeftRight} label="Swap old and new" onClick={swap} disabled={saving !== null} />}
              <QuietButton icon={RotateCcw} label="Start over" onClick={reset} disabled={saving !== null} />
            </div>
            {share && <Waiting text={`Reading page ${Math.min(share.total, share.done + 1)} of ${share.total}…`} share={share.done / share.total} />}
            {error && <ErrorNote>{error}</ErrorNote>}

            {versions && comparison && (
              <div className="space-y-4" data-testid="comparison">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <Choice
                    label="Compare"
                    quiet
                    value={mode}
                    options={[
                      { value: "text", label: "The words" },
                      { value: "look", label: "How it looks" },
                    ]}
                    onChange={setMode}
                  />
                  <Choice
                    label="Zoom"
                    quiet
                    value={zoom}
                    options={[
                      { value: 1, label: "Fit" },
                      { value: 1.6, label: "160%" },
                      { value: 2.4, label: "240%" },
                    ]}
                    onChange={setZoom}
                  />
                </div>

                {mode === "text" && (
                  <>
                    {noText ? (
                      <Note tone="warning">
                        <p>
                          {versions.before.words.length ? "The new version has" : versions.after.words.length ? "The old version has" : "Both files have"} no text, only pictures of it. Use &quot;How it looks&quot;, or run OCR PDF on the scan first to compare its words.
                        </p>
                      </Note>
                    ) : changes.length === 0 ? (
                      <Note>
                        <p>
                          The words are the same in both files. {comparison.same.toLocaleString("en-US")} words were compared. Use &quot;How it looks&quot; to check pictures, colors and layout.
                        </p>
                      </Note>
                    ) : (
                      <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                          <p className="text-sm font-bold text-slate-900 dark:text-white" data-testid="summary">
                            {changes.length === 1 ? "1 difference" : `${changes.length} differences`}
                            <span className="ms-2 text-xs font-normal text-slate-500 dark:text-slate-400">{kinds}</span>
                          </p>
                          <div className="flex items-center gap-1.5">
                            <QuietButton icon={ChevronUp} label="Previous" onClick={() => pick(current - 1)} disabled={current <= 0} className="px-3 py-2" />
                            <QuietButton icon={ChevronDown} label="Next" onClick={() => pick(current + 1)} disabled={current >= changes.length - 1} className="px-3 py-2" />
                          </div>
                        </div>
                        <ol ref={listRef} className="max-h-60 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
                          {changes.map((change, index) => (
                            <li key={index}>
                              <button
                                type="button"
                                onClick={() => pick(index)}
                                aria-current={index === current}
                                className={`flex w-full gap-3 px-4 py-2.5 text-start text-xs leading-relaxed ${index === current ? "bg-rose-50 dark:bg-rose-950/30" : "hover:bg-slate-50 dark:hover:bg-slate-800/50"}`}
                              >
                                <span className="w-20 shrink-0 text-slate-500 dark:text-slate-400">
                                  <span className="block font-semibold text-slate-700 dark:text-slate-200">{LABEL[change.kind]}</span>
                                  page {(change.after.at ?? change.before.at)?.page ?? 1}
                                </span>
                                <span className="min-w-0 break-words" dir="auto">
                                  {change.before.text && <del className="text-red-700 decoration-red-400 dark:text-red-400">{shorten(change.before.text)}</del>}
                                  {change.before.text && change.after.text && " "}
                                  {change.after.text && <ins className="text-blue-700 no-underline dark:text-blue-400">{shorten(change.after.text)}</ins>}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}
                    <Check label="Ignore capital letters" checked={ignoreCase}
                      onChange={(on) => {
                        setIgnoreCase(on);
                        setCurrent(0);
                      }}
                    />
                    {someEmpty && (
                      <Note tone="warning">
                        <p>Some pages have no text, only pictures. Their words aren&apos;t compared. Check them with &quot;How it looks&quot;.</p>
                      </Note>
                    )}
                    <div className="md:hidden">
                      <Choice
                        label="Show"
                        quiet
                        value={visible}
                        options={[
                          { value: "before", label: "Old version" },
                          { value: "after", label: "New version" },
                        ]}
                        onChange={setVisible}
                      />
                    </div>
                    <div className="grid gap-4 md:grid-cols-2">
                      {(["before", "after"] as const).map((side) => {
                        const { pdf } = versions.of[side === "before" ? 0 : 1];
                        return (
                          <div key={side} data-testid={side} className={`min-w-0 space-y-2 ${visible === side ? "" : "hidden md:block"}`}>
                            <p className={`border-s-4 ps-2 text-xs font-semibold ${side === "before" ? RED : BLUE}`}>{side === "before" ? "Old version: red was removed" : "New version: blue was added"}</p>
                            <Marked pdf={pdf} page={page[side]} changes={changes} side={side} current={current} zoom={zoom} onPick={pick} />
                            <Pager page={page[side]} count={pdf.numPages} onChange={(number) => turn(side, number)} />
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}

                {mode === "look" && pair && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
                      <p data-testid="look-summary">
                        {!lookShown
                          ? "Drawing both pages…"
                          : pair[0] === null || pair[1] === null
                            ? `This page is only in the ${pair[0] === null ? "new" : "old"} version.`
                            : lookShown.spots.length === 0
                              ? "These two pages look the same."
                              : `${lookShown.spots.length === 1 ? "1 place looks" : `${lookShown.spots.length} places look`} different.`}
                      </p>
                      <p className="flex flex-wrap gap-x-4 gap-y-1">
                        <span className="flex items-center gap-1.5">
                          <span className="h-3 w-3 rounded-sm" style={{ background: ONLY_BEFORE }} /> only in the old version
                        </span>
                        <span className="flex items-center gap-1.5">
                          <span className="h-3 w-3 rounded-sm" style={{ background: ONLY_AFTER }} /> only in the new version
                        </span>
                      </p>
                    </div>
                    <div className="max-h-[80vh] overflow-auto rounded-xl border border-slate-200 bg-slate-200/60 p-2 dark:border-slate-800 dark:bg-slate-950">
                      <div className="relative mx-auto bg-white shadow-md" style={{ width: `${zoom * 100}%`, maxWidth: zoom === 1 ? 900 : undefined }}>
                        <canvas ref={lookCanvas} role="img" aria-label="Both versions on top of each other" className={`block w-full ${lookShown ? "" : "opacity-40"}`} />
                        {lookShown && lookShown.spots.length <= 200 && lookShown.spots.map((spot, i) => <div key={i} data-testid="spot" className="pointer-events-none absolute rounded-sm border border-amber-500" style={{ left: `${spot.x * 100}%`, top: `${spot.y * 100}%`, width: `${spot.width * 100}%`, height: `${spot.height * 100}%` }} />)}
                      </div>
                    </div>
                    <Pager page={row + 1} count={rows.length} onChange={(number) => setRow(number - 1)} />
                    <p className="text-center text-[11px] text-slate-500 dark:text-slate-400">
                      {pair[0] ? `Old version page ${pair[0]}` : "No page in the old version"}, {pair[1] ? `new version page ${pair[1]}` : "no page in the new version"}
                    </p>
                  </div>
                )}

                {saving !== null ? <Waiting text="Writing the PDF…" share={saving} /> : <QuietButton icon={Download} label="Download as PDF, side by side" onClick={() => void save()} />}
              </div>
            )}
          </Workspace>
        )}
      </div>
    </ToolLayout>
  );
}
