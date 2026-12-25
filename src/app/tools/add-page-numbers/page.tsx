"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Hash, LayoutTemplate, Type } from "lucide-react";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { ToolLayout, type HowTo } from "@/components/tools/ToolLayout";
import { Check, Choice, ErrorNote, Field, FileHeader, fileSize, Finished, inputClass, labelClass, MainButton, messageOf, namedAfter, NumberInput, pages, Panel, Waiting, Workspace } from "@/components/tools/parts";
import { Pager, PageView, type PageSize } from "@/components/tools/parts/PageView";
import { usePdf } from "@/components/tools/parts/usePdf";
import { addPageNumbers, LabelPainter, labelText, type NumberFont, type NumberOptions, type Numerals } from "@/lib/pdf/page-numbers";
import { downloadBlob, loadPdfJs, openPdfForEditing, parsePageRangeString, PDFJS_DOC_OPTIONS } from "@/lib/pdf/pdf-utils";

const MM = 72 / 25.4;
const START: NumberOptions = { template: "{n}", numerals: "1", digits: 1, start: 1, edge: "bottom", side: "center", mirror: false, family: "IKSans", bold: false, size: 11, color: "#222222", margin: 10 * MM };
const TEMPLATES = ["{n}", "Page {n}", "{n} / {total}", "Page {n} of {total}", "– {n} –", "DOC-{n}"];
const NUMERALS: { value: string; label: string }[] = [
  { value: "1:1", label: "1, 2, 3" },
  { value: "1:3", label: "001, 002" },
  { value: "1:6", label: "000001" },
  { value: "i:1", label: "i, ii, iii" },
  { value: "I:1", label: "I, II, III" },
  { value: "a:1", label: "a, b, c" },
  { value: "A:1", label: "A, B, C" },
];

const HOW_TO: HowTo = {
  heading: "How to add page numbers to a PDF",
  steps: [
    { title: "Add the PDF", text: "Drop it into the box above. The preview on the right shows the pages with their numbers." },
    { title: "Choose place and style", text: "Click one of the six positions, pick a style such as 1, i or 000001, and add your own words if you like. Skip the cover or type the pages that should get a number." },
    { title: "Download the numbered PDF", text: "Look through the preview, then click 'Add numbers & download'. The original file isn't changed." },
  ],
};

const FAQS = [
  {
    question: "How do I add page numbers to a PDF?",
    answer: "Add your PDF, click the place where the number should go, pick a style and click 'Add numbers & download'. The preview shows the real result before you save.",
  },
  {
    question: "Can I start numbering on page 2 or skip the cover?",
    answer:
      "Yes. Tick 'Skip the first page', or type the pages you want, such as 3- for page 3 to the end or 2-10 for a part. 'First number' sets the number of the first page that is numbered, so page 3 can carry number 1 or 3.",
  },
  {
    question: "Can I add Bates numbers?",
    answer: "Yes. Type your prefix before {n}, for example SMITH-{n}, choose the 000001 style and set the first number. For several files, start the next file where the last one ended.",
  },
  {
    question: "Can I use the text for a header or footer?",
    answer: "Yes. The text box takes any words, with or without a number, for example 'Annual report 2026 | Page {n}'. All languages work, Arabic included.",
  },
  {
    question: "Will the numbers cover my text?",
    answer: "They are placed in the margin at the distance you choose, and the page itself isn't changed or scaled. If a page has text right up to its edge, move the number to another corner or make the distance smaller.",
  },
  {
    question: "Is my PDF uploaded?",
    answer: "No. The numbers are written into the file inside your browser. The text stays selectable, and links, bookmarks and form fields are kept.",
  },
];

/** The label alone, drawn by the same code that writes the file. */
function LabelPreview({ size, text, options, even }: { size: PageSize; text: string; options: NumberOptions; even: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(async () => {
      const [{ PDFDocument }, pdfjs] = await Promise.all([import("pdf-lib"), loadPdfJs()]);
      const doc = await PDFDocument.create();
      const page = doc.addPage([size.width, size.height]);
      const painter = await LabelPainter.open(doc);
      try {
        await painter.draw(page, text, options, even);
      } finally {
        painter.close();
      }
      const pdf = await pdfjs.getDocument({ data: await doc.save(), ...PDFJS_DOC_OPTIONS }).promise;
      try {
        const source = await pdf.getPage(1);
        const canvas = canvasRef.current;
        if (!live || !canvas) return;
        const shown = canvas.clientWidth * Math.max(1, Math.min(3, window.devicePixelRatio || 1));
        const viewport = source.getViewport({ scale: Math.min(4000 / size.width, 4000 / size.height, shown / size.width) });
        const buffer = document.createElement("canvas");
        buffer.width = Math.max(1, Math.round(viewport.width));
        buffer.height = Math.max(1, Math.round(viewport.height));
        await source.render({ canvasContext: buffer.getContext("2d")!, viewport, background: "rgba(0,0,0,0)" }).promise;
        if (!live) return;
        canvas.width = buffer.width;
        canvas.height = buffer.height;
        canvas.getContext("2d")!.drawImage(buffer, 0, 0);
      } finally {
        void pdf.destroy();
      }
    }, 60);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [size, text, options, even]);
  return <canvas ref={canvasRef} data-testid="label-preview" className="pointer-events-none absolute inset-0 h-full w-full" />;
}

export default function AddPageNumbersPage() {
  const { open, opening, error, setError, openFile, close } = usePdf();
  const [options, setOptions] = useState(START);
  const [range, setRange] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<PageSize | null>(null);
  const [share, setShare] = useState<number | null>(null);
  const [result, setResult] = useState<{ data: Uint8Array; name: string; count: number } | null>(null);
  const count = open?.pdf.numPages ?? 0;

  const change = (part: Partial<NumberOptions>) => {
    setOptions((now) => ({ ...now, ...part }));
    setResult(null);
    setError(null);
  };
  const changeRange = (next: string) => {
    setRange(next);
    setResult(null);
    setError(null);
  };
  const reset = () => {
    close();
    setOptions(START);
    setRange("");
    setPage(1);
    setSize(null);
    setResult(null);
  };

  const { indices, rangeError } = useMemo((): { indices: number[]; rangeError: string | null } => {
    if (!count) return { indices: [], rangeError: null };
    const all = Array.from({ length: count }, (_, i) => i);
    if (!range.trim()) return { indices: all, rangeError: null };
    try {
      return { indices: parsePageRangeString(range, count).sort((a, b) => a - b), rangeError: null };
    } catch (reason) {
      return { indices: [], rangeError: messageOf(reason, "These pages don't exist.") };
    }
  }, [range, count]);

  const order = indices.indexOf(page - 1);
  const text = order < 0 ? "" : labelText(options, order, indices.length);
  const busy = share !== null;

  const save = async () => {
    if (!open) return;
    if (rangeError) return setError(rangeError);
    if (!options.template.trim()) return setError("Type the text to add, for example Page {n}.");
    setShare(0);
    setError(null);
    try {
      const { doc } = await openPdfForEditing(open.bytes, open.file.name);
      await addPageNumbers(doc, indices, options, setShare);
      const data = await doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false });
      const name = namedAfter(open.file.name, "_numbered");
      downloadBlob(data, name);
      setResult({ data, name, count: indices.length });
    } catch (reason) {
      setError(messageOf(reason, "The page numbers couldn't be added."));
    } finally {
      setShare(null);
    }
  };

  return (
    <ToolLayout
      toolId="pageNumbers"
      title="Add Page Numbers to PDF"
      description="Number the pages of a PDF with your own position, style and first number. Skip the cover, use Roman numerals or add Bates numbers. The file stays on your device."
      howTo={HOW_TO}
      faqs={FAQS}
    >
      <div className="space-y-5">
        {!open && (
          <>
            <FileDropzone accept="application/pdf,.pdf" onFilesSelected={openFile} />
            {opening && <Waiting text="Opening the PDF…" />}
            {error && <ErrorNote>{error}</ErrorNote>}
          </>
        )}
        {open && (
          <Workspace>
            <FileHeader name={open.file.name} detail={`${fileSize(open.file.size)} • ${pages(count)}`} onClose={reset} disabled={busy} />
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <div className="space-y-4">
                <Panel title="Position" icon={LayoutTemplate}>
                  <div className="flex flex-wrap items-start gap-5">
                    <div role="radiogroup" aria-label="Position" dir="ltr" className="grid h-40 w-28 shrink-0 grid-cols-3 content-between rounded-md border-2 border-slate-300 bg-white p-1 dark:border-slate-600 dark:bg-slate-950">
                      {(["top", "bottom"] as const).flatMap((edge) =>
                        (["left", "center", "right"] as const).map((side) => {
                          const on = options.edge === edge && options.side === side;
                          return (
                            <button
                              key={`${edge}-${side}`}
                              type="button"
                              role="radio"
                              aria-checked={on}
                              aria-label={`${edge} ${side}`}
                              disabled={busy}
                              onClick={() => change({ edge, side })}
                              className="flex h-10 items-center justify-center rounded hover:bg-rose-50 dark:hover:bg-rose-950/40"
                            >
                              <span className={`h-3 w-3 rounded-full ${on ? "bg-rose-600 ring-4 ring-rose-600/20" : "bg-slate-300 dark:bg-slate-600"}`} />
                            </button>
                          );
                        })
                      )}
                    </div>
                    <div className="min-w-40 flex-1 space-y-4">
                      <Field label="Distance from the edge (mm)">
                        <NumberInput min={0} max={100} value={options.margin / MM} disabled={busy} onChange={(mm) => change({ margin: mm * MM })} />
                      </Field>
                      {options.side !== "center" && <Check label="Swap left and right on even pages" hint="For printing on both sides, like a book." checked={options.mirror} disabled={busy} onChange={(mirror) => change({ mirror })} />}
                    </div>
                  </div>
                </Panel>
                <Panel title="Numbers" icon={Hash}>
                  <Field label="Text" hint="{n} is the page number and {total} is the last one. You can add your own words.">
                    <input type="text" value={options.template} disabled={busy} dir="auto" onChange={(e) => change({ template: e.target.value })} className={inputClass} />
                  </Field>
                  <div className="flex flex-wrap gap-1.5">
                    {TEMPLATES.map((template) => (
                      <button
                        key={template}
                        type="button"
                        disabled={busy}
                        onClick={() => change({ template })}
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 hover:border-rose-400 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      >
                        {template.replace("{n}", "1").replace("{total}", "10")}
                      </button>
                    ))}
                  </div>
                  <Choice
                    label="Style"
                    value={`${options.numerals}:${options.digits}`}
                    options={NUMERALS}
                    disabled={busy}
                    onChange={(value) => change({ numerals: value[0] as Numerals, digits: Number(value.slice(2)) })}
                  />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Pages to number" hint={rangeError ?? "Empty means all. Or 2-10, or 3- for page 3 to the end."}>
                      <input type="text" value={range} placeholder={`1-${count}`} disabled={busy} onChange={(e) => changeRange(e.target.value)} className={inputClass} />
                    </Field>
                    <Field label="First number">
                      <NumberInput min={1} max={99999999} value={options.start} disabled={busy} onChange={(start) => change({ start })} />
                    </Field>
                  </div>
                  {count > 1 && <Check label="Skip the first page (cover)" checked={range.replace(/\s/g, "") === "2-"} disabled={busy} onChange={(on) => changeRange(on ? "2-" : "")} />}
                </Panel>
                <Panel title="Look" icon={Type}>
                  <Choice<NumberFont>
                    label="Font"
                    value={options.family}
                    options={[
                      { value: "IKSans", label: "Sans" },
                      { value: "IKSerif", label: "Serif" },
                      { value: "IKMono", label: "Typewriter" },
                    ]}
                    disabled={busy}
                    onChange={(family) => change({ family })}
                  />
                  <div className="flex flex-wrap items-end gap-4">
                    <Field label="Size">
                      <NumberInput min={4} max={72} value={options.size} disabled={busy} onChange={(size) => change({ size })} className="max-w-24" />
                    </Field>
                    <Field label="Color">
                      <input type="color" value={options.color} disabled={busy} onChange={(e) => change({ color: e.target.value })} className="h-10 w-16 cursor-pointer rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-700 dark:bg-slate-950" />
                    </Field>
                    <div className="pb-3">
                      <Check label="Bold" checked={options.bold} disabled={busy} onChange={(bold) => change({ bold })} />
                    </div>
                  </div>
                </Panel>
              </div>
              <div className="space-y-3 lg:sticky lg:top-20 lg:self-start">
                <p className={labelClass}>Preview {order < 0 && !rangeError && <span className="font-normal text-slate-500">(this page gets no number)</span>}</p>
                <div className="rounded-xl border border-slate-200 bg-slate-100 p-3 dark:border-slate-800 dark:bg-slate-950">
                  <PageView pdf={open.pdf} page={page} tallest={0.68} onSize={setSize}>
                    {size && <LabelPreview size={size} text={text} options={options} even={page % 2 === 0} />}
                  </PageView>
                </div>
                <Pager page={page} count={count} onChange={setPage} />
              </div>
            </div>
            {error && <ErrorNote>{error}</ErrorNote>}
            {busy && <Waiting text="Writing the numbers…" share={share} />}
            {!result && <MainButton label="Add numbers & download" busy={busy} busyLabel="Writing the numbers…" onClick={save} />}
            {result && (
              <Finished message={`${pages(result.count)} numbered. "${result.name}" has been downloaded.`} onDownload={() => downloadBlob(result.data, result.name)} onReset={reset} resetLabel="Number another PDF" />
            )}
          </Workspace>
        )}
      </div>
    </ToolLayout>
  );
}
