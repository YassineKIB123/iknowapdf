"use client";

import { ToolSuccessAlert } from "@/components/common/ToolSuccessAlert";

import React, { useEffect, useRef, useState } from "react";
import { ToolLayout } from "@/components/tools/ToolLayout";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { FileListPreview, type ListedFile } from "@/components/tools/FileListPreview";
import { Check, inputClass, labelClass } from "@/components/tools/parts";
import { readCover } from "@/components/tools/parts/cover";
import { useWords } from "@/components/tools/parts/useWords";
import { mergePDFs, downloadBlob, parsePageRangeString } from "@/lib/pdf/pdf-utils";
import { useLanguage } from "@/context/LanguageContext";
import { PICTURE_ACCEPT } from "@/lib/file-types";
import {
  Combine,
  Loader2,
  Trash2,
  AlertCircle,
  ArrowDownAZ,
  ArrowUpDown,
} from "lucide-react";

let serial = 0;

export default function MergePdfPage() {
  const { t, language } = useLanguage();
  const say = useWords();
  const [files, setFiles] = useState<ListedFile[]>([]);
  const [name, setName] = useState("");
  const [bookmarks, setBookmarks] = useState(true);
  const [frontSides, setFrontSides] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const covers = useRef(new Map<number, string>());

  useEffect(() => {
    const made = covers.current;
    return () => made.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const clearMessages = () => {
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  const handleFilesSelected = async (newFiles: File[]) => {
    clearMessages();
    const added: ListedFile[] = newFiles.map((file) => ({ id: ++serial, file, range: "" }));
    setFiles((prev) => [...prev, ...added]);
    // The covers come one after the other. A file that can't be drawn may still merge.
    for (const { id, file } of added) {
      const cover = await readCover(file).catch(() => null);
      if (!cover) continue;
      covers.current.set(id, cover.url);
      setFiles((prev) => prev.map((item) => (item.id === id ? { ...item, cover: cover.url, pages: cover.pages } : item)));
    }
  };

  const handleRemoveFile = (index: number) => {
    setFiles((prev) => prev.filter((_, idx) => idx !== index));
    setSuccessMessage(null);
  };

  const handleMove = (from: number, to: number) => {
    setFiles((prev) => {
      const updated = [...prev];
      updated.splice(to, 0, ...updated.splice(from, 1));
      return updated;
    });
    setSuccessMessage(null);
  };

  /** "page 2" comes before "page 10". */
  const sortByName = () => {
    setFiles((prev) => [...prev].sort((a, b) => a.file.name.localeCompare(b.file.name, undefined, { numeric: true, sensitivity: "base" })));
    setSuccessMessage(null);
  };

  const handleClearAll = () => {
    setFiles([]);
    clearMessages();
  };

  const problems: Record<number, string> = {};
  let pageTotal = 0;
  for (const { id, pages, range } of files) {
    if (pages === undefined) continue;
    try {
      pageTotal += range.trim() ? parsePageRangeString(range, pages).length : pages;
    } catch (reason) {
      problems[id] = reason instanceof Error ? reason.message : String(reason);
    }
  }

  const handleMerge = async () => {
    if (files.length < 2) return;

    setIsProcessing(true);
    clearMessages();

    try {
      const mergedBytes = await mergePDFs(files.map(({ file, range }) => ({ file, pages: range })), { bookmarks, frontSides });
      const outputFilename = `${name.trim().replace(/\.pdf$/i, "").replace(/[\\/:*?"<>|]/g, "-") || "merged"}.pdf`;

      downloadBlob(mergedBytes, outputFilename);
      setSuccessMessage(
        language === "AR"
          ? `تم بنجاح! تم تحميل "${outputFilename}" بعد دمج ${files.length} مستندات.`
          : `Success! Downloaded "${outputFilename}" with ${files.length} documents merged.`
      );
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "An unexpected error occurred while merging your files.";
      setErrorMessage(message);
    } finally {
      setIsProcessing(false);
    }
  };

  const quiet =
    "inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 disabled:opacity-50 transition-colors";

  return (
    <ToolLayout
      toolId="merge"
      title="Merge PDF Documents Online"
      description="Combine PDFs and pictures into one document. Put the files in order, choose the pages you need from each one, and save. Nothing is uploaded."
      faqs={[
        {
          question: "How do I merge PDF files?",
          answer:
            "Add your files, put them in order with the arrows or sort them by name, and click the merge button. The new PDF starts with the first file of the list.",
        },
        {
          question: "Can I take only some pages of a file?",
          answer:
            "Yes. Type the pages next to the file name, for example 1-3, 8. Leave the field empty to take all of them.",
        },
        {
          question: "Can I merge pictures with PDFs?",
          answer:
            "Yes. Add JPG, PNG, WebP or HEIC pictures together with your PDFs. Each picture becomes a page.",
        },
        {
          question: "Are bookmarks, links and form fields kept?",
          answer:
            "Yes. The bookmarks of every file are kept, and links and fillable fields still work. You can also add a bookmark for each file, so readers can jump from one to the next.",
        },
        {
          question: "How many files can I merge?",
          answer:
            "There is no fixed limit. Your files stay on your device, so only its memory counts. Very large files may need a computer instead of a phone.",
        },
      ]}
    >
      <div className="space-y-6">
        <FileDropzone
          accept={`application/pdf,.pdf,${PICTURE_ACCEPT}`}
          multiple={true}
          onFilesSelected={(added) => void handleFilesSelected(added)}
        />

        {files.length > 0 && (
          <div className="space-y-6 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 sm:p-6 dark:border-slate-800 dark:bg-slate-900/60">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {t.toolUi.merge.queueTitle}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t.toolUi.merge.queueDesc}
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {files.length > 1 && (
                  <>
                    <button type="button" onClick={sortByName} disabled={isProcessing} className={quiet}>
                      <ArrowDownAZ className="h-3.5 w-3.5" />
                      <span>{say("Sort by name", "Trier par nom", "Ordenar por nombre", "По имени", "ترتيب بالاسم")}</span>
                    </button>
                    <button type="button" onClick={() => setFiles((prev) => [...prev].reverse())} disabled={isProcessing} className={quiet}>
                      <ArrowUpDown className="h-3.5 w-3.5" />
                      <span>{say("Reverse", "Inverser", "Invertir", "Наоборот", "عكس الترتيب")}</span>
                    </button>
                  </>
                )}
                <button type="button" onClick={handleClearAll} disabled={isProcessing} className={quiet}>
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{t.toolUi.merge.clearAll}</span>
                </button>
              </div>
            </div>

            <FileListPreview
              files={files}
              problems={problems}
              onRange={(id, range) => {
                setFiles((prev) => prev.map((item) => (item.id === id ? { ...item, range } : item)));
                setSuccessMessage(null);
              }}
              onRemove={handleRemoveFile}
              onMove={isProcessing ? undefined : handleMove}
            />

            {files.length > 1 && (
              <div className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 dark:border-slate-800 dark:bg-slate-900">
                <label className={`${labelClass} space-y-1.5`}>
                  <span className="block">{say("Name of the new PDF", "Nom du nouveau PDF", "Nombre del nuevo PDF", "Имя нового PDF", "اسم ملف PDF الجديد")}</span>
                  <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="merged" className={inputClass} />
                </label>
                <div className="space-y-3">
                  <Check
                    checked={bookmarks}
                    onChange={setBookmarks}
                    label={say("Bookmark for each file", "Un signet par fichier", "Un marcador por archivo", "Закладка для каждого файла", "إشارة مرجعية لكل ملف")}
                    hint={say("Jump to a file from the side panel of the PDF reader", "Pour aller à un fichier depuis le panneau du lecteur PDF", "Para ir a un archivo desde el panel del lector PDF", "Переход к файлу из боковой панели программы чтения", "للانتقال إلى ملف من اللوحة الجانبية لقارئ PDF")}
                  />
                  <Check
                    checked={frontSides}
                    onChange={setFrontSides}
                    label={say("Start each file on a new sheet", "Chaque fichier sur une nouvelle feuille", "Cada archivo en una hoja nueva", "Каждый файл с нового листа", "ابدأ كل ملف على ورقة جديدة")}
                    hint={say("Adds blank pages where they are needed for double-sided printing", "Ajoute des pages blanches si nécessaire pour l'impression recto verso", "Añade páginas en blanco si hacen falta para imprimir a doble cara", "Добавляет пустые страницы для двусторонней печати", "يضيف صفحات فارغة عند الحاجة للطباعة على الوجهين")}
                  />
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

            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
              <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                {files.length < 2
                  ? t.toolUi.merge.addMorePrompt.replace("{n}", String(2 - files.length))
                  : t.toolUi.merge.readyPrompt.replace("{n}", String(files.length))}
                {files.length > 1 && files.every((file) => file.pages !== undefined) && Object.keys(problems).length === 0 && (
                  <span className="font-mono"> · {say(`${pageTotal} pages`, `${pageTotal} pages`, `${pageTotal} páginas`, `страниц: ${pageTotal}`, `${pageTotal} صفحات`)}</span>
                )}
              </span>

              <button
                type="button"
                onClick={handleMerge}
                disabled={files.length < 2 || isProcessing || Object.keys(problems).length > 0}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 hover:bg-rose-500 px-6 py-2.5 text-sm font-semibold text-white shadow-md shadow-rose-600/20 disabled:cursor-not-allowed disabled:opacity-40 transition-all"
              >
                {isProcessing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-white" />
                    <span>{t.toolUi.merge.merging}</span>
                  </>
                ) : (
                  <>
                    <Combine className="h-4 w-4 text-white" />
                    <span>{t.toolUi.merge.mergeBtn} ({files.length})</span>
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
