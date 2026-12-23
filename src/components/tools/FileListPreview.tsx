"use client";

import React, { useState } from "react";
import { FileText, Trash2, ArrowUp, ArrowDown } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

interface FileListPreviewProps {
  files: File[];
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
  onRemove,
  onMove,
}: FileListPreviewProps) {
  const { language, t } = useLanguage();
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null);

  if (files.length === 0) return null;

  const totalSize = files.reduce((acc, file) => acc + file.size, 0);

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
        {files.map((file, idx) => (
          <div
            key={`${file.name}-${file.size}-${idx}`}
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
            className={`flex items-center justify-between gap-3 rounded-xl border bg-white p-3 transition-colors dark:bg-slate-900 shadow-2xs ${onMove && files.length > 1 ? "cursor-grab" : ""} ${drag?.from === idx ? "opacity-40" : ""} ${
              drag && drag.over === idx && drag.from !== idx ? "border-rose-500 ring-2 ring-rose-500/30" : "border-slate-200 hover:border-slate-300 dark:border-slate-800"
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-slate-50 font-mono text-[11px] font-bold text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                {idx + 1}
              </span>

              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                <FileText className="h-4 w-4" />
              </div>

              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                  {file.name}
                </p>
                <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                  {formatBytes(file.size)}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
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
