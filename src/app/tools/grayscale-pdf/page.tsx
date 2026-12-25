"use client";

import React, { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { ToolLayout, type HowTo } from "@/components/tools/ToolLayout";
import { Choice, ErrorNote, FileHeader, fileSize, Finished, MainButton, messageOf, namedAfter, Note, pages, QuietButton, Waiting, Workspace } from "@/components/tools/parts";
import { Pager, PageView } from "@/components/tools/parts/PageView";
import { usePdf } from "@/components/tools/parts/usePdf";
import { downloadBlob, loadPdfJs, PDFJS_DOC_OPTIONS } from "@/lib/pdf/pdf-utils";

const HOW_TO: HowTo = {
  heading: "How to turn a color PDF into grayscale",
  steps: [
    { title: "Add the PDF", text: "Drop it into the box above. The conversion starts right away." },
    { title: "Compare with the original", text: "Switch between 'Grayscale' and 'Original' above the page. Check that charts can still be told apart without their colors." },
    { title: "Download the gray PDF", text: "The new file is often smaller, because gray pictures need less space than colored ones." },
  ],
};

const FAQS = [
  {
    question: "Does grayscale mean the same as black and white?",
    answer:
      "Printers and copy shops usually mean the same thing by both: only black ink is used, and colors become shades of gray. This tool does that. It doesn't turn everything into pure black and pure white, because photos and light text would be lost.",
  },
  {
    question: "Does it save color ink?",
    answer:
      "Yes. The colors in the file itself are changed, so there is nothing left that needs color ink. Some printers still mix dark gray from colors in their default setting. Choose 'Black ink only' or 'Grayscale' in the print window to be sure.",
  },
  {
    question: "Can I still select and search the text?",
    answer: "Yes. Text stays text, and lines stay sharp at every zoom level. Links, bookmarks and form fields keep working too. The pages aren't turned into pictures.",
  },
  {
    question: "Can I convert only some pages?",
    answer: "Yes, in three steps. Split the PDF, convert the part that should be gray, and put the parts back together with Merge PDF.",
  },
  {
    question: "Can I get the colors back later?",
    answer: "Not from the gray copy. Your original file isn't changed, so keep it.",
  },
  { question: "Is my PDF uploaded?", answer: "No. The conversion runs inside your browser. The file is never sent to a server." },
];

export default function GrayscalePdfPage() {
  const { open, opening, error, setError, openFile, close } = usePdf();
  const [step, setStep] = useState<{ text: string; share?: number } | null>(null);
  const [result, setResult] = useState<{ bytes: Uint8Array; already: boolean; pdf: PDFDocumentProxy } | null>(null);
  const [view, setView] = useState<"before" | "after">("after");
  const [page, setPage] = useState(1);
  const [saved, setSaved] = useState(false);
  const work = useRef<AbortController | null>(null);

  useEffect(() => () => void result?.pdf.loadingTask.destroy(), [result]);
  useEffect(() => () => work.current?.abort(), []);

  const reset = () => {
    work.current?.abort();
    close();
    setResult(null);
    setStep(null);
    setView("after");
    setPage(1);
    setSaved(false);
  };

  const convert = async (files: File[]) => {
    const opened = await openFile(files);
    if (!opened) return;
    const control = (work.current = new AbortController());
    setStep({ text: "Looking for colors…" });
    try {
      const { grayscalePdf } = await import("@/lib/pdf/grayscale-pdf");
      const made = await grayscalePdf(opened.bytes, opened.file.name, (text, share) => !control.signal.aborted && setStep({ text, share }), control.signal);
      const pdfjs = await loadPdfJs();
      const pdf: PDFDocumentProxy = await pdfjs.getDocument({ data: made.bytes.slice(), ...PDFJS_DOC_OPTIONS }).promise;
      if (control.signal.aborted) return void pdf.loadingTask.destroy();
      setResult({ ...made, pdf });
    } catch (reason) {
      if (!control.signal.aborted) setError(messageOf(reason, "The colors in this PDF couldn't be changed."));
    } finally {
      if (!control.signal.aborted) setStep(null);
    }
  };

  const name = open ? namedAfter(open.file.name, "_grayscale") : "";
  const save = () => {
    if (!result) return;
    downloadBlob(result.bytes, name);
    setSaved(true);
  };

  return (
    <ToolLayout
      toolId="grayscalePdf"
      title="Convert PDF to Grayscale"
      description="Turn a color PDF into black, white and gray, ready for black-and-white printing. Text stays sharp and selectable."
      howTo={HOW_TO}
      faqs={FAQS}
    >
      <div className="space-y-5">
        {!open && <FileDropzone accept="application/pdf,.pdf" onFilesSelected={(files) => void convert(files)} title="Drop a color PDF here" description="It is converted right away. You see the result before you download it." />}
        {!open && opening && <Waiting text="Opening the PDF…" />}
        {!open && error && <ErrorNote>{error}</ErrorNote>}
        {open && (
          <Workspace>
            <FileHeader name={open.file.name} detail={`${fileSize(open.file.size)} • ${pages(open.pdf.numPages)}`} onClose={reset} />
            {step && <Waiting text={step.text} share={step.share} />}
            {step && <QuietButton label="Cancel" onClick={reset} />}
            {error && <ErrorNote>{error}</ErrorNote>}
            {error && <QuietButton label="Try another PDF" onClick={reset} />}
            {result?.already && (
              <>
                <Note>
                  <p className="font-semibold">This PDF has no colors.</p>
                  <p>Everything in it is already black, white or gray, so there is nothing to change.</p>
                </Note>
                <QuietButton label="Try another PDF" onClick={reset} />
              </>
            )}
            {result && !result.already && (
              <>
                <Choice
                  label="Show"
                  quiet
                  value={view}
                  onChange={setView}
                  options={[
                    { value: "after", label: "Grayscale" },
                    { value: "before", label: "Original" },
                  ]}
                />
                <div className="space-y-3">
                  <div className="rounded-xl border border-slate-200 bg-slate-200/60 p-2 sm:p-5 dark:border-slate-800 dark:bg-slate-950">
                    <PageView key={view} pdf={view === "after" ? result.pdf : open.pdf} page={page} tallest={0.7} />
                  </div>
                  <Pager page={page} count={open.pdf.numPages} onChange={setPage} />
                </div>
                {!saved && <MainButton icon={Download} label={`Download the gray PDF (${fileSize(result.bytes.length)})`} onClick={save} />}
                {saved && <Finished message={`"${name}" has been downloaded.`} onDownload={save} onReset={reset} resetLabel="Convert another PDF" />}
              </>
            )}
          </Workspace>
        )}
      </div>
    </ToolLayout>
  );
}
