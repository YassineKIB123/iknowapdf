"use client";

import { ToolSuccessAlert } from "@/components/common/ToolSuccessAlert";
import React, { useState } from "react";
import { ToolLayout } from "@/components/tools/ToolLayout";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { useLanguage } from "@/context/LanguageContext";
import { downloadBlob } from "@/lib/pdf/pdf-utils";
import {
  ShieldAlert,
  FileText,
  Download,
  Loader2,
  Trash2,
  AlertCircle,
  Sparkles,
  CheckSquare,
} from "lucide-react";

interface PdfMetadataSnapshot {
  title: string;
  author: string;
  subject: string;
  creator: string;
  producer: string;
  keywords: string;
  creationDate: string;
  modDate: string;
  pageCount: number;
  formFieldCount: number;
}

export default function SanitizePdfPage() {
  const { t } = useLanguage();
  const [file, setFile] = useState<File | null>(null);
  const [meta, setMeta] = useState<PdfMetadataSnapshot | null>(null);
  const [stripInfoDict, setStripInfoDict] = useState(true);
  const [stripXmpAndRebuildXref, setStripXmpAndRebuildXref] = useState(true);
  const [flattenForms, setFlattenForms] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const hasSelectedOptions = stripInfoDict || stripXmpAndRebuildXref || flattenForms;

  const handleFileSelected = async (files: File[]) => {
    const selected = files[0];
    if (!selected) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const bytes = await selected.arrayBuffer();
      const { PDFDocument } = await import("pdf-lib");
      const pdfDoc = await PDFDocument.load(bytes, { updateMetadata: false });
      let fieldCount = 0;
      try {
        fieldCount = pdfDoc.getForm().getFields().length;
      } catch {
        fieldCount = 0;
      }
      setFile(selected);
      setFlattenForms(fieldCount > 0);
      setMeta({
        title: pdfDoc.getTitle() || "(None)",
        author: pdfDoc.getAuthor() || "(None)",
        subject: pdfDoc.getSubject() || "(None)",
        creator: pdfDoc.getCreator() || "(None)",
        producer: pdfDoc.getProducer() || "(None)",
        keywords: pdfDoc.getKeywords() || "(None)",
        creationDate: pdfDoc.getCreationDate()?.toISOString().split("T")[0] || "(None)",
        modDate: pdfDoc.getModificationDate()?.toISOString().split("T")[0] || "(None)",
        pageCount: pdfDoc.getPageCount(),
        formFieldCount: fieldCount,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not inspect PDF metadata.";
      setErrorMessage(msg);
      setFile(null);
      setMeta(null);
    }
  };

  const handleSanitizeAndDownload = async () => {
    if (!file || isProcessing || !hasSelectedOptions) return;
    setIsProcessing(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const { sanitizePdf } = await import("@/lib/pdf/sanitize-pdf");
      const outBytes = await sanitizePdf(await file.arrayBuffer(), {
        stripInfoDict,
        stripXmpAndRebuildXref,
        flattenForms,
      });
      const outName = `sanitized_${file.name}`;
      downloadBlob(outBytes, outName);
      const changes = [
        stripInfoDict && "Removed document information.",
        stripXmpAndRebuildXref && "Removed XMP and rebuilt the PDF.",
        flattenForms && "Flattened fillable form fields.",
      ].filter(Boolean);
      setSuccessMessage(`Saved "${outName}". ${changes.join(" ")}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to sanitize PDF.";
      setErrorMessage(msg);
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <ToolLayout
      toolId="sanitize"
      title="Sanitize PDF, Strip Metadata & Flatten Forms Online"
      description="Remove PDF author details, timestamps, XMP metadata and old revisions in your browser. You can also flatten fillable forms."
      faqs={[
        {
          question: "What hidden metadata and history does this sanitizer remove?",
          answer:
            "Choose which information to remove. Purge /Info removes author details and timestamps. Rebuild /XRef & Strip XMP removes XMP and private application data from the document, pages and embedded resources, then writes a fresh file.",
        },
        {
          question: "Can I keep my fillable PDF form editable?",
          answer:
            "Yes. Leave Flatten Interactive Forms unchecked to keep your fields and their values editable. Select it to make the filled values part of the page.",
        },
        {
          question: "Does sanitizing metadata reduce visual quality?",
          answer:
            "No. All vector fonts, mathematical paths, and embedded page images are copied losslessly without re-compression.",
        },
      ]}
    >
      <div className="space-y-6">
        {!file && (
          <FileDropzone
            accept="application/pdf,.pdf"
            multiple={false}
            onFilesSelected={handleFileSelected}
          />
        )}
        {file && meta && (
          <div className="space-y-6 rounded-2xl border border-slate-200 bg-slate-50/60 p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900/60">
            <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-rose-100 bg-rose-50 text-rose-600 dark:border-rose-900/40 dark:bg-rose-950/40 dark:text-rose-400">
                  <FileText className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-slate-900 dark:text-white">
                    {file.name}
                  </p>
                  <p className="font-mono text-xs text-slate-500">
                    {meta.pageCount} Pages • {meta.formFieldCount} Form Fields •{" "}
                    {(file.size / 1024).toFixed(1)} KB
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => {
                  setFile(null);
                  setMeta(null);
                  setErrorMessage(null);
                  setSuccessMessage(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{t.common.remove}</span>
              </button>
            </div>

            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                <ShieldAlert className="h-4 w-4 text-rose-600" />
                <span>Detected Hidden Metadata Fields</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                {[
                  { label: "Author", val: meta.author },
                  { label: "Title", val: meta.title },
                  { label: "Creator App", val: meta.creator },
                  { label: "PDF Producer", val: meta.producer },
                  { label: "Subject", val: meta.subject },
                  { label: "Keywords", val: meta.keywords },
                  { label: "Created Date", val: meta.creationDate },
                  { label: "Modified Date", val: meta.modDate },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-lg border border-slate-100 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-950"
                  >
                    <span className="block text-[10px] font-bold uppercase text-slate-400">
                      {item.label}
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {item.val}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Sanitization & Flattening Options */}
            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                <CheckSquare className="h-4 w-4 text-rose-600" />
                <span>Sanitization & Structural Rebuild Options</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 cursor-pointer dark:border-slate-800 dark:bg-slate-950">
                  <input
                    type="checkbox"
                    checked={stripInfoDict}
                    onChange={(e) => setStripInfoDict(e.target.checked)}
                    disabled={isProcessing}
                    className="mt-0.5 accent-rose-600"
                  />
                  <div>
                    <span className="font-bold text-slate-900 dark:text-white block">
                      Purge /Info Dictionary
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 text-[11px]">
                      Wipe Author, Creator, Producer, Title, and creation timestamps.
                    </span>
                  </div>
                </label>
                <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 cursor-pointer dark:border-slate-800 dark:bg-slate-950">
                  <input
                    type="checkbox"
                    checked={stripXmpAndRebuildXref}
                    onChange={(e) => setStripXmpAndRebuildXref(e.target.checked)}
                    disabled={isProcessing}
                    className="mt-0.5 accent-rose-600"
                  />
                  <div>
                    <span className="font-bold text-slate-900 dark:text-white block">
                      Rebuild /XRef & Strip XMP
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 text-[11px]">
                      Remove XMP and private application data, then rewrite the file without old revisions.
                    </span>
                  </div>
                </label>
                <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 cursor-pointer dark:border-slate-800 dark:bg-slate-950">
                  <input
                    type="checkbox"
                    checked={flattenForms}
                    onChange={(e) => setFlattenForms(e.target.checked)}
                    disabled={isProcessing || meta.formFieldCount === 0}
                    className="mt-0.5 accent-rose-600"
                  />
                  <div>
                    <span className="font-bold text-slate-900 dark:text-white block">
                      Flatten Interactive Forms ({meta.formFieldCount})
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 text-[11px]">
                      Bake fillable /AcroForm inputs permanently into static page streams.
                    </span>
                  </div>
                </label>
              </div>
            </div>

            {errorMessage && (
              <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-700">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
            )}
            {successMessage && <ToolSuccessAlert message={successMessage} />}
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
              <span className="text-xs text-slate-500 flex items-center gap-1.5 font-medium">
                <Sparkles className="h-3.5 w-3.5 text-rose-600" />
                <span>Applies the selected options in your browser.</span>
              </span>
              <button
                type="button"
                onClick={handleSanitizeAndDownload}
                disabled={isProcessing || !hasSelectedOptions}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 hover:bg-rose-500 px-6 py-2.5 text-sm font-semibold text-white shadow-md shadow-rose-600/20 disabled:opacity-40 transition-all"
              >
                {isProcessing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-white" />
                    <span>{t.toolUi.sanitize.sanitizing}</span>
                  </>
                ) : (
                  <>
                    <Download className="h-4 w-4 text-white" />
                    <span>{t.toolUi.sanitize.sanitizeBtn}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </ToolLayout>
  );
}
