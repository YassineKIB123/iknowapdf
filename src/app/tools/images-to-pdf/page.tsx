"use client";

import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, AlertTriangle, ChevronLeft, ChevronRight, Images, Loader2, RotateCw, Target, Trash2, X } from "lucide-react";
import { ToolSuccessAlert } from "@/components/common/ToolSuccessAlert";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { ToolLayout } from "@/components/tools/ToolLayout";
import { Check } from "@/components/tools/parts";
import { useWords } from "@/components/tools/parts/useWords";
import { useLanguage } from "@/context/LanguageContext";
import { PICTURE_ACCEPT } from "@/lib/file-types";
import { convertHeic, isHeicFile } from "@/lib/image/heic";
import { packFiles } from "@/lib/image/picture";
import { downloadBlob } from "@/lib/pdf/pdf-utils";
import { placePicture, type PicturePage, type Turn } from "@/lib/pdf/picture-page";
import { canvasBlob } from "@/lib/background";

interface Picture {
  id: string;
  file: File;
  /** A small copy for the preview. */
  url: string;
  width: number;
  height: number;
  turn: Turn;
}

interface ImagesToPdfPageProps {
  /** Optional maximum PDF size in KB (pSEO presets such as "JPG to PDF under 200KB"). */
  targetKb?: number;
}

/** Rough fixed PDF cost (header, xref, catalog) plus per-page objects, in bytes. */
const PDF_BASE_OVERHEAD = 3000;
const PDF_PAGE_OVERHEAD = 500;
const MAX_TARGET_PASSES = 4;

const formatSize = (bytes: number) => (bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(2)} MB`);
const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? ""));

/** Opens a picture the way the browser shows it. HEIC photos become JPEG first. Throws when it can't be read. */
async function openFile(file: File): Promise<Picture> {
  const ready = isHeicFile(file) ? await convertHeic(file, { type: "image/jpeg", quality: 0.92 }) : file;
  const source = URL.createObjectURL(ready);
  try {
    const image = new Image();
    image.src = source;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height) throw new Error("empty");
    // The preview shows a small copy: a page full of 12-megapixel photos stalls a phone.
    const scale = Math.min(1, 640 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no canvas");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const small = await canvasBlob(canvas, "image/jpeg", 0.85);
    if (!small) throw new Error("no preview");
    return { id: crypto.randomUUID(), file: ready, url: URL.createObjectURL(small), width, height, turn: 0 };
  } finally {
    URL.revokeObjectURL(source);
  }
}

export default function ImagesToPdfPage({ targetKb }: ImagesToPdfPageProps = {}) {
  const { t } = useLanguage();
  const say = useWords();
  const labels = t.toolUi.imagesToPdf;
  const presetTarget = targetKb && Number.isFinite(targetKb) && targetKb > 0 ? Math.round(targetKb) : undefined;

  const [pictures, setPictures] = useState<Picture[]>([]);
  const [layout, setLayout] = useState<PicturePage>({ orientation: "auto", margin: 0, pageSize: "A4" });
  /** A PDF of its own for every picture. */
  const [apart, setApart] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null);

  const picturesRef = useRef<Picture[]>([]);
  useEffect(() => {
    picturesRef.current = pictures;
  }, [pictures]);
  useEffect(() => () => picturesRef.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  const clearMessages = () => {
    setError(null);
    setWarning(null);
    setSuccess(null);
  };

  const addFiles = async (files: File[]) => {
    clearMessages();
    const failed: string[] = [];
    // One at a time: a dozen phone photos decoded together can take all the memory of a phone.
    for (const [i, file] of files.entries()) {
      setBusy(fill(labels.opening, { n: i + 1, total: files.length }));
      try {
        const picture = await openFile(file);
        setPictures((prev) => [...prev, picture]);
      } catch {
        failed.push(`"${file.name}"`);
      }
    }
    setBusy(null);
    if (failed.length) setError(fill(labels.unreadable, { files: failed.join(", ") }));
  };

  const move = (from: number, to: number) => {
    if (to < 0 || to >= pictures.length || from === to) return;
    setPictures((prev) => {
      const next = [...prev];
      next.splice(to, 0, ...next.splice(from, 1));
      return next;
    });
    setSuccess(null);
  };

  const turn = (picture: Picture) => {
    setPictures((prev) => prev.map((p) => (p === picture ? { ...p, turn: ((p.turn + 1) % 4) as Turn } : p)));
    setSuccess(null);
  };

  const remove = (picture: Picture) => {
    URL.revokeObjectURL(picture.url);
    setPictures((prev) => prev.filter((p) => p !== picture));
    setSuccess(null);
  };

  const clearAll = () => {
    pictures.forEach((p) => URL.revokeObjectURL(p.url));
    setPictures([]);
    clearMessages();
  };

  /**
   * Re-encodes the pictures (JPEG, lower quality or smaller) until the PDF fits under `maxBytes`.
   * Returns the smallest PDF made, even when it is still above the target.
   */
  const shrinkToTarget = async (initial: Uint8Array, maxBytes: number): Promise<Uint8Array> => {
    const { compressImageToTarget } = await import("@/lib/image/compress-image");
    const { imagesToPDF } = await import("@/lib/pdf/images-to-pdf");
    const count = pictures.length;
    let best = initial;
    let budget = (maxBytes - PDF_BASE_OVERHEAD - PDF_PAGE_OVERHEAD * count) / count;

    for (let pass = 0; pass < MAX_TARGET_PASSES && budget >= 1000; pass++) {
      const smaller: File[] = [];
      let imageBytes = 0;
      for (const [i, { file }] of pictures.entries()) {
        setBusy(fill(labels.shrinking, { n: i + 1, total: count, size: presetTarget ?? 0 }));
        const result = await compressImageToTarget(file, {
          targetKb: budget / 1000,
          format: "image/jpeg",
          // ~A4 at 300 DPI: plenty for print, keeps "fit to image" pages a sane size.
          maxDimension: 2480,
        });
        imageBytes += result.bytes;
        smaller.push(new File([result.blob], `page-${i + 1}.jpg`, { type: "image/jpeg" }));
      }

      const candidate = await imagesToPDF(smaller, layout, pictures.map((p) => p.turn));
      if (candidate.length < best.length) best = candidate;
      if (candidate.length <= maxBytes) break;

      // Use the measured container overhead to size the next, tighter per-image budget.
      const overhead = Math.max(0, candidate.length - imageBytes);
      budget = Math.min(budget * 0.85, ((maxBytes - overhead) / count) * 0.97);
    }
    return best;
  };

  const save = async () => {
    clearMessages();
    setBusy(labels.converting);
    try {
      const { imagesToPDF } = await import("@/lib/pdf/images-to-pdf");
      if (apart && pictures.length > 1 && !presetTarget) {
        const made: { name: string; blob: Blob }[] = [];
        for (const { file, turn } of pictures) {
          const bytes = await imagesToPDF([file], layout, [turn]);
          made.push({ name: `${file.name.replace(/\.[^.]+$/, "") || "image"}.pdf`, blob: new Blob([bytes as BlobPart], { type: "application/pdf" }) });
        }
        const { name, blob } = await packFiles(made, "images_pdf.zip");
        downloadBlob(blob, name, "application/zip");
        setSuccess(t.toolUi.convert.done.replace("{name}", name));
        return;
      }
      let bytes = await imagesToPDF(pictures.map((p) => p.file), layout, pictures.map((p) => p.turn));
      let note = "";
      if (presetTarget) {
        const maxBytes = presetTarget * 1000;
        if (bytes.length > maxBytes) bytes = await shrinkToTarget(bytes, maxBytes);
        if (bytes.length <= maxBytes) note = ` ${fill(labels.under, { size: presetTarget })}`;
        else setWarning(fill(labels.missed, { limit: presetTarget, size: formatSize(bytes.length) }));
      }
      const name = pictures.length === 1 ? `${pictures[0].file.name.replace(/\.[^.]+$/, "") || "image"}.pdf` : "images.pdf";
      downloadBlob(bytes, name);
      setSuccess(fill(labels.saved, { name: `"${name}"`, count: pictures.length, size: formatSize(bytes.length) }) + note);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "The PDF couldn't be made. Try fewer pictures at once.");
    } finally {
      setBusy(null);
    }
  };

  const choice = <K extends keyof PicturePage>(key: K, title: string, options: [PicturePage[K], string][], disabled = false) => (
    <div role="group" aria-label={title} className="space-y-1.5">
      <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">{title}</p>
      <div className="flex gap-1.5">
        {options.map(([value, label]) => (
          <button
            key={String(value)}
            type="button"
            aria-pressed={layout[key] === value}
            disabled={disabled || busy !== null}
            onClick={() => {
              setLayout((prev) => ({ ...prev, [key]: value }));
              setSuccess(null);
            }}
            className={`min-h-10 flex-1 rounded-lg border px-2 text-xs font-semibold transition-colors disabled:opacity-40 ${
              layout[key] === value
                ? "border-rose-500 bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-white dark:border-slate-800 dark:bg-slate-800 dark:text-slate-300"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );

  const iconButton = "flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30 dark:hover:bg-slate-800 dark:hover:text-white";

  return (
    <ToolLayout toolId="imagesToPdf"
      title="Convert Images to PDF — JPG, PNG & WebP to PDF"
      description="Combine JPG, PNG, WebP and HEIC pictures into one PDF. Put them in order, pick A4 or picture-sized pages, and see every page before you save."
      faqs={[
        {
          question: "How do I combine multiple JPG or PNG images into one PDF?",
          answer: `Drop all your images into the upload box, drag them into order, choose your page size (A4, US Letter or ${labels.fitImage}) and orientation, and click '${labels.convertBtn}'.`,
        },
        {
          question: "Can I create a borderless PDF with no white margins?",
          answer:
            "Yes. Choose 'Fit Image Size' with margins set to 'None', and every page gets the same shape as its picture. On A4 pages, a picture with a different shape than the paper leaves white space on two sides, because pictures are never cropped.",
        },
        {
          question: "Can I turn a sideways photo, or get one PDF per picture?",
          answer:
            "Yes. The round arrow under a picture turns it by a quarter. Tick 'Make a separate PDF for each picture' and you get a ZIP with one PDF for every picture instead of one long file.",
        },
        {
          question: "Do my photos lose quality?",
          answer:
            "JPG files go into the PDF exactly as they are, and PNG files keep every pixel. HEIC and WebP photos are saved as high-quality JPG first, because PDF files can't hold those formats.",
        },
        {
          question: "Are my personal ID photos or passport scans uploaded anywhere?",
          answer:
            "Never. All image decoding and PDF compilation happen 100% locally inside your browser tab, making it safe for passports, driver's licenses, and medical images.",
        },
      ]}
    >
      <div className="space-y-6">
        {presetTarget && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50/70 px-4 py-2.5 text-xs font-semibold text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300">
            <Target className="h-4 w-4 text-rose-600 dark:text-rose-400" aria-hidden="true" />
            <span>Preset Active: PDF File Size Under {presetTarget} KB</span>
          </div>
        )}

        <FileDropzone accept={PICTURE_ACCEPT} multiple onFilesSelected={addFiles} />

        {pictures.length > 0 && (
          <div className="space-y-5 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 sm:p-6 dark:border-slate-800 dark:bg-slate-900/60">
            <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-3 dark:border-slate-800 dark:bg-slate-900">
              {choice("pageSize", labels.pageSize, [["A4", "A4"], ["Letter", "Letter"], ["fit", labels.fitImage]])}
              {choice("orientation", labels.orientation, [["auto", labels.auto], ["portrait", labels.portrait], ["landscape", labels.landscape]], layout.pageSize === "fit")}
              {choice("margin", labels.margins, [[0, labels.none], [20, labels.small], [40, labels.large]])}
            </div>

            {pictures.length > 1 && !presetTarget && (
              <Check
                checked={apart}
                disabled={busy !== null}
                onChange={(on) => {
                  setApart(on);
                  setSuccess(null);
                }}
                label={say("Make a separate PDF for each picture", "Faire un PDF par image", "Hacer un PDF para cada imagen", "Отдельный PDF для каждой картинки", "إنشاء ملف PDF لكل صورة")}
              />
            )}

            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">{labels.preview} ({pictures.length})</h2>
                {pictures.length > 1 && <p className="text-xs text-slate-500 dark:text-slate-400">{labels.order}</p>}
              </div>
              <button
                type="button"
                onClick={clearAll}
                disabled={busy !== null}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {t.common.clearAll}
              </button>
            </div>

            <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {pictures.map((picture, i) => {
                const sideways = picture.turn % 2 === 1;
                const { page, x, y, width, height } = placePicture(sideways ? picture.height : picture.width, sideways ? picture.width : picture.height, layout);
                const wide = page[0] > page[1];
                return (
                  <li
                    key={picture.id}
                    data-testid="sheet"
                    draggable={busy === null && pictures.length > 1}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = "move";
                      setDrag({ from: i, over: i });
                    }}
                    onDragOver={(e) => {
                      if (!drag) return;
                      e.preventDefault();
                      if (drag.over !== i) setDrag({ ...drag, over: i });
                    }}
                    onDrop={(e) => {
                      if (!drag) return;
                      e.preventDefault();
                      move(drag.from, i);
                      setDrag(null);
                    }}
                    onDragEnd={() => setDrag(null)}
                    className={`rounded-xl border bg-white p-2 dark:bg-slate-900 ${pictures.length > 1 ? "cursor-grab" : ""} ${drag?.from === i ? "opacity-40" : ""} ${
                      drag && drag.over === i && drag.from !== i ? "border-rose-500 ring-2 ring-rose-500/30" : "border-slate-200 dark:border-slate-800"
                    }`}
                  >
                    <div className="flex aspect-square items-center justify-center rounded-lg bg-slate-100 p-2 dark:bg-slate-950">
                      <div className={`relative border border-slate-200 bg-white shadow ${wide ? "w-full" : "h-full"}`} style={{ aspectRatio: `${page[0]} / ${page[1]}` }}>
                        <div className="absolute" style={{ left: `${(x / page[0]) * 100}%`, top: `${(y / page[1]) * 100}%`, width: `${(width / page[0]) * 100}%`, height: `${(height / page[1]) * 100}%` }}>
                          {/* eslint-disable-next-line @next/next/no-img-element -- a picture from this device */}
                          <img
                            src={picture.url}
                            alt={fill(labels.pageOf, { n: i + 1, total: pictures.length })}
                            draggable={false}
                            decoding="async"
                            className="absolute top-1/2 left-1/2 max-w-none"
                            style={{ width: `${sideways ? (height / width) * 100 : 100}%`, height: `${sideways ? (width / height) * 100 : 100}%`, transform: `translate(-50%, -50%) rotate(${picture.turn * 90}deg)` }}
                          />
                        </div>
                      </div>
                    </div>
                    <p className="mt-1.5 truncate px-1 text-xs text-slate-600 dark:text-slate-300" title={picture.file.name}>
                      <span className="font-bold tabular-nums text-slate-900 dark:text-white">{i + 1}.</span> {picture.file.name}
                    </p>
                    <div className="flex items-center justify-between">
                      {pictures.length > 1 && (
                        <div className="flex">
                          <button type="button" disabled={busy !== null || i === 0} onClick={() => move(i, i - 1)} aria-label={t.toolUi.scan.earlier} title={t.toolUi.scan.earlier} className={iconButton}>
                            <ChevronLeft className="h-4 w-4 rtl:rotate-180" />
                          </button>
                          <button type="button" disabled={busy !== null || i === pictures.length - 1} onClick={() => move(i, i + 1)} aria-label={t.toolUi.scan.later} title={t.toolUi.scan.later} className={iconButton}>
                            <ChevronRight className="h-4 w-4 rtl:rotate-180" />
                          </button>
                        </div>
                      )}
                      <button type="button" disabled={busy !== null} onClick={() => turn(picture)} aria-label={`${say("Rotate", "Pivoter", "Girar", "Повернуть", "تدوير")}: ${picture.file.name}`} title={say("Rotate", "Pivoter", "Girar", "Повернуть", "تدوير")} className={iconButton}>
                        <RotateCw className="h-4 w-4" />
                      </button>
                      <button type="button" disabled={busy !== null} onClick={() => remove(picture)} aria-label={`${t.common.remove}: ${picture.file.name}`} title={t.common.remove} className={`${iconButton} hover:text-red-600`}>
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        )}

        {error && (
          <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <span className="min-w-0 break-words">{error}</span>
          </div>
        )}
        {warning && (
          <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            <span>{warning}</span>
          </div>
        )}
        {success && <ToolSuccessAlert message={success} />}

        {(pictures.length > 0 || busy) && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={save}
              disabled={busy !== null}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-6 py-2.5 text-sm font-semibold text-white shadow-md shadow-rose-600/20 transition-all hover:bg-rose-500 disabled:cursor-wait disabled:opacity-60 sm:w-auto"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Images className="h-4 w-4" />}
              <span aria-live="polite">{busy ?? `${labels.convertBtn} (${pictures.length})`}</span>
            </button>
          </div>
        )}
      </div>
    </ToolLayout>
  );
}
