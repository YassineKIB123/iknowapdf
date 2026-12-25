"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check as CheckIcon, FileSearch, Languages } from "lucide-react";
import Link from "next/link";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { ToolLayout, type HowTo } from "@/components/tools/ToolLayout";
import { Check, ErrorNote, FileHeader, fileSize, Finished, MainButton, messageOf, namedAfter, Note, pages, Panel, QuietButton, Waiting, Workspace } from "@/components/tools/parts";
import { usePdf } from "@/components/tools/parts/usePdf";
import { useLanguage } from "@/context/LanguageContext";
import { MAX_OCR_LANGUAGES, OCR_LANGUAGES, OcrCancelled, type OcrLanguage } from "@/lib/ocr/ocr";
import type { OcrPdfProgress, OcrPdfResult } from "@/lib/pdf/ocr-pdf";
import { formatPageList } from "@/lib/pdf/layout/read-pages";
import { downloadBlob } from "@/lib/pdf/pdf-utils";

const SITE_LANGUAGE: Record<string, OcrLanguage> = { FR: "fra", ES: "spa", RU: "rus", AR: "ara" };

const HOW_TO: HowTo = {
  heading: "How to make a scanned PDF searchable",
  steps: [
    { title: "Add the scan", text: "Drop the PDF into the box above. Pages that already have text are recognized and left alone." },
    { title: "Choose the language", text: "Pick the language of the text, up to three. This matters most for accents and for scripts such as Arabic, Russian or Chinese." },
    { title: "Download the searchable PDF", text: "Click 'Make searchable & download' and wait: a page takes up to ten seconds on a computer, longer on a phone. Then open the file and search for a word with Ctrl+F." },
  ],
};

const FAQS = [
  {
    question: "What does OCR do to my PDF?",
    answer:
      "A scan is only a picture, so you can't search it or copy from it. This tool reads the words in the picture and puts them behind it as invisible text. The pages look exactly the same, but Ctrl+F finds words, and you can select and copy them.",
  },
  {
    question: "Which languages can it read?",
    answer:
      "English, Spanish, French, German, Portuguese, Italian, Russian, Arabic, Hindi and Simplified Chinese. Choose the languages that are in the document, up to three. With the wrong language the result is poor.",
  },
  {
    question: "Can it read handwriting?",
    answer: "No, not reliably. It is made for printed and typed text. A clear, straight scan at 200 dpi or more gives the best result. Check names and numbers that matter, because OCR can misread characters.",
  },
  {
    question: "What happens to pages that already have text?",
    answer:
      "They are left alone. If someone has run OCR on the file before and the result was bad, choose 'Replace earlier OCR text' to have those pages read again.",
  },
  {
    question: "I want the text, not a PDF. Is there a tool for that?",
    answer: "Yes. Image to Text gives you the plain text of a scan or photo, and PDF to Word turns a scan into a document you can edit.",
  },
  {
    question: "Is my scan uploaded?",
    answer:
      "No. The text is recognized in your browser with the open-source Tesseract engine. The engine and the language data are downloaded from this site the first time, then kept by your browser. A long document can take several minutes on a phone.",
  },
];

export default function OcrPdfPage() {
  const { language } = useLanguage();
  const { open, opening, error, setError, openFile, close } = usePdf();
  const [chosen, setChosen] = useState<OcrLanguage[] | null>(null);
  const [again, setAgain] = useState(false);
  const [upright, setUpright] = useState(true);
  const [progress, setProgress] = useState<OcrPdfProgress | null>(null);
  const [result, setResult] = useState<OcrPdfResult | null>(null);
  const running = useRef<AbortController | null>(null);
  const busy = progress !== null;

  useEffect(() => () => running.current?.abort(), []);

  const usual = SITE_LANGUAGE[language];
  const languages = chosen ?? (usual ? ["eng", usual] : ["eng"]);
  const toggle = (code: OcrLanguage) => {
    setResult(null);
    if (languages.includes(code)) return languages.length > 1 && setChosen(languages.filter((c) => c !== code));
    if (languages.length >= MAX_OCR_LANGUAGES) return setError(`Choose up to ${MAX_OCR_LANGUAGES} languages. Fewer languages give a better result.`);
    setError(null);
    setChosen([...languages, code]);
  };

  const reset = () => {
    running.current?.abort();
    close();
    setResult(null);
    setAgain(false);
  };
  const name = open ? namedAfter(open.file.name, "_searchable") : "";
  const save = (bytes: Uint8Array) => downloadBlob(bytes, name);

  const run = async () => {
    if (!open) return;
    const controller = new AbortController();
    running.current = controller;
    setProgress({ page: 1, pageCount: open.pdf.numPages });
    setError(null);
    setResult(null);
    try {
      const { ocrPdf } = await import("@/lib/pdf/ocr-pdf");
      const made = await ocrPdf(open.bytes, open.file.name, { languages, again, upright, signal: controller.signal, onProgress: setProgress });
      if (controller.signal.aborted) return;
      if (made.bytes) save(made.bytes);
      setResult(made);
    } catch (reason) {
      if (!(reason instanceof OcrCancelled)) setError(messageOf(reason, "The text in this PDF couldn't be read. Try again."));
    } finally {
      setProgress(null);
    }
  };

  const loading = progress?.loading !== undefined && progress.loading < 1;
  const list = (numbers: number[]) => `${numbers.length === 1 ? "Page" : "Pages"} ${formatPageList(numbers)}`;

  return (
    <ToolLayout
      toolId="ocrPdf"
      title="OCR PDF – Make Scans Searchable"
      description="Turn a scanned PDF into one you can search, select and copy from. The pages look the same, and the file never leaves your device."
      howTo={HOW_TO}
      faqs={FAQS}
    >
      <div className="space-y-5">
        {!open && (
          <>
            <FileDropzone accept="application/pdf,.pdf" onFilesSelected={openFile} />
            {error && !opening && <ErrorNote>{error}</ErrorNote>}
          </>
        )}
        {open && (
          <Workspace>
            <FileHeader name={open.file.name} detail={`${fileSize(open.file.size)} • ${pages(open.pdf.numPages)}`} onClose={reset} disabled={busy} />
            <Panel title="Language of the text" icon={Languages}>
              <p className="text-xs text-slate-500 dark:text-slate-400">Choose only the languages that are in the document, up to {MAX_OCR_LANGUAGES}.</p>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Languages">
                {OCR_LANGUAGES.map(({ code, label }) => {
                  const on = languages.includes(code);
                  return (
                    <button
                      key={code}
                      type="button"
                      aria-pressed={on}
                      disabled={busy}
                      onClick={() => toggle(code)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                        on
                          ? "border-rose-600 bg-rose-600 text-white"
                          : "border-slate-200 bg-white text-slate-700 hover:border-rose-300 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                      }`}
                    >
                      {on && <CheckIcon className="h-3.5 w-3.5" aria-hidden="true" />}
                      {label}
                    </button>
                  );
                })}
              </div>
            </Panel>
            <Panel>
              <Check
                label="Turn sideways scans upright"
                checked={upright}
                disabled={busy}
                onChange={(on) => {
                  setUpright(on);
                  setResult(null);
                }}
              />
              <Check
                label="Replace earlier OCR text"
                hint="Use this when the file has been through OCR before and searching it finds the wrong words."
                checked={again}
                disabled={busy}
                onChange={(on) => {
                  setAgain(on);
                  setResult(null);
                }}
              />
            </Panel>
            {error && <ErrorNote>{error}</ErrorNote>}
            {progress && (
              <div className="space-y-3">
                <Waiting
                  text={loading ? "Loading the OCR engine…" : `Reading page ${progress.page} of ${progress.pageCount}…`}
                  share={loading ? progress.loading : (progress.page - 1) / progress.pageCount}
                />
                {loading && <p className="text-[11px] text-slate-500 dark:text-slate-400">The first time, the engine and language data are downloaded (a few MB).</p>}
                <QuietButton label="Cancel" onClick={() => running.current?.abort()} />
              </div>
            )}
            {!progress && !result?.bytes && <MainButton icon={FileSearch} label="Make searchable & download" onClick={run} />}
            {result && !result.bytes && (
              <Note tone={result.nothingFound.length ? "warning" : "plain"}>
                {result.nothingFound.length === 0 ? (
                  <p>Every page of this PDF has text already, so there is nothing to add. You can search it as it is.{!again && " If the search finds the wrong words, choose 'Replace earlier OCR text' and try again."}</p>
                ) : (
                  <p>
                    No printed text could be read {result.hadText.length ? `on ${list(result.nothingFound).toLowerCase()}. The other pages have text already.` : "in this PDF."} Check that the right language is chosen. Handwriting and
                    very blurred scans can&apos;t be read.
                  </p>
                )}
              </Note>
            )}
            {result?.bytes && (
              <Finished
                message={`"${name}" has been downloaded. You can search, select and copy its text.`}
                onDownload={() => result.bytes && save(result.bytes)}
                onReset={reset}
                resetLabel="Open another PDF"
              >
                {(result.hadText.length > 0 || result.nothingFound.length > 0 || result.turned.length > 0) && (
                  <Note>
                    {result.turned.length > 0 && <p>{list(result.turned)}: turned upright.</p>}
                    {result.hadText.length > 0 && <p>{list(result.hadText)}: had text already and stayed the same.</p>}
                    {result.nothingFound.length > 0 && <p>{list(result.nothingFound)}: no text found.</p>}
                  </Note>
                )}
                {result.confidence < 75 && (
                  <Note tone="warning">
                    <p>The scan was hard to read, so expect mistakes. Check that the right language is chosen, or scan the page again: straight, sharp and at 300 dpi.</p>
                  </Note>
                )}
                <details className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900">
                  <summary className="cursor-pointer font-semibold text-slate-700 dark:text-slate-200">Show the text that was found</summary>
                  <pre dir="auto" className="mt-3 max-h-72 overflow-auto font-sans whitespace-pre-wrap text-slate-600 dark:text-slate-300">
                    {result.text}
                  </pre>
                </details>
              </Finished>
            )}
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Need the text itself? Use{" "}
              <Link href="/tools/image-to-text" className="font-semibold text-rose-600 hover:underline dark:text-rose-400">
                Image to Text
              </Link>{" "}
              or{" "}
              <Link href="/pdf-to-word" className="font-semibold text-rose-600 hover:underline dark:text-rose-400">
                PDF to Word
              </Link>
              .
            </p>
          </Workspace>
        )}
      </div>
    </ToolLayout>
  );
}
