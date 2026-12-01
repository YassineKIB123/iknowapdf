"use client";

import { ToolSuccessAlert } from "@/components/common/ToolSuccessAlert";

import React, { useState } from "react";
import { ToolLayout } from "@/components/tools/ToolLayout";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { useLanguage } from "@/context/LanguageContext";
import {
  wordToPDF,
  excelToPDF,
  powerpointToPDF,
  textToPDF,
  pdfToWord,
  pdfToExcel,
  pdfToPowerPoint,
  pdfToText,
} from "@/lib/pdf/universal-converter";
import { imagesToPDF, downloadBlob } from "@/lib/pdf/pdf-utils";
import { ToolType } from "@/lib/pseo/pseo-data";
import { OCR_LANGUAGES, type OcrLanguage } from "@/lib/ocr/ocr";
import { formatPageList, type ReadPdfProgress } from "@/lib/pdf/pdf-text";
import {
  FileText,
  FileSpreadsheet,
  Presentation,
  FileCode,
  Download,
  Loader2,
  AlertCircle,
  Trash2,
  FileType,
  Layers,
} from "lucide-react";

type TargetFormat = "pdf" | "docx" | "xlsx" | "pptx" | "txt" | "pdfa";

const FORMAT_NAMES: Record<TargetFormat, string> = {
  pdf: "PDF",
  docx: "Word",
  xlsx: "Excel",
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
  const { t, language } = useLanguage();
  const [file, setFile] = useState<File | null>(null);
  const [selectedFormat, setSelectedFormat] = useState<TargetFormat>(() =>
    getInitialFormat(initialToolType)
  );
  const [isConverting, setIsConverting] = useState(false);
  const [progressStatus, setProgressStatus] = useState<string>("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [ocrLanguage, setOcrLanguage] = useState<"auto" | OcrLanguage>("auto");

  const getFileCategory = (
    fileName: string
  ): "pdf" | "word" | "excel" | "powerpoint" | "text" | "image" | "unknown" => {
    const ext = fileName.split(".").pop()?.toLowerCase();
    if (ext === "pdf") return "pdf";
    if (["docx", "doc"].includes(ext || "")) return "word";
    if (["xlsx", "xls", "csv"].includes(ext || "")) return "excel";
    if (["pptx", "ppt"].includes(ext || "")) return "powerpoint";
    if (["txt", "md", "json", "rtf"].includes(ext || "")) return "text";
    if (["png", "jpg", "jpeg", "webp"].includes(ext || "")) return "image";
    return "unknown";
  };

  const handleFileSelected = (files: File[]) => {
    const selected = files[0];
    if (!selected) return;

    setErrorMessage(null);
    setSuccessMessage(null);
    setFile(selected);

    const cat = getFileCategory(selected.name);
    if (cat === "pdf") {
      if (initialToolType === "pdf-to-excel") setSelectedFormat("xlsx");
      else if (initialToolType === "pdf-to-powerpoint") setSelectedFormat("pptx");
      else if (initialToolType === "pdf-to-text") setSelectedFormat("txt");
      else setSelectedFormat("docx");
    } else {
      setSelectedFormat("pdf");
    }
  };

  const handleClear = () => {
    setFile(null);
    setErrorMessage(null);
    setSuccessMessage(null);
    setProgressStatus("");
  };

  const handleConvert = async () => {
    if (!file) return;

    setIsConverting(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    setProgressStatus("Reading file structures...");

    try {
      const category = getFileCategory(file.name);
      const baseName = file.name.replace(/\.[^/.]+$/, "");

      if (selectedFormat === "pdf") {
        setProgressStatus("Compiling to PDF...");
        let pdfBytes: Uint8Array;

        if (category === "word") {
          pdfBytes = await wordToPDF(file);
        } else if (category === "excel") {
          pdfBytes = await excelToPDF(file);
        } else if (category === "powerpoint") {
          setProgressStatus("Rendering PowerPoint slides to PDF...");
          pdfBytes = await powerpointToPDF(file);
        } else if (category === "image") {
          pdfBytes = await imagesToPDF([file], {
            orientation: "portrait",
            margin: 0,
            pageSize: "fit",
          });
        } else {
          pdfBytes = await textToPDF(file);
        }

        const outName = `${baseName}_converted.pdf`;
        downloadBlob(pdfBytes, outName);
        setSuccessMessage(`Success! Converted "${file.name}" to "${outName}".`);
      } else {
        // Scanned pages and pages with broken fonts are read with OCR.
        const readOpts = {
          ocrLanguages:
            ocrLanguage === "auto"
              ? undefined
              : ocrLanguage === "eng"
                ? (["eng"] as OcrLanguage[])
                : ([ocrLanguage, "eng"] as OcrLanguage[]),
          onProgress: (p: ReadPdfProgress) => {
            if (p.ocrLoading !== undefined) {
              setProgressStatus(`Loading the OCR engine and language data... ${Math.round(p.ocrLoading * 100)}%`);
            } else if (p.ocr) {
              setProgressStatus(`Page ${p.page} of ${p.pageCount}: reading text from the page image (OCR)...`);
            } else {
              setProgressStatus(`Reading page ${p.page} of ${p.pageCount}...`);
            }
          },
        };
        let ocrNote = "";
        const noteOcr = (r: { ocrPages: number[]; ocrLanguages: OcrLanguage[] }) => {
          if (r.ocrPages.length === 0) return;
          const names = r.ocrLanguages
            .map((code) => OCR_LANGUAGES.find((l) => l.code === code)?.label || code)
            .join(" + ");
          const pages = r.ocrPages.length === 1 ? "Page" : "Pages";
          ocrNote = ` Used OCR (${names}) on ${pages.toLowerCase()} ${formatPageList(r.ocrPages)}. Check the recognized text for mistakes.`;
        };

        if (selectedFormat === "docx") {
          const docx = await pdfToWord(file, readOpts);
          noteOcr(docx);
          const docxBlob = docx.result;
          downloadBlob(
            docxBlob,
            `${baseName}.docx`,
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          );
        } else if (selectedFormat === "xlsx") {
          const xlsx = await pdfToExcel(file, readOpts);
          noteOcr(xlsx);
          const xlsxBlob = xlsx.result;
          downloadBlob(
            xlsxBlob,
            `${baseName}.xlsx`,
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          );
        } else if (selectedFormat === "pptx") {
          setProgressStatus("Generating slide presentation...");
          const pptxBlob = await pdfToPowerPoint(file);
          downloadBlob(
            pptxBlob,
            `${baseName}.pptx`,
            "application/vnd.openxmlformats-officedocument.presentationml.presentation"
          );
        } else if (selectedFormat === "txt") {
          const txt = await pdfToText(file, readOpts);
          noteOcr(txt);
          const text = txt.result;
          const textBlob = new Blob([text], { type: "text/plain" });
          downloadBlob(textBlob, `${baseName}.txt`, "text/plain");
        } else if (selectedFormat === "pdfa") {
          setProgressStatus("Flattening forms & optimizing streams...");
          const bytes = await file.arrayBuffer();
          const { PDFDocument } = await import("pdf-lib");
          const srcDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
          try {
            srcDoc.getForm().flatten();
          } catch {}
          srcDoc.setProducer("iKnowAPDF");
          srcDoc.setModificationDate(new Date());
          const pdfBytes = await srcDoc.save({ useObjectStreams: true });
          const blob = new Blob([pdfBytes as unknown as BlobPart], { type: "application/pdf" });
          downloadBlob(blob, `${baseName}-flattened.pdf`, "application/pdf");
        }

        setSuccessMessage(
          `Success! Finished converting "${file.name}" to .${selectedFormat}.${ocrNote}`
        );
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Failed to convert document.";
      setErrorMessage(msg);
    } finally {
      setIsConverting(false);
      setProgressStatus("");
    }
  };

  const isPdf = file ? getFileCategory(file.name) === "pdf" : false;

  const PDF_OPTIONS: ConversionOption[] = [
    {
      id: "docx",
      label: "Microsoft Word",
      ext: ".docx",
      desc: "Editable text with support for simple tables, columns and images",
      icon: FileText,
    },
    {
      id: "xlsx",
      label: "Microsoft Excel",
      ext: ".xlsx",
      desc: "Structured spreadsheet data and rows",
      icon: FileSpreadsheet,
    },
    {
      id: "pptx",
      label: "PowerPoint",
      ext: ".pptx",
      desc: "Formatted 16:9 slide deck presentation",
      icon: Presentation,
    },
    {
      id: "txt",
      label: "Plain Text",
      ext: ".txt",
      desc: "Clean raw text extraction",
      icon: FileCode,
    },
    {
      id: "pdfa",
      label: "Flattened Archive PDF",
      ext: ".pdf",
      desc: "Flattens form fields and optimizes streams for storage (not certified PDF/A)",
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
            "You can convert PDF documents into Microsoft Word (.docx), Excel spreadsheets (.xlsx), PowerPoint slide decks (.pptx), and Plain Text (.txt), or convert DOCX, XLSX, CSV, PPTX, TXT, Markdown, and images directly into PDF.",
        },
        {
          question: "Does PDF to Word and Excel conversion happen on my device?",
          answer:
            "Yes. Our converter parses PDF text coordinates, rows, and paragraphs directly inside your browser memory using JavaScript, without uploading sensitive business spreadsheets or resumes to any server.",
        },
        {
          question: "Does the converter support non-English languages and Unicode?",
          answer:
            "Yes. Our rendering pipeline supports full UTF-8 Unicode scripts, including Latin, Cyrillic, Arabic, and accented European characters.",
        },
      ]}
    >
      <div className="space-y-6">
        {!file && (
          <FileDropzone
            accept=".pdf,.docx,.xlsx,.xls,.csv,.pptx,.txt,.md,.png,.jpg,.jpeg,.webp"
            multiple={false}
            onFilesSelected={handleFileSelected}
          />
        )}

        {file && (
          <div className="space-y-6 rounded-2xl border border-slate-200 bg-slate-50/60 p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900/60">
            <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-rose-100 bg-rose-50 text-rose-600 dark:border-rose-900/40 dark:bg-rose-950/40 dark:text-rose-400">
                  <FileType className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-slate-900 dark:text-white">
                    {file.name}
                  </p>
                  <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                    Type:{" "}
                    <span className="text-rose-600 dark:text-rose-400 uppercase font-bold">
                      {getFileCategory(file.name)}
                    </span>{" "}
                    • {(file.size / 1024).toFixed(1)} KB
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleClear}
                disabled={isConverting}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-850 transition-colors shadow-2xs"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{t.common.clear}</span>
              </button>
            </div>

            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                <Layers className="h-4 w-4 text-rose-600" />
                <span>{language === "AR" ? "حدد صيغة التحويل المطلوبة" : language === "FR" ? "Sélectionnez le format de sortie" : language === "ES" ? "Selecciona el formato de salida" : language === "RU" ? "Выберите выходной формат" : "Select Target Output Format"}</span>
              </div>

              {!isPdf && (
                <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-4 flex items-center justify-between dark:border-rose-900/50 dark:bg-rose-950/30">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-rose-600 text-white">
                      <FileType className="h-5 w-5" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                        Portable Document Format (.pdf)
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Compile into a standard, Unicode-ready PDF document
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-mono text-rose-600 dark:text-rose-400 font-bold uppercase border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900 px-2.5 py-1 rounded-md shadow-2xs">
                    Target Output
                  </span>
                </div>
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
                        onClick={() => setSelectedFormat(opt.id)}
                        className={`flex items-start gap-3 rounded-xl border p-4 text-left transition-all ${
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

            {isPdf && (selectedFormat === "docx" || selectedFormat === "xlsx" || selectedFormat === "txt") && (
              <label className="flex flex-col gap-1.5 text-xs text-slate-600 dark:text-slate-400 sm:flex-row sm:items-center sm:gap-3">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  Language of scanned pages
                </span>
                <select
                  value={ocrLanguage}
                  onChange={(e) => setOcrLanguage(e.target.value as "auto" | OcrLanguage)}
                  disabled={isConverting}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <option value="auto">Detect automatically</option>
                  {OCR_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
                <span>Used to read text from scans and images.</span>
              </label>
            )}

            {errorMessage && (
              <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-400">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
            )}

            {successMessage && (
              <ToolSuccessAlert message={successMessage} />
            )}

            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
              <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                {progressStatus || "Ready to process in browser memory."}
              </span>

              <button
                type="button"
                onClick={handleConvert}
                disabled={isConverting}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 hover:bg-rose-500 px-6 py-2.5 text-sm font-semibold text-white shadow-md shadow-rose-600/20 disabled:cursor-not-allowed disabled:opacity-40 transition-all"
              >
                {isConverting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-white" />
                    <span>{t.toolUi.convert.converting}</span>
                  </>
                ) : (
                  <>
                    <Download className="h-4 w-4 text-white" />
                    <span>{t.toolUi.convert.convertBtn.replace("{format}", FORMAT_NAMES[selectedFormat])}</span>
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
