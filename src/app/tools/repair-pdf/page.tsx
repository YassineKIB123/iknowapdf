"use client";

import React, { useEffect, useState } from "react";
import { CheckCircle2, Download, Wrench } from "lucide-react";
import Link from "next/link";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { ToolLayout, type HowTo } from "@/components/tools/ToolLayout";
import { ErrorNote, FileHeader, fileSize, Finished, MainButton, messageOf, namedAfter, Note, pages, Panel, Waiting, Workspace } from "@/components/tools/parts";
import { Pager, PageView } from "@/components/tools/parts/PageView";
import { downloadBlob, loadPdfJs, PDFJS_DOC_OPTIONS } from "@/lib/pdf/pdf-utils";
import type { Repaired } from "@/lib/pdf/repair-pdf";

const HOW_TO: HowTo = {
  heading: "How to repair a damaged PDF",
  steps: [
    { title: "Add the broken file", text: "Drop it into the box above, even if no program opens it. The tool looks at what is really in the file." },
    { title: "Read what was wrong", text: "You see which parts were broken, how many pages were found, and which pages may be incomplete." },
    { title: "Check the pages and download", text: "Look through the recovered pages, then download the repaired PDF. If pages are missing, try to get the file again from where it came from." },
  ],
};

const FAQS = [
  {
    question: "How do I repair a PDF that won't open?",
    answer:
      "Add the file. The tool checks it right away, rebuilds its structure and searches for pages that got lost. You see what was wrong and what the repaired pages look like before you download them.",
  },
  {
    question: "Why does a PDF get damaged?",
    answer:
      "Most often because a download or copy stopped halfway, a USB stick was pulled out too early, or an e-mail program changed the file. Sometimes the file isn't a PDF at all but a web page or Word file with the wrong name. The tool tells you when that is the case.",
  },
  {
    question: "Can every damaged PDF be repaired?",
    answer:
      "No. A broken index or page list can be rebuilt completely. If part of the file is missing, the content of that part is gone: you get back the pages that are still there. A file that is empty or full of zeros can't be recovered by any program.",
  },
  {
    question: "Will the repaired PDF look different?",
    answer:
      "Normally not. Text stays text, and pictures and links stay as they were. Only when nothing else works are the pages saved as pictures, and the tool tells you so.",
  },
  {
    question: "My PDF asks for a password. Is it damaged?",
    answer: "Probably not. A protected PDF is encrypted, not broken. Use Unlock PDF with the password first.",
  },
  { question: "Is my file uploaded?", answer: "No. The repair runs in your browser with the open-source qpdf engine. The file is never sent to a server." },
];

const list = (numbers: number[]) => (numbers.length > 12 ? `${numbers.slice(0, 12).join(", ")} and ${numbers.length - 12} more` : numbers.join(", "));

function outcome({ pageCount, expected, maybeMore }: Repaired): string {
  if (expected) return `${pageCount} of ${pages(expected)} could be recovered.`;
  if (pageCount === 1) return maybeMore ? "1 page was recovered." : "The page was recovered.";
  return `${maybeMore ? "" : "All "}${pages(pageCount)} were recovered.`;
}

export default function RepairPdfPage() {
  const [file, setFile] = useState<File | null>(null);
  const [step, setStep] = useState<{ text: string; share?: number } | null>(null);
  const [error, setError] = useState<{ message: string; help?: { href: string; label: string } } | null>(null);
  const [result, setResult] = useState<Repaired | null>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [saved, setSaved] = useState(false);

  useEffect(() => () => void pdf?.loadingTask.destroy(), [pdf]);

  const reset = () => {
    setFile(null);
    setStep(null);
    setError(null);
    setResult(null);
    setPdf(null);
    setPage(1);
    setSaved(false);
  };

  const repair = async ([added]: File[]) => {
    if (!added) return;
    reset();
    setFile(added);
    setStep({ text: "Reading the file…" });
    try {
      const { repairPdf } = await import("@/lib/pdf/repair-pdf");
      const made = await repairPdf(new Uint8Array(await added.arrayBuffer()), (text, share) => setStep({ text, share }));
      const pdfjs = await loadPdfJs();
      setPdf(await pdfjs.getDocument({ data: made.bytes.slice(), ...PDFJS_DOC_OPTIONS }).promise);
      setResult(made);
    } catch (reason) {
      const help = reason instanceof Error && "help" in reason ? (reason.help as { href: string; label: string } | undefined) : undefined;
      setError({ message: messageOf(reason, "This file couldn't be repaired."), help });
    } finally {
      setStep(null);
    }
  };

  const name = file ? namedAfter(file.name, "_repaired") : "";
  const save = () => {
    if (!result) return;
    downloadBlob(result.bytes, name);
    setSaved(true);
  };
  const healthy = result && !result.problems.length && !result.pictures;

  return (
    <ToolLayout
      toolId="repairPdf"
      title="Repair PDF"
      description="Fix a PDF that won't open or shows errors. The file is rebuilt in your browser, and you see the pages before you download them."
      howTo={HOW_TO}
      faqs={FAQS}
    >
      <div className="space-y-5">
        {!file && <FileDropzone accept="application/pdf,.pdf" skipPdfUnlock onFilesSelected={(files) => void repair(files)} title="Drop the damaged PDF here" description="It is checked right away. Your original file isn't changed." />}
        {file && (
          <Workspace>
            <FileHeader name={file.name} detail={`${fileSize(file.size)}${result ? ` • ${pages(result.pageCount)}` : ""}`} onClose={reset} disabled={Boolean(step)} />
            {step && <Waiting text={step.text} share={step.share} />}
            {error && (
              <ErrorNote>
                {error.message}
                {error.help && (
                  <>
                    {" "}
                    <Link href={error.help.href} className="font-semibold underline">
                      {error.help.label}
                    </Link>
                  </>
                )}
              </ErrorNote>
            )}
            {result && pdf && (
              <>
                {healthy ? (
                  <Panel title="No damage found" icon={CheckCircle2}>
                    <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                      All {pages(result.pageCount)} open without errors. If another program still refuses this file, try the freshly written copy. It helps with programs that are stricter than most.
                    </p>
                  </Panel>
                ) : (
                  <Panel title="What was wrong" icon={Wrench}>
                    <ul data-testid="problems" className="list-disc space-y-1.5 ps-5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                      {result.problems.map((problem) => (
                        <li key={problem}>{problem}</li>
                      ))}
                    </ul>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white" data-testid="outcome">
                      {outcome(result)}
                    </p>
                  </Panel>
                )}
                {(result.empty.length > 0 || result.damaged.length > 0 || result.pictures || result.expected || result.maybeMore) && (
                  <Note tone="warning">
                    {result.expected && <p>The other pages were in the part of the file that is missing. Only a new copy of the file can bring them back.</p>}
                    {result.maybeMore && <p>The end of the file is gone. If the document had more pages, only a new copy of the file can bring them back.</p>}
                    {result.empty.length > 0 && (
                      <p>
                        {result.empty.length === 1 ? "Page" : "Pages"} {list(result.empty)}: there is nothing on {result.empty.length === 1 ? "it" : "them"}. If something should be there, that part of the file is lost.
                      </p>
                    )}
                    {result.damaged.length > 0 && (
                      <p>
                        {result.damaged.length === 1 ? "Page" : "Pages"} {list(result.damaged)}: part of the content can&apos;t be read any more. Check {result.damaged.length === 1 ? "it" : "them"} below.
                      </p>
                    )}
                    {result.pictures && <p>The pages could only be saved as pictures. Their text can&apos;t be selected. Run OCR PDF on the result to make it searchable again.</p>}
                  </Note>
                )}
                <div className="space-y-3">
                  <div className="rounded-xl border border-slate-200 bg-slate-200/60 p-2 sm:p-5 dark:border-slate-800 dark:bg-slate-950">
                    <PageView pdf={pdf} page={page} tallest={0.7} />
                  </div>
                  <Pager page={page} count={result.pageCount} onChange={setPage} />
                </div>
                {!saved && <MainButton icon={Download} label={healthy ? "Download a fresh copy" : "Download the repaired PDF"} onClick={save} />}
                {saved && <Finished message={`"${name}" has been downloaded.`} onDownload={save} onReset={reset} resetLabel="Repair another PDF" />}
              </>
            )}
            {error && <MainButton icon={Wrench} label="Try another file" onClick={reset} />}
          </Workspace>
        )}
      </div>
    </ToolLayout>
  );
}
