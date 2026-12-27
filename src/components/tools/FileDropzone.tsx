"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import Link from "next/link";
import { UploadCloud, AlertCircle } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { pickerTypes } from "@/lib/file-types";
import { useEarlyFiles } from "@/lib/use-early-files";

interface FileDropzoneProps {
  accept: string;
  /** What the file window lists, when that is less than what can be dropped. */
  picker?: string;
  multiple?: boolean;
  onFilesSelected: (files: File[]) => void;
  title?: string;
  description?: string;
  /** Unlock PDF needs the protected file as-is, so it skips the automatic check. */
  skipPdfUnlock?: boolean;
}

/** The file types in an accept list, the way people write them. */
function typeNames(accept: string): string {
  const tokens = accept.split(",").map((token) => token.trim().toLowerCase());
  const names = tokens.filter((token) => token.startsWith(".")).map((token) => token.slice(1).toUpperCase());
  return [...new Set([...(tokens.includes("image/*") ? ["JPG", "PNG", "WEBP"] : []), ...names])].join(", ");
}

/** Up to three file names, so that a folder full of files still gives a short message. */
function nameList(files: string[]): string {
  const shown = files.slice(0, 3).map((name) => `"${name}"`).join(", ");
  return files.length > 3 ? `${shown} (+${files.length - 3})` : shown;
}

export function FileDropzone({
  accept,
  picker = accept,
  multiple = false,
  onFilesSelected,
  title,
  description,
  skipPdfUnlock = false,
}: FileDropzoneProps) {
  const { t } = useLanguage();
  const labels = t.dropzone;
  const [isDragging, setIsDragging] = useState(false);
  const [errors, setErrors] = useState<{ text: string; locked?: boolean }[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const validateFile = useCallback(
    (file: File): boolean => {
      if (!accept || accept === "*") return true;

      const acceptedTokens = accept
        .split(",")
        .map((token) => token.trim().toLowerCase());
      const fileType = file.type.toLowerCase();
      const fileName = file.name.toLowerCase();

      return acceptedTokens.some((token) => {
        if (token.startsWith(".")) {
          return fileName.endsWith(token);
        }
        if (token.endsWith("/*")) {
          const baseType = token.slice(0, -2);
          return fileType.startsWith(baseType);
        }
        return fileType === token;
      });
    },
    [accept]
  );

  const processFiles = useCallback(
    async (rawFiles: FileList | File[]) => {
      setErrors([]);
      const found: { text: string; locked?: boolean }[] = [];
      const fileArray = Array.from(rawFiles);
      if (fileArray.length === 0) return;

      const validFiles: File[] = [];
      const invalidFiles: File[] = [];

      fileArray.forEach((file) => {
        if (validateFile(file)) {
          validFiles.push(file);
        } else {
          invalidFiles.push(file);
        }
      });

      if (invalidFiles.length > 0) {
        found.push({ text: labels.skipped.replace("{files}", () => nameList(invalidFiles.map((f) => f.name))).replace("{types}", () => typeNames(accept)) });
      }

      let readyFiles = multiple ? validFiles : validFiles.slice(0, 1);

      // Password-protected PDFs can't be edited as they are: files that only block printing or
      // copying are unlocked here on the device, files that need a password are refused clearly.
      if (!skipPdfUnlock && readyFiles.some((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name))) {
        const { ensureUnlockedPdf } = await import("@/lib/pdf/pdf-utils");
        const unlocked: File[] = [];
        const locked: string[] = [];
        const unreadable: string[] = [];
        for (const f of readyFiles) {
          try {
            unlocked.push(await ensureUnlockedPdf(f));
          } catch (err: unknown) {
            (err instanceof Error && err.name === "PdfUnreadableError" ? unreadable : locked).push(f.name);
          }
        }
        if (unreadable.length > 0) found.push({ text: labels.damaged.replace("{files}", () => nameList(unreadable)) });
        if (locked.length > 0) found.push({ text: labels.locked.replace("{files}", () => nameList(locked)), locked: true });
        readyFiles = unlocked;
      }

      setErrors(found);
      if (readyFiles.length > 0) {
        onFilesSelected(readyFiles);
      }
    },
    [accept, multiple, onFilesSelected, validateFile, skipPdfUnlock, labels]
  );

  useEarlyFiles(fileInputRef, processFiles);

  // Automatically pick up any file dropped on the Homepage Hero Dropzone!
  useEffect(() => {
    if (typeof window === "undefined") return;
    const win = window as Window & { __pdfStudioPendingFiles?: File[] | null };
    if (win.__pdfStudioPendingFiles && win.__pdfStudioPendingFiles.length > 0) {
      const pending = win.__pdfStudioPendingFiles;
      win.__pdfStudioPendingFiles = null;
      setTimeout(() => processFiles(pending), 0);
    }
  }, [processFiles]);

  const handleDragOver = (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      processFiles(e.dataTransfer.files);
    }
  };

  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      if (e.clipboardData?.files && e.clipboardData.files.length > 0) {
        processFiles(e.clipboardData.files);
      }
    };

    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [processFiles]);

  return (
    <div className="w-full space-y-3">
      <label
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            fileInputRef.current?.click();
          }
        }}
        className={`group relative flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-10 text-center cursor-pointer transition-all duration-200 outline-none ${
          isDragging
            ? "border-rose-500 bg-rose-50/60 scale-[0.99] dark:border-rose-500 dark:bg-rose-950/20"
            : "border-slate-300 bg-slate-50/60 hover:border-rose-400 hover:bg-white dark:border-slate-800 dark:bg-slate-900/40 dark:hover:border-slate-700 dark:hover:bg-slate-900"
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept={pickerTypes(picker)}
          multiple={multiple}
          onChange={(e) => {
            if (e.target.files) {
              processFiles(e.target.files);
              e.target.value = "";
            }
          }}
          className="hidden"
        />

        {/* Tinted Icon Box */}
        <div
          className={`flex h-14 w-14 items-center justify-center rounded-xl border transition-colors ${
            isDragging
              ? "border-rose-200 bg-rose-100 text-rose-600 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-400"
              : "border-rose-100 bg-rose-50 text-rose-600 group-hover:border-rose-200 group-hover:bg-rose-100 dark:border-rose-900/40 dark:bg-rose-950/40 dark:text-rose-400"
          }`}
        >
          <UploadCloud className="h-7 w-7" />
        </div>

        <h3 className="mt-4 text-base font-bold text-slate-900 dark:text-white">
          {title || t.dropzone.browseOrDrop}
        </h3>

        <p className="mt-1.5 text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-sm leading-relaxed">
          {description ||
            `${multiple ? t.dropzone.supportsMultiple : t.dropzone.supportsSingle} ${t.dropzone.pasteHint}`}
        </p>

        <div className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] font-mono text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400 shadow-2xs">
          <span>{t.dropzone.processedLocally}</span>
        </div>
      </label>

      {errors.length > 0 && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-400">
          <AlertCircle className="mt-px h-4 w-4 shrink-0 text-red-600" />
          <div className="min-w-0 space-y-1 break-words">
            {errors.map((error) => (
              <p key={error.text}>
                {error.text}{" "}
                {error.locked && <Link href="/tools/unlock-pdf" className="font-bold underline">{t.site.unlockPdf}</Link>}
              </p>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
