"use client";

import { ToolSuccessAlert } from "@/components/common/ToolSuccessAlert";

import React, { useState, useEffect, useRef } from "react";
import { ToolLayout } from "@/components/tools/ToolLayout";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { NumberInput } from "@/components/tools/parts";
import { useWords } from "@/components/tools/parts/useWords";
import { useLanguage } from "@/context/LanguageContext";
import type { Chapter } from "@/lib/pdf/split-plan";
import {
  splitPDF,
  splitPDFIntoFiles,
  getPDFPageCount,
  parsePageRangeString,
  downloadBlob,
  loadPdfJs,
  PDFJS_DOC_OPTIONS,
} from "@/lib/pdf/pdf-utils";
import {
  Scissors,
  FileText,
  Loader2,
  AlertCircle,
  Trash2,
  Layers,
  Check,
} from "lucide-react";
import { canvasBlob } from "@/lib/background";

type SplitMode = "single" | "ranges" | "every" | "size" | "bookmarks";

interface PageThumb {
  pageNumber: number;
  url: string;
}

export default function SplitPdfPage() {
  const { t, language } = useLanguage();
  const [file, setFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState<number | null>(null);
  const [rangeString, setRangeString] = useState<string>("");
  const [thumbs, setThumbs] = useState<PageThumb[]>([]);
  const [mode, setMode] = useState<SplitMode>("single");
  const [everyN, setEveryN] = useState(1);
  const [maxMb, setMaxMb] = useState(5);
  /** The parts that the bookmarks give; null while they are read. */
  const [chapters, setChapters] = useState<Chapter[] | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  /** Changes with every file, so thumbnails of a file that was replaced are thrown away. */
  const loadId = useRef(0);

  const [isLoadingDoc, setIsLoadingDoc] = useState(false);
  const [isSplitting, setIsSplitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const thumbsRef = useRef<PageThumb[]>([]);
  useEffect(() => {
    thumbsRef.current = thumbs;
  }, [thumbs]);

  useEffect(() => {
    return () => {
      loadId.current = -1;
      thumbsRef.current.forEach((thumb) => URL.revokeObjectURL(thumb.url));
    };
  }, []);

  const handleFileSelected = async (files: File[]) => {
    const selected = files[0];
    if (!selected) return;

    thumbs.forEach((thumb) => URL.revokeObjectURL(thumb.url));
    setThumbs([]);
    setChapters(null);
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsLoadingDoc(true);
    const current = ++loadId.current;

    try {
      const count = await getPDFPageCount(selected);
      setFile(selected);
      setPageCount(count);
      setRangeString(`1-${count}`);

      // Asynchronously load interactive page thumbnails for click-to-toggle page selection
      loadPdfJs()
        .then(async (pdfjs) => {
          const buffer = await selected.arrayBuffer();
          const pdf = await pdfjs.getDocument({ data: buffer, ...PDFJS_DOC_OPTIONS }).promise;
          import("@/lib/pdf/split-plan")
            .then(({ readChapters }) => readChapters(pdf))
            .catch(() => [])
            .then((found) => loadId.current === current && setChapters(found));
          const urls: PageThumb[] = [];
          const canvas = document.createElement("canvas");

          try {
            for (let i = 1; i <= pdf.numPages && loadId.current === current; i++) {
              const page = await pdf.getPage(i);
              const viewport = page.getViewport({ scale: 0.35 });
              canvas.width = viewport.width;
              canvas.height = viewport.height;
              const ctx = canvas.getContext("2d");
              if (ctx) {
                await page.render({ canvasContext: ctx, viewport }).promise;
                const blob = await canvasBlob(canvas, "image/jpeg", 0.72);
                if (blob && loadId.current === current) {
                  urls.push({ pageNumber: i, url: URL.createObjectURL(blob) });
                  // Show pages as they are ready instead of making long files wait.
                  if (i <= 12 || i % 12 === 0 || i === pdf.numPages) setThumbs([...urls]);
                }
              }
            }
          } finally {
            canvas.width = 0;
            canvas.height = 0;
            if (pdf && typeof pdf.destroy === "function") {
              pdf.destroy().catch(() => {});
            }
          }
        })
        .catch(() => {});
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Failed to open PDF. It may be password-protected or corrupted.";
      setErrorMessage(msg);
      setFile(null);
      setPageCount(null);
    } finally {
      setIsLoadingDoc(false);
    }
  };

  const handleClear = () => {
    loadId.current++;
    thumbs.forEach((thumb) => URL.revokeObjectURL(thumb.url));
    setThumbs([]);
    setFile(null);
    setPageCount(null);
    setRangeString("");
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  const handlePresetAll = () => {
    if (!pageCount) return;
    setRangeString(`1-${pageCount}`);
  };

  const handlePresetOdd = () => {
    if (!pageCount) return;
    const odds: number[] = [];
    for (let i = 1; i <= pageCount; i += 2) odds.push(i);
    setRangeString(odds.join(", "));
  };

  const handlePresetEven = () => {
    if (!pageCount) return;
    const evens: number[] = [];
    for (let i = 2; i <= pageCount; i += 2) evens.push(i);
    if (evens.length === 0) {
      setErrorMessage("This PDF has only one page, so there are no even pages.");
      return;
    }
    setRangeString(evens.join(", "));
  };

  const handlePresetFirstPage = () => {
    setRangeString("1");
  };

  const getSelectedSet = (): Set<number> => {
    if (!pageCount || !rangeString.trim()) return new Set();
    try {
      const indices = parsePageRangeString(rangeString, pageCount);
      return new Set(indices.map((i) => i + 1));
    } catch {
      return new Set();
    }
  };

  const togglePageSelection = (pageNumber: number) => {
    if (!pageCount) return;
    const current = getSelectedSet();
    if (current.has(pageNumber)) {
      current.delete(pageNumber);
    } else {
      current.add(pageNumber);
    }
    const sorted = Array.from(current).sort((a, b) => a - b);
    setRangeString(sorted.join(", "));
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  const selectedSet = getSelectedSet();
  const extractedCount = selectedSet.size > 0 ? selectedSet.size : null;

  /** Pages of each output file for the two ZIP modes. */
  const getFileGroups = (): number[][] => {
    if (!pageCount) return [];
    if (mode === "bookmarks") return (chapters ?? []).map((chapter) => chapter.pages);
    if (mode === "ranges") {
      return rangeString
        .split(",")
        .filter((part) => part.trim())
        .map((part) => parsePageRangeString(part, pageCount));
    }
    const size = Math.max(1, Math.floor(everyN) || 1);
    return Array.from({ length: Math.ceil(pageCount / size) }, (_, i) =>
      Array.from({ length: Math.min(size, pageCount - i * size) }, (_, k) => i * size + k)
    );
  };
  const fileCount = (() => {
    try {
      return getFileGroups().length;
    } catch {
      return 0;
    }
  })();

  const tr = useWords();
  const modes: { id: SplitMode; title: string; hint: string }[] = [
    {
      id: "single",
      title: tr("One new PDF", "Un seul PDF", "Un solo PDF", "Один PDF", "ملف PDF واحد"),
      hint: tr("Keep only the pages you pick", "Garder les pages choisies", "Conserva las páginas elegidas", "Только выбранные страницы", "الصفحات المختارة فقط"),
    },
    {
      id: "ranges",
      title: tr("One file per range", "Un fichier par plage", "Un archivo por rango", "Файл на каждый диапазон", "ملف لكل نطاق"),
      hint: tr("1-3, 4-6 gives two PDFs", "1-3, 4-6 donne deux PDF", "1-3, 4-6 da dos PDF", "1-3, 4-6 даёт два PDF", "1-3, 4-6 يعطي ملفين"),
    },
    {
      id: "every",
      title: tr("Split every few pages", "Découper régulièrement", "Dividir cada pocas páginas", "Делить через равные части", "تقسيم كل عدة صفحات"),
      hint: tr("Same number of pages per file", "Même nombre de pages par fichier", "Mismo número de páginas por archivo", "Поровну страниц в файле", "نفس عدد الصفحات لكل ملف"),
    },
    {
      id: "size",
      title: tr("Split by file size", "Découper par taille", "Dividir por tamaño", "Делить по размеру", "تقسيم حسب الحجم"),
      hint: tr("Every file small enough to email", "Chaque fichier assez léger pour un e-mail", "Cada archivo cabe en un correo", "Каждый файл пройдёт в письмо", "كل ملف صغير بما يكفي للبريد"),
    },
    {
      id: "bookmarks",
      title: tr("Split at bookmarks", "Découper aux signets", "Dividir por marcadores", "Делить по закладкам", "تقسيم عند الإشارات المرجعية"),
      hint: chapters?.length === 0
        ? tr("This PDF has no bookmarks", "Ce PDF n'a pas de signets", "Este PDF no tiene marcadores", "В этом PDF нет закладок", "لا توجد إشارات مرجعية في هذا الملف")
        : tr("One file per chapter", "Un fichier par chapitre", "Un archivo por capítulo", "Файл на каждую главу", "ملف لكل فصل"),
    },
  ];

  const handleSplit = async () => {
    if (!file || !pageCount) return;

    setIsSplitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const baseName = file.name.replace(/\.pdf$/i, "");
      if (mode !== "single") {
        let groups = getFileGroups();
        let parts: Uint8Array[];
        let extra = "";
        if (mode === "size") {
          const { splitBySize } = await import("@/lib/pdf/split-plan");
          const sized = await splitBySize(file, maxMb * 1024 * 1024, (now, total) => setProgress(`${t.toolUi.split.page} ${now} / ${total}`));
          groups = sized.parts.map((part) => part.pages);
          parts = sized.parts.map((part) => part.bytes);
          if (sized.tooLarge.length) extra = ` Larger than ${maxMb} MB on ${sized.tooLarge.length === 1 ? "its" : "their"} own: page ${sized.tooLarge.map((page) => page + 1).join(", ")}. Compress the PDF first to make ${sized.tooLarge.length === 1 ? "it" : "them"} smaller.`;
          if (parts.length === 1) {
            setErrorMessage(`This PDF is already ${extra ? "a single page" : `under ${maxMb} MB`}, so there is nothing to split.`);
            return;
          }
        } else parts = await splitPDFIntoFiles(file, groups, (now, total) => setProgress(`${now} / ${total}`));
        const JSZip = (await import("jszip")).default;
        const zip = new JSZip();
        const digits = String(pageCount).length;
        const pad = (n: number) => String(n).padStart(digits, "0");
        parts.forEach((bytes, i) => {
          const [first, last] = [groups[i][0] + 1, groups[i][groups[i].length - 1] + 1];
          const pages = groups[i].length === 1 ? `page_${pad(first)}` : `pages_${pad(first)}-${pad(last)}`;
          const chapter = mode === "bookmarks" ? chapters?.[i].title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim().slice(0, 80) : "";
          const number = String(i + 1).padStart(String(parts.length).length, "0");
          zip.file(chapter ? `${number} ${chapter}.pdf` : `${mode === "ranges" || mode === "bookmarks" ? `${number}_` : ""}${baseName}_${pages}.pdf`, bytes);
        });
        const zipName = `${baseName}_split.zip`;
        downloadBlob(await zip.generateAsync({ type: "blob" }), zipName, "application/zip");
        setSuccessMessage(`Saved "${zipName}" with ${parts.length} PDF file${parts.length === 1 ? "" : "s"}.${extra}`);
        return;
      }
      const splitBytes = await splitPDF(file, rangeString);
      const outputFilename = `${baseName}_pages.pdf`;

      downloadBlob(splitBytes, outputFilename);
      setSuccessMessage(
        `Saved "${outputFilename}" with ${extractedCount ?? 0} page${extractedCount === 1 ? "" : "s"}.`
      );
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "An unexpected error occurred while splitting the document.";
      setErrorMessage(msg);
    } finally {
      setIsSplitting(false);
      setProgress(null);
    }
  };

  return (
    <ToolLayout toolId="split"
      title="Split PDF & Extract Pages Online"
      description="Extract specific page ranges, odd or even sheets, or click page thumbnails visually to build a custom PDF locally in your browser."
      faqs={[
        {
          question: "How can I extract specific pages from a large PDF?",
          answer:
            "Upload your PDF and either type custom page ranges (such as '1-3, 5, 8-10') or click directly on the visual page thumbnails to toggle which pages you want to include before clicking 'Split & Download PDF'.",
        },
        {
          question: "Can I extract only odd or even pages from a scanned PDF?",
          answer:
            "Yes. Use the 'Odd Pages' or 'Even Pages' quick preset buttons to automatically select alternating pages, which is ideal for fixing single-sided duplex scans.",
        },
        {
          question: "Can I split a PDF by bookmarks or by file size?",
          answer:
            "Yes. If the PDF has bookmarks, you can save every chapter as its own file, named after the bookmark. You can also set a largest size, such as 5 MB for an email, and get as many parts as needed.",
        },
        {
          question: "Is my original PDF file modified when I split it?",
          answer:
            "No. Your original file on your computer or phone remains untouched. Our tool generates a brand-new, watermark-free PDF containing only your selected pages.",
        },
        {
          question: "How fast is client-side PDF splitting?",
          answer:
            "Because there is zero file uploading or downloading from remote cloud servers, extracting pages from even a 200-page PDF takes less than a second in your browser.",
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

        {isLoadingDoc && (
          <div className="flex items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-8 text-slate-500 dark:border-slate-800 dark:bg-slate-900/40">
            <Loader2 className="h-5 w-5 animate-spin text-rose-600" />
            <span className="text-sm font-semibold">Reading document structure...</span>
          </div>
        )}

        {!file && errorMessage && (
          <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        {file && pageCount !== null && (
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
                  <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                    {language === "AR" ? "إجمالي الصفحات:" : language === "FR" ? "Total pages :" : language === "ES" ? "Páginas totales:" : language === "RU" ? "Всего страниц:" : "Total Pages:"} <span className="text-rose-600 dark:text-rose-400 font-bold">{pageCount}</span>
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleClear}
                disabled={isSplitting}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 transition-colors"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{t.common.clear}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {modes.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={mode === m.id}
                  disabled={m.id === "bookmarks" && !chapters?.length}
                  onClick={() => {
                    setMode(m.id);
                    setErrorMessage(null);
                    setSuccessMessage(null);
                  }}
                  className={`rounded-xl border p-3 text-left rtl:text-right transition-all disabled:cursor-not-allowed disabled:opacity-50 ${
                    mode === m.id
                      ? "border-rose-500 bg-rose-50/60 ring-2 ring-rose-500/20 dark:border-rose-500 dark:bg-rose-950/40"
                      : "border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900"
                  }`}
                >
                  <span className="block text-sm font-bold text-slate-900 dark:text-white">{m.title}</span>
                  <span className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">{m.hint}</span>
                </button>
              ))}
            </div>

            {mode === "every" && (
              <label className="flex flex-wrap items-center gap-3 text-sm font-semibold text-slate-700 dark:text-slate-300">
                <span>{tr("Pages per file", "Pages par fichier", "Páginas por archivo", "Страниц в файле", "عدد الصفحات لكل ملف")}</span>
                <input
                  type="number"
                  min={1}
                  max={pageCount}
                  value={everyN}
                  onChange={(e) => {
                    setEveryN(Math.max(1, Math.min(pageCount, Math.floor(Number(e.target.value)) || 1)));
                    setSuccessMessage(null);
                  }}
                  className="w-24 rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-rose-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                />
                <span className="font-mono text-xs text-rose-600 dark:text-rose-400">{fileCount} PDF</span>
              </label>
            )}

            {mode === "size" && (
              <label className="flex flex-wrap items-center gap-3 text-sm font-semibold text-slate-700 dark:text-slate-300">
                <span>{tr("Largest file", "Taille maximale", "Tamaño máximo", "Не больше", "أكبر حجم للملف")}</span>
                <NumberInput
                  value={maxMb}
                  min={0.1}
                  max={2000}
                  decimals={1}
                  disabled={isSplitting}
                  onChange={(value) => {
                    setMaxMb(value);
                    setSuccessMessage(null);
                  }}
                  className="max-w-24"
                />
                <span>MB</span>
                <span className="font-mono text-xs font-normal text-slate-500 dark:text-slate-400">
                  {tr("This PDF", "Ce PDF", "Este PDF", "Этот PDF", "هذا الملف")}: {(file.size / 1024 / 1024).toFixed(2)} MB
                </span>
              </label>
            )}

            {mode === "bookmarks" && chapters && (
              <ol className="max-h-72 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-white p-3 text-xs dark:border-slate-800 dark:bg-slate-900" data-testid="chapters">
                {chapters.map((chapter, i) => (
                  <li key={chapter.pages[0]} className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate font-semibold text-slate-800 dark:text-slate-200">
                      {i + 1}. {chapter.title || tr("Pages before the first bookmark", "Pages avant le premier signet", "Páginas antes del primer marcador", "Страницы до первой закладки", "الصفحات قبل أول إشارة مرجعية")}
                    </span>
                    <span dir="ltr" className="shrink-0 font-mono text-slate-500 dark:text-slate-400">
                      {chapter.pages[0] + 1}
                      {chapter.pages.length > 1 ? `–${chapter.pages[chapter.pages.length - 1] + 1}` : ""}
                    </span>
                  </li>
                ))}
              </ol>
            )}

            {(mode === "single" || mode === "ranges") && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  {t.toolUi.split.rangeTitle}
                </label>
                {mode === "ranges" && fileCount > 0 && (
                  <span className="text-xs font-mono font-bold text-rose-600 dark:text-rose-400">{fileCount} PDF</span>
                )}
                {mode === "single" && extractedCount !== null && (
                  <span className="text-xs font-mono font-bold text-rose-600 dark:text-rose-400">
                    {language === "AR" ? `سيتم استخراج ${extractedCount} من ${pageCount} صفحة` : `Will extract ${extractedCount} of ${pageCount} pages`}
                  </span>
                )}
              </div>

              <input
                type="text"
                value={rangeString}
                onChange={(e) => {
                  setRangeString(e.target.value);
                  setErrorMessage(null);
                  setSuccessMessage(null);
                }}
                placeholder={t.toolUi.split.rangePlaceholder}
                className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 font-mono text-sm text-slate-900 placeholder-slate-400 focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-500/15 dark:border-slate-800 dark:bg-slate-950 dark:text-white"
              />

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs text-slate-500 flex items-center gap-1 font-medium">
                  <Layers className="h-3.5 w-3.5 text-rose-600" /> {language === "AR" ? "خيارات سريعة:" : language === "FR" ? "Préréglages :" : language === "ES" ? "Preajustes:" : language === "RU" ? "Шаблоны:" : "Quick Presets:"}
                </span>

                <button
                  type="button"
                  onClick={handlePresetAll}
                  className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:border-rose-400 hover:text-rose-600 transition-colors"
                >
                  {language === "AR" ? `الكل (${pageCount})` : `All (${pageCount})`}
                </button>

                <button
                  type="button"
                  onClick={handlePresetOdd}
                  className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:border-rose-400 hover:text-rose-600 transition-colors"
                >
                  {language === "AR" ? "الصفحات الفردية" : language === "FR" ? "Pages impaires" : language === "ES" ? "Páginas impares" : language === "RU" ? "Нечетные" : "Odd Pages"}
                </button>

                <button
                  type="button"
                  onClick={handlePresetEven}
                  className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:border-rose-400 hover:text-rose-600 transition-colors"
                >
                  {language === "AR" ? "الصفحات الزوجية" : language === "FR" ? "Pages paires" : language === "ES" ? "Páginas pares" : language === "RU" ? "Четные" : "Even Pages"}
                </button>

                <button
                  type="button"
                  onClick={handlePresetFirstPage}
                  className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:border-rose-400 hover:text-rose-600 transition-colors"
                >
                  {language === "AR" ? "الصفحة الأولى فقط" : language === "FR" ? "Première page" : language === "ES" ? "Primera página" : language === "RU" ? "Только 1-я стр." : "First Page Only"}
                </button>
              </div>
            </div>
            )}

            {/* Interactive Visual Page Picker */}
            {mode === "single" && thumbs.length > 0 && (
              <div className="space-y-2.5 pt-2">
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  {language === "AR" ? "انقر على مصغرة أي صفحة لتحديدها أو استبعادها:" : "Click any page thumbnail to include or exclude it:"}
                </p>
                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-3 max-h-80 overflow-y-auto p-1">
                  {thumbs.map((thumb) => {
                    const isSelected = selectedSet.has(thumb.pageNumber);
                    return (
                      <button
                        key={thumb.pageNumber}
                        type="button"
                        onClick={() => togglePageSelection(thumb.pageNumber)}
                        className={`relative flex flex-col items-center rounded-xl border p-2 transition-all ${
                          isSelected
                            ? "border-rose-600 bg-rose-50/50 ring-2 ring-rose-500/20 dark:border-rose-500 dark:bg-rose-950/30"
                            : "border-slate-200 bg-white opacity-60 hover:opacity-100 dark:border-slate-800 dark:bg-slate-950"
                        }`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={thumb.url}
                          alt={`Page ${thumb.pageNumber}`}
                          className="h-24 w-auto object-contain rounded shadow-2xs"
                        />
                        <span className="mt-1.5 font-mono text-[10px] font-bold text-slate-700 dark:text-slate-300">
                          {t.toolUi.split.page} {thumb.pageNumber}
                        </span>
                        {isSelected && (
                          <span className="absolute top-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-rose-600 text-white shadow-xs">
                            <Check className="h-3 w-3" />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {errorMessage && (
              <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
            )}

            {successMessage && (
              <ToolSuccessAlert message={successMessage} />
            )}

            <div className="flex justify-end pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={handleSplit}
                disabled={isSplitting || ((mode === "single" || mode === "ranges") && !rangeString.trim())}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 hover:bg-rose-500 px-6 py-2.5 text-sm font-semibold text-white shadow-md shadow-rose-600/20 disabled:cursor-not-allowed disabled:opacity-40 transition-all"
              >
                {isSplitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-white" />
                    <span>{progress ?? t.toolUi.split.extracting}</span>
                  </>
                ) : (
                  <>
                    <Scissors className="h-4 w-4 text-white" />
                    <span>{t.toolUi.split.splitBtn}</span>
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