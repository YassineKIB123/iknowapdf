"use client";

import React, { useState } from "react";
import { FileText, Trash2, ArrowUp, ArrowDown } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useWords } from "./parts/useWords";

export interface ListedFile {
  id: number;
  file: File;
  /** First page, as an object URL. */
  cover?: string;
  pages?: number;
  /** The chosen pages, such as "1-3, 8". Empty for all. */
  range: string;
}

interface FileListPreviewProps {
  files: ListedFile[];
  onRange: (id: number, range: string) => void;
  /** Ids of the files whose page list can't be used, with the reason. */
  problems: Record<number, string>;
  onRemove: (index: number) => void;
  onMove?: (from: number, to: number) => void;
}

function formatBytes(bytes: number, decimals = 1): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}

export function FileListPreview({
  files,
  onRange,
  problems,
  onRemove,
  onMove,
}: FileListPreviewProps) {
  const { language, t } = useLanguage();
  const say = useWords();
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null);

  if (files.length === 0) return null;

  const pageCount = (count: number) =>
    count === 1
      ? say("1 page", "1 page", "1 página", "1 страница", "صفحة واحدة")
      : say(`${count} pages`, `${count} pages`, `${count} páginas`, `Страниц: ${count}`, `${count} صفحات`);

  const totalSize = files.reduce((acc, { file }) => acc + file.size, 0);

  const selectedFilesLabel =
    language === "AR"
      ? `الملفات المحددة (${files.length})`
      : language === "FR"
        ? `Fichiers sélectionnés (${files.length})`
        : language === "ES"
          ? `Archivos seleccionados (${files.length})`
          : language === "RU"
            ? `Выбранные файлы (${files.length})`
            : `Selected Files (${files.length})`;

  const totalLabel =
    language === "AR"
      ? "الإجمالي:"
      : language === "FR"
        ? "Total :"
        : language === "ES"
          ? "Total:"
          : language === "RU"
            ? "Всего:"
            : "Total:";

  const moveUpLabel =
    language === "AR"
      ? "تحريك لأعلى"
      : language === "FR"
        ? "Monter"
        : language === "ES"
          ? "Subir"
          : language === "RU"
            ? "Переместить вверх"
            : "Move up";

  const moveDownLabel =
    language === "AR"
      ? "تحريك لأسفل"
      : language === "FR"
        ? "Descendre"
        : language === "ES"
          ? "Bajar"
          : language === "RU"
            ? "Переместить вниз"
            : "Move down";

  const removeLabel = t.common.remove;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400 px-1">
        <span>{selectedFilesLabel}</span>
        <span className="font-mono">{totalLabel} {formatBytes(totalSize)}</span>
      </div>

      <div className="space-y-2">
        {files.map(({ id, file, cover, pages, range }, idx) => (
          <div
            key={id}
            draggable={Boolean(onMove) && files.length > 1}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = "move";
              setDrag({ from: idx, over: idx });
            }}
            onDragOver={(e) => {
              if (!drag) return;
              e.preventDefault();
              if (drag.over !== idx) setDrag({ ...drag, over: idx });
            }}
            onDrop={(e) => {
              if (!drag) return;
              e.preventDefault();
              if (drag.from !== idx) onMove?.(drag.from, idx);
              setDrag(null);
            }}
            onDragEnd={() => setDrag(null)}
            className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border sm:flex-nowrap bg-white p-3 transition-colors dark:bg-slate-900 shadow-2xs ${onMove && files.length > 1 ? "cursor-grab" : ""} ${drag?.from === idx ? "opacity-40" : ""} ${
              drag && drag.over === idx && drag.from !== idx ? "border-rose-500 ring-2 ring-rose-500/30" : "border-slate-200 hover:border-slate-300 dark:border-slate-800"
            }`}
          >
            <div className="flex min-w-0 basis-full items-center gap-3 sm:flex-1 sm:basis-0">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-slate-50 font-mono text-[11px] font-bold text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                {idx + 1}
              </span>

              <div className="flex h-16 w-12 shrink-0 items-center justify-center overflow-hidden rounded border border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                {cover ? (
                  // eslint-disable-next-line @next/next/no-img-element -- made on this device
                  <img src={cover} alt="" draggable={false} className="max-h-full max-w-full object-contain" />
                ) : (
                  <FileText className="h-4 w-4" />
                )}
              </div>

              <div className="min-w-0">
                <p dir="auto" className="line-clamp-2 text-sm font-semibold text-slate-900 [overflow-wrap:anywhere] sm:block sm:truncate rtl:text-right dark:text-white">
                  {file.name}
                </p>
                <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                  {pages !== undefined && `${pageCount(pages)} · `}<bdi>{formatBytes(file.size)}</bdi>
                </p>
                {problems[id] && <p className="mt-0.5 text-xs text-red-700 dark:text-red-400">{problems[id]}</p>}
              </div>
            </div>

            {pages !== undefined && pages > 1 && (
              <label className="flex min-w-36 flex-1 items-center gap-2 text-xs font-semibold text-slate-600 sm:flex-none dark:text-slate-300">
                <span className="hidden sm:inline">{say("Pages", "Pages", "Páginas", "Страницы", "الصفحات")}</span>
                <input
                  type="text"
                  dir="ltr"
                  value={range}
                  placeholder={say("all pages, or 1-3, 8", "tout, ou p. 1-3, 8", "todas, o pág. 1-3, 8", "все стр. или 1-3, 8", "كل الصفحات أو 1-3, 8")}
                  aria-label={`${say("Pages", "Pages", "Páginas", "Страницы", "الصفحات")}: ${file.name}`}
                  aria-invalid={Boolean(problems[id])}
                  onChange={(e) => onRange(id, e.target.value)}
                  className={`w-full rounded-lg border bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 placeholder-slate-400 placeholder:font-sans focus:border-rose-500 focus:outline-none sm:w-40 dark:bg-slate-950 dark:text-white ${problems[id] ? "border-red-400" : "border-slate-200 dark:border-slate-700"}`}
                />
              </label>
            )}

            <div className="ms-auto flex items-center gap-1 shrink-0">
              {onMove && (
                <button
                  type="button"
                  onClick={() => onMove(idx, idx - 1)}
                  aria-label={moveUpLabel}
                  disabled={idx === 0}
                  title={moveUpLabel}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white disabled:opacity-30 transition-colors"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
              )}

              {onMove && (
                <button
                  type="button"
                  onClick={() => onMove(idx, idx + 1)}
                  aria-label={moveDownLabel}
                  disabled={idx === files.length - 1}
                  title={moveDownLabel}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white disabled:opacity-30 transition-colors"
                >
                  <ArrowDown className="h-4 w-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => onRemove(idx)}
                title={removeLabel}
                aria-label={`${removeLabel} ${file.name}`}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400 transition-colors ml-1"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
