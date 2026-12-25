"use client";

import { ToolSuccessAlert } from "@/components/common/ToolSuccessAlert";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ToolLayout } from "@/components/tools/ToolLayout";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { Check, ErrorNote, messageOf } from "@/components/tools/parts";
import { AddMore } from "@/components/tools/parts/AddMore";
import { useWords } from "@/components/tools/parts/useWords";
import { useLanguage } from "@/context/LanguageContext";
import { packFiles } from "@/lib/image/picture";
import { convertPdf } from "@/lib/pdf/universal-converter";
import { downloadBlob, mergePDFs } from "@/lib/pdf/pdf-utils";
import { CONVERT_ACCEPT, convertPicker, NEWER_FORMAT } from "@/lib/file-types";
import { formatPageList } from "@/lib/pdf/layout/read-pages";
import { ToolType } from "@/lib/pseo/pseo-data";
import { OCR_LANGUAGES, type OcrLanguage } from "@/lib/ocr/ocr";
import {
  FileText,
  FileSpreadsheet,
  Presentation,
  FileCode,
  Download,
  Loader2,
  Sheet,
  Trash2,
  FileType,
  Layers,
} from "lucide-react";

type TargetFormat = "pdf" | "docx" | "xlsx" | "csv" | "pptx" | "txt" | "pdfa";

const FORMAT_NAMES: Record<TargetFormat, string> = {
  pdf: "PDF",
  docx: "Word",
  xlsx: "Excel",
  csv: "CSV",
  pptx: "PowerPoint",
  txt: "TXT",
  pdfa: "PDF",
};

interface ConversionOption {
  id: TargetFormat;
  label: string;
  ext: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface Job {
  id: number;
  file: File;
  result?: { name: string; blob: Blob };
  notes?: string[];
  error?: string;
}

let serial = 0;

const PDF_TYPE = { type: "application/pdf" };
const IMAGE_FILE = /\.(png|jpe?g|jfif|webp|gif|bmp|avif|heic|heif)$/i;
const extensionOf = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";
/** Some programs save new Office files, which are ZIP archives, under the old name. */
const isZip = async (file: File) => (await file.slice(0, 2).text()) === "PK";
const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? ""));

interface UniversalConverterPageProps {
  initialToolType?: ToolType;
}

function getInitialFormat(toolType?: ToolType): TargetFormat {
  if (toolType === "pdf-to-word") return "docx";
  if (toolType === "pdf-to-excel") return "xlsx";
  if (toolType === "pdf-to-powerpoint") return "pptx";
  if (toolType === "pdf-to-text") return "txt";
  return "pdf";
}

export default function UniversalConverterPage({
  initialToolType,
}: UniversalConverterPageProps = {}) {
  const { t } = useLanguage();
  const say = useWords();
  const text = t.toolUi.convert;
  const [jobs, setJobs] = useState<Job[]>([]);
  const [selectedFormat, setSelectedFormat] = useState<TargetFormat>(() => {
    const initial = getInitialFormat(initialToolType);
    return initial === "pdf" ? "docx" : initial;
  });
  const [together, setTogether] = useState(false);
  const [working, setWorking] = useState<number | null>(null);
  const [progressStatus, setProgressStatus] = useState<string>("");
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [ocrLanguage, setOcrLanguage] = useState<"auto" | OcrLanguage>("auto");
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const isConverting = working !== null;
  const isPdf = jobs.some((job) => extensionOf(job.file.name) === "pdf");
  const allToPdf = jobs.length > 0 && !isPdf;
  const oneFile = allToPdf && jobs.length > 1 && together;
  const formatOf = (file: File): TargetFormat => (extensionOf(file.name) === "pdf" ? selectedFormat : "pdf");

  const update = (id: number, change: Partial<Job>) => setJobs((list) => list.map((job) => (job.id === id ? { ...job, ...change } : job)));
  /** Other settings: the results no longer belong to them. */
  const forget = () => {
    setSuccessMessage(null);
    setJobs((list) => list.map(({ id, file }) => ({ id, file })));
  };

  const handleFilesSelected = async (files: File[]) => {
    setSuccessMessage(null);
    const added = await Promise.all(
      files.map(async (file): Promise<Job> => {
        const ext = extensionOf(file.name);
        const newer = NEWER_FORMAT[ext];
        const old = /^(doc|dot|ppt|pps|pot)$/.test(ext);
        const error = newer && !(old && (await isZip(file))) ? fill(old ? text.oldFormat : text.otherFormat, { old: ext, ext, new: newer }) : undefined;
        return { id: ++serial, file, error };
      })
    );
    setJobs((list) => [...list, ...added]);
  };

  /** Converts one file. Empty when it was canceled. */
  const convert = async (file: File, format: TargetFormat, signal: AbortSignal): Promise<Pick<Job, "result" | "notes">> => {
    const baseName = file.name.replace(/\.[^/.]+$/, "");
    const found: string[] = [];
    if (format === "pdf") {
      let bytes: Uint8Array;
      if (IMAGE_FILE.test(file.name)) {
        const { imagesToPDF } = await import("@/lib/pdf/images-to-pdf");
        bytes = await imagesToPDF([file], { orientation: "auto", margin: 0, pageSize: "fit" });
      } else {
        const { officeToPdf } = await import("@/lib/pdf/office");
        setProgressStatus(text.writing);
        const pdf = await officeToPdf(file);
        bytes = pdf.bytes;
        if (pdf.skippedImages) found.push(fill(text.skippedImages, { count: pdf.skippedImages }));
        if (pdf.hiddenSlides) found.push(fill(text.hiddenSlides, { count: pdf.hiddenSlides }));
      }
      return { result: { name: `${baseName}.pdf`, blob: new Blob([bytes as BlobPart], PDF_TYPE) }, notes: found };
    }
    if (format === "pdfa") {
      setProgressStatus(text.writing);
      const { flattenForm } = await import("@/lib/pdf/sanitize-pdf");
      const { bytes, fields } = await flattenForm(file);
      if (!fields) found.push(text.noFields);
      return { result: { name: `${baseName}-flattened.pdf`, blob: new Blob([bytes as BlobPart], PDF_TYPE) }, notes: found };
    }
    // Scanned pages and pages with broken fonts are read with OCR.
    const { blob, ocrPages, ocrLanguages, unreadPages } = await convertPdf(file, format, {
      ocrLanguages: ocrLanguage === "auto" ? undefined : ocrLanguage === "eng" ? ["eng"] : [ocrLanguage, "eng"],
      signal,
      onWriting: () => setProgressStatus(text.writing),
      onProgress: (p) => {
        if (p.ocrLoading !== undefined) setProgressStatus(fill(text.loadingOcr, { percent: Math.round(p.ocrLoading * 100) }));
        else setProgressStatus(fill(p.ocr ? text.ocrPage : text.readingPage, { page: p.page, total: p.pageCount }));
      },
    });
    const kept = format === "docx" || format === "pptx" ? unreadPages : [];
    const read = ocrPages.filter((n) => !unreadPages.includes(n));
    if (read.length) {
      const languages = ocrLanguages.map((code) => OCR_LANGUAGES.find((l) => l.code === code)?.label || code).join(" + ");
      found.push(fill(text.ocrNote, { languages, pages: formatPageList(read) }));
    }
    if (unreadPages.length) found.push(fill(kept.length ? text.unreadPicture : text.unreadText, { pages: formatPageList(unreadPages) }));
    return { result: { name: `${baseName}.${format}`, blob }, notes: found };
  };

  const handleConvert = async () => {
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;
    forget();

    try {
      const made: { name: string; blob: Blob }[] = [];
      for (const { id, file } of jobs) {
        setWorking(id);
        setProgressStatus(text.opening);
        try {
          const done = await convert(file, formatOf(file), signal);
          if (signal.aborted) return;
          update(id, done);
          if (done.result) made.push(done.result);
        } catch (err: unknown) {
          if (signal.aborted) return;
          update(id, { error: messageOf(err, "The file could not be converted.") });
        }
      }
      if (!made.length) return;
      let save = made[0];
      if (made.length > 1) {
        setProgressStatus(text.writing);
        if (oneFile) {
          const bytes = await mergePDFs(made.map(({ name, blob }) => ({ file: new File([blob], name, PDF_TYPE) })), { bookmarks: true, frontSides: false });
          save = { name: "documents.pdf", blob: new Blob([bytes as BlobPart], PDF_TYPE) };
        } else save = await packFiles(made, "converted_files.zip");
        if (signal.aborted) return;
      }
      downloadBlob(save.blob, save.name, save.blob.type);
      setSuccessMessage(fill(text.done, { name: save.name }));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setWorking(null);
        setProgressStatus("");
      }
    }
  };

  const cancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setWorking(null);
    setProgressStatus("");
  };

  const PDF_OPTIONS: ConversionOption[] = [
    {
      id: "docx",
      label: "Microsoft Word",
      ext: ".docx",
      desc: text.wordDesc,
      icon: FileText,
    },
    {
      id: "xlsx",
      label: "Microsoft Excel",
      ext: ".xlsx",
      desc: text.excelDesc,
      icon: FileSpreadsheet,
    },
    {
      id: "csv",
      label: "CSV",
      ext: ".csv",
      desc: say("The same rows and columns as plain data, for any program", "Les mêmes lignes et colonnes en données simples, pour tout programme", "Las mismas filas y columnas como datos simples, para cualquier programa", "Те же строки и столбцы простыми данными, для любой программы", "نفس الصفوف والأعمدة كبيانات بسيطة لأي برنامج"),
      icon: Sheet,
    },
    {
      id: "pptx",
      label: "PowerPoint",
      ext: ".pptx",
      desc: text.slidesDesc,
      icon: Presentation,
    },
    {
      id: "txt",
      label: "Plain Text",
      ext: ".txt",
      desc: text.textDesc,
      icon: FileCode,
    },
    {
      id: "pdfa",
      label: text.flatLabel,
      ext: ".pdf",
      desc: text.flatDesc,
      icon: Layers,
    },
  ];

  return (
    <ToolLayout toolId="convert"
      title="Universal PDF Converter — Word, Excel, PPTX & Text"
      description="Convert PDF files to editable Word (.docx), Excel (.xlsx), PowerPoint (.pptx), and Plain Text—or compile Office documents into PDF 100% locally in your browser."
      faqs={[
        {
          question: "Which file formats does the Universal Converter support?",
          answer:
            "You can convert PDF documents into Word (.docx), Excel (.xlsx), CSV, PowerPoint (.pptx) and plain text (.txt). The other way round, DOCX, XLSX, XLS, CSV, PPTX, TXT, Markdown and image files become PDF. Old .doc and .ppt files have to be saved as .docx or .pptx first.",
        },
        {
          question: "Does PDF to Word and Excel conversion happen on my device?",
          answer:
            "Yes. The converter reads the text, tables and pictures of the PDF inside your browser and builds the new file there. Nothing is uploaded to a server.",
        },
        {
          question: "Can I convert several files at once?",
          answer:
            "Yes. Add as many files as you like and convert them in one go. You get a ZIP with all results, and every file also has its own download button. Office files and pictures can be put into one PDF instead.",
        },
        {
          question: "Does the converter support non-English languages and Unicode?",
          answer:
            "Yes. Latin, Cyrillic, Greek, Arabic and accented European text is supported in both directions.",
        },
        {
          question: "Can it convert scanned PDFs?",
          answer:
            "Yes. Pages that are only a picture are read with OCR in 10 languages. Clear scans work well, but always check the recognized text. A page that can't be read clearly stays a picture in Word and PowerPoint files.",
        },
      ]}
    >
      <div className="space-y-6">
        {jobs.length === 0 && (
          <FileDropzone
            accept={CONVERT_ACCEPT}
            picker={convertPicker(initialToolType)}
            multiple
            onFilesSelected={(files) => void handleFilesSelected(files)}
          />
        )}

        {jobs.length > 0 && (
          <div className="space-y-6 rounded-2xl border border-slate-200 bg-slate-50/60 p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900/60">
            <ul className="space-y-2">
              {jobs.map((job) => (
                <li key={job.id} data-testid="job" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-rose-100 bg-rose-50 text-rose-600 dark:border-rose-900/40 dark:bg-rose-950/40 dark:text-rose-400">
                        {working === job.id ? <Loader2 className="h-5 w-5 animate-spin" /> : <FileType className="h-5 w-5" />}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-slate-900 dark:text-white">{job.file.name}</p>
                        <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                          <span className="text-rose-600 dark:text-rose-400 uppercase font-bold">{extensionOf(job.file.name)}</span> • {(job.file.size / 1024).toFixed(1)} KB
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {job.result && jobs.length > 1 && (
                        <button
                          type="button"
                          aria-label={`${t.common.download} ${job.result.name}`}
                          onClick={() => downloadBlob(job.result!.blob, job.result!.name, job.result!.blob.type)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:border-slate-700 dark:bg-slate-900 dark:text-emerald-400"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">{t.common.download}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setSuccessMessage(null);
                          setJobs((list) => list.filter(({ id }) => id !== job.id));
                        }}
                        disabled={isConverting}
                        aria-label={`${t.common.remove} ${job.file.name}`}
                        className="rounded-lg border border-slate-200 bg-white p-2 text-slate-500 hover:text-rose-600 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  {job.error && (
                    <ErrorNote>
                      {job.error}
                      {job.error.includes("password-protected") && (
                        <>
                          {" "}
                          <Link href="/tools/unlock-pdf" className="font-semibold underline">
                            {t.site.unlockPdf}
                          </Link>
                        </>
                      )}
                    </ErrorNote>
                  )}
                  {job.notes && job.notes.length > 0 && (
                    <ul className="space-y-1 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                      {job.notes.map((note) => (
                        <li key={note}>{note}</li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
            <AddMore
              label={say("Add more files", "Ajouter des fichiers", "Añadir más archivos", "Добавить ещё файлы", "إضافة ملفات أخرى")}
              accept={CONVERT_ACCEPT}
              picker={convertPicker(initialToolType)}
              disabled={isConverting}
              onFiles={(files) => void handleFilesSelected(files)}
            />

            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                <Layers className="h-4 w-4 text-rose-600" />
                <span>{text.chooseFormat}</span>
              </div>

              {allToPdf && (
                <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-4 flex items-center justify-between dark:border-rose-900/50 dark:bg-rose-950/30">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-rose-600 text-white">
                      <FileType className="h-5 w-5" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                        PDF (.pdf)
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {text.toPdfDesc}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {allToPdf && jobs.length > 1 && (
                <Check
                  checked={together}
                  disabled={isConverting}
                  onChange={(on) => {
                    setTogether(on);
                    forget();
                  }}
                  label={say("Put all files into one PDF", "Réunir tous les fichiers dans un seul PDF", "Unir todos los archivos en un solo PDF", "Собрать все файлы в один PDF", "جمع كل الملفات في ملف PDF واحد")}
                  hint={say("In the order of the list, with a bookmark for each file", "Dans l'ordre de la liste, avec un signet par fichier", "En el orden de la lista, con un marcador por archivo", "В порядке списка, с закладкой для каждого файла", "بترتيب القائمة، مع إشارة مرجعية لكل ملف")}
                />
              )}

              {isPdf && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {PDF_OPTIONS.map((opt) => {
                    const Icon = opt.icon;
                    const isSelected = selectedFormat === opt.id;

                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={isSelected}
                        disabled={isConverting}
                        onClick={() => {
                          setSelectedFormat(opt.id);
                          forget();
                        }}
                        className={`flex items-start gap-3 rounded-xl border p-4 text-left rtl:text-right transition-all disabled:opacity-60 ${
                          isSelected
                            ? "border-rose-500 bg-rose-50/60 ring-2 ring-rose-500/20 shadow-xs dark:border-rose-500 dark:bg-rose-950/40"
                            : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
                        }`}
                      >
                        <div
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                            isSelected
                              ? "border-rose-200 bg-rose-100 text-rose-600 dark:border-rose-800 dark:bg-rose-900/60 dark:text-rose-300"
                              : "border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-800 dark:text-slate-400"
                          }`}
                        >
                          <Icon className="h-4 w-4" />
                        </div>

                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-bold text-slate-900 dark:text-white">
                              {opt.label}
                            </span>
                            <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.2 font-mono text-[10px] text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                              {opt.ext}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-snug">
                            {opt.desc}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {isPdf && selectedFormat !== "pdfa" && (
              <label className="flex flex-col gap-1.5 text-xs text-slate-600 dark:text-slate-400 sm:flex-row sm:items-center sm:gap-3">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  {text.scanLanguage}
                </span>
                <select
                  value={ocrLanguage}
                  onChange={(e) => {
                    setOcrLanguage(e.target.value as "auto" | OcrLanguage);
                    forget();
                  }}
                  disabled={isConverting}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <option value="auto">{text.detectLanguage}</option>
                  {OCR_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
                <span>{text.scanHint}</span>
              </label>
            )}

            {successMessage && (
              <ToolSuccessAlert message={successMessage} />
            )}

            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
              <span className="text-xs text-slate-500 dark:text-slate-400 font-medium" aria-live="polite">
                {isConverting && jobs.length > 1 && `${jobs.findIndex((job) => job.id === working) + 1} / ${jobs.length} · `}
                {progressStatus}
              </span>

              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                {isConverting && (jobs.length > 1 || (isPdf && selectedFormat !== "pdfa")) && (
                  <button
                    type="button"
                    onClick={cancel}
                    className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
                  >
                    {text.cancel}
                  </button>
                )}
              <button
                type="button"
                onClick={() => void handleConvert()}
                disabled={isConverting}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 hover:bg-rose-500 px-6 py-2.5 text-sm font-semibold text-white shadow-md shadow-rose-600/20 disabled:cursor-not-allowed disabled:opacity-40 transition-all"
              >
                {isConverting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-white" />
                    <span>{text.converting}</span>
                  </>
                ) : (
                  <>
                    <Download className="h-4 w-4 text-white" />
                    <span>{text.convertBtn.replace("{format}", FORMAT_NAMES[isPdf ? selectedFormat : "pdf"])}{jobs.length > 1 && ` (${jobs.length})`}</span>
                  </>
                )}
              </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </ToolLayout>
  );
}
