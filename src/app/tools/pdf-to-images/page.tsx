"use client";

import React, { useEffect, useRef, useState } from "react";
import { Archive, Download, FileImage, Loader2, X } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { ToolSuccessAlert } from "@/components/common/ToolSuccessAlert";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { ToolLayout } from "@/components/tools/ToolLayout";
import { Choice, ErrorNote, Field, inputClass, MainButton, messageOf, Workspace } from "@/components/tools/parts";
import { AddMore } from "@/components/tools/parts/AddMore";
import { useWords } from "@/components/tools/parts/useWords";
import { useLanguage } from "@/context/LanguageContext";
import { canvasBlob } from "@/lib/background";
import { setImageDensity } from "@/lib/image/image-density";
import { drawableSize, packFiles } from "@/lib/image/picture";
import { downloadBlob, loadPdfJs, parsePageRangeString, PDFJS_DOC_OPTIONS } from "@/lib/pdf/pdf-utils";

interface Settings {
  format: "png" | "jpeg";
  dpi: 72 | 150 | 300;
  /** Page numbers such as "1-3, 8". Empty: every page. */
  range: string;
}

interface Picture {
  file: File;
  page: number;
  name: string;
  url: string;
  blob: Blob;
}

const baseName = (file: File) => file.name.replace(/\.pdf$/i, "");

interface PdfToImagesPageProps {
  initialFormat?: "png" | "jpeg";
}

export default function PdfToImagesPage({ initialFormat = "png" }: PdfToImagesPageProps = {}) {
  const { t } = useLanguage();
  const say = useWords();
  const labels = t.toolUi.pdfToImages;
  const [files, setFiles] = useState<File[]>([]);
  const [settings, setSettings] = useState<Settings>({ format: initialFormat, dpi: 150, range: "" });
  const [range, setRange] = useState("");
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [progress, setProgress] = useState<{ name: string; page: number; count: number } | null>(null);
  const [packing, setPacking] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [done, setDone] = useState<string | null>(null);
  const run = useRef(0);
  const urls = useRef<string[]>([]);

  const freeUrls = () => {
    urls.current.forEach((url) => URL.revokeObjectURL(url));
    urls.current = [];
  };
  useEffect(
    () => () => {
      run.current = -1;
      freeUrls();
    },
    []
  );

  /** Draws the pages one after the other. A newer run stops this one. */
  const draw = async (wanted: File[], { format, dpi, range }: Settings, keep: Picture[]) => {
    const own = ++run.current;
    const live = () => run.current === own;
    const failed: string[] = [];
    const canvas = document.createElement("canvas");
    let made = keep;
    setErrors([]);
    setDone(null);
    setPictures(keep);
    for (const file of wanted) {
      let pdf: PDFDocumentProxy | null = null;
      try {
        setProgress({ name: file.name, page: 0, count: 0 });
        const pdfjs = await loadPdfJs();
        const opened: PDFDocumentProxy = (pdf = await pdfjs.getDocument({ data: await file.arrayBuffer(), ...PDFJS_DOC_OPTIONS }).promise);
        const numbers = range.trim() ? parsePageRangeString(range, opened.numPages).map((index) => index + 1) : Array.from({ length: opened.numPages }, (_, i) => i + 1);
        for (const [i, number] of numbers.entries()) {
          if (!live()) return;
          setProgress({ name: file.name, page: i + 1, count: numbers.length });
          const page = await opened.getPage(number);
          const natural = page.getViewport({ scale: dpi / 72 });
          // Posters at 300 dpi can be larger than a browser can draw.
          const scale = drawableSize(Math.round(natural.width), Math.round(natural.height)).width / Math.round(natural.width);
          const viewport = scale < 1 ? page.getViewport({ scale: (dpi / 72) * scale }) : natural;
          canvas.width = Math.max(1, Math.round(viewport.width));
          canvas.height = Math.max(1, Math.round(viewport.height));
          await page.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport }).promise;
          const encoded = await canvasBlob(canvas, `image/${format}`, 0.92);
          page.cleanup();
          if (!encoded) throw new Error("This page is too large to export at the selected resolution.");
          const blob = await setImageDensity(encoded, Math.round(dpi * Math.min(1, scale)));
          if (!live()) return;
          const url = URL.createObjectURL(blob);
          urls.current.push(url);
          made = [...made, { file, page: number, name: `${baseName(file)}_page_${number}.${format === "png" ? "png" : "jpg"}`, url, blob }];
          setPictures(made);
        }
      } catch (reason) {
        if (!live()) return;
        failed.push(`${wanted.length > 1 ? `${file.name}: ` : ""}${messageOf(reason, "Failed to extract PDF pages as images.")}`);
        setErrors([...failed]);
      } finally {
        void pdf?.loadingTask.destroy();
      }
    }
    canvas.width = canvas.height = 0;
    if (live()) setProgress(null);
  };

  const add = (more: File[]) => {
    setFiles([...files, ...more]);
    // Pages that are still being drawn start again together with the new files.
    if (progress) {
      freeUrls();
      void draw([...files, ...more], settings, []);
    } else void draw(more, settings, pictures);
  };
  const change = (part: Partial<Settings>) => {
    const next = { ...settings, ...part };
    if ((Object.keys(next) as (keyof Settings)[]).every((key) => next[key] === settings[key])) return;
    setSettings(next);
    freeUrls();
    void draw(files, next, []);
  };
  const close = () => {
    run.current++;
    freeUrls();
    setFiles([]);
    setPictures([]);
    setProgress(null);
    setErrors([]);
    setDone(null);
    setRange("");
    setSettings({ ...settings, range: "" });
  };

  const saveAll = async () => {
    setPacking(true);
    try {
      const { name, blob } = await packFiles(pictures, files.length > 1 ? "pdf_images.zip" : `${baseName(files[0])}_images.zip`);
      downloadBlob(blob, name, blob.type || "application/zip");
      setDone(fillDone(name));
    } catch (reason) {
      setErrors([messageOf(reason, "Failed to compile ZIP archive.")]);
    } finally {
      setPacking(false);
    }
  };
  const fillDone = (name: string) => t.toolUi.convert.done.replace("{name}", name);

  return (
    <ToolLayout
      toolId="pdfToImages"
      title="PDF to Images"
      description="Convert the pages of your PDFs into sharp PNG or JPG images. Pick the pages and the resolution, then download single pages or a ZIP with all of them."
      faqs={[
        {
          question: "What is the difference between PNG and JPG for PDF exports?",
          answer:
            "PNG keeps every pixel, which is best for text, charts and diagrams. JPG makes smaller files, which is better for pages full of photos.",
        },
        {
          question: "Which resolution should I choose?",
          answer:
            "150 DPI looks sharp on a screen and is fine for most uses. Choose 300 DPI for printing, or 72 DPI for small pictures that load fast on a website or in an email.",
        },
        {
          question: "Can I convert only some pages, or several PDFs at once?",
          answer:
            "Yes. Type the pages you need, for example 1-3, 8, and only those become pictures. You can also add several PDFs. Their pages are saved together in one ZIP, named after each file.",
        },
        {
          question: "Can I download all pages at once?",
          answer:
            "Yes. Click 'Download All as ZIP' to get every page in one archive. It is put together in your browser, so nothing is uploaded.",
        },
      ]}
    >
      <div className="space-y-6">
        {files.length === 0 && <FileDropzone accept="application/pdf,.pdf" multiple onFilesSelected={add} />}

        {files.length > 0 && (
          <Workspace>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-cyan-100 bg-cyan-50 text-cyan-600 dark:border-cyan-900/40 dark:bg-cyan-950/40 dark:text-cyan-400">
                  {progress ? <Loader2 className="h-5 w-5 animate-spin" /> : <FileImage className="h-5 w-5" />}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-slate-900 dark:text-white">{files.length > 1 ? `${files[0].name} + ${files.length - 1}` : files[0].name}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400" aria-live="polite">
                    {progress
                      ? `${files.length > 1 ? `${progress.name} · ` : ""}${say("Page", "Page", "Página", "Страница", "الصفحة")} ${progress.page} / ${progress.count || "…"}`
                      : `${say("Pictures", "Images", "Imágenes", "Картинок", "الصور")}: ${pictures.length}`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={close}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
              >
                <X className="h-3.5 w-3.5" />
                <span>{t.common.clear}</span>
              </button>
            </div>

            <div className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 md:grid-cols-3 dark:border-slate-800 dark:bg-slate-900">
              <Choice
                label={labels.format}
                value={settings.format}
                onChange={(format) => change({ format })}
                options={[
                  { value: "png", label: "PNG" },
                  { value: "jpeg", label: "JPG" },
                ]}
              />
              <Choice
                label={say("Resolution (DPI)", "Résolution (DPI)", "Resolución (DPI)", "Разрешение (DPI)", "الدقة (DPI)")}
                value={settings.dpi}
                onChange={(dpi) => change({ dpi })}
                options={[
                  { value: 72, label: "72" },
                  { value: 150, label: "150" },
                  { value: 300, label: "300" },
                ]}
              />
              <Field label={say("Pages", "Pages", "Páginas", "Страницы", "الصفحات")}>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    change({ range: range.trim() });
                  }}
                >
                  <input
                    type="text"
                    value={range}
                    onChange={(e) => setRange(e.target.value)}
                    onBlur={() => change({ range: range.trim() })}
                    placeholder={say("All, or 1-3, 8", "Toutes, ou 1-3, 8", "Todas, o 1-3, 8", "Все или 1-3, 8", "الكل، أو 1-3, 8")}
                    className={inputClass}
                  />
                </form>
              </Field>
            </div>
            <AddMore onFiles={add} label={say("Add more PDFs", "Ajouter des PDF", "Añadir más PDF", "Добавить ещё PDF", "إضافة ملفات PDF أخرى")} />

            {errors.map((text) => (
              <ErrorNote key={text}>{text}</ErrorNote>
            ))}
            {done && <ToolSuccessAlert message={done} />}

            {pictures.length > 0 && (
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5">
                {pictures.map(({ name, url, blob, file, page }) => (
                  <li key={url} data-testid="picture" className="space-y-2 rounded-xl border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-950">
                    <div className="relative flex h-44 items-center justify-center overflow-hidden rounded bg-slate-100 p-2 dark:bg-slate-900">
                      {/* eslint-disable-next-line @next/next/no-img-element -- a picture made on this device */}
                      <img src={url} alt={name} loading="lazy" decoding="async" className="max-h-full max-w-full object-contain shadow-sm" />
                      <span className="absolute bottom-1.5 left-1.5 max-w-[90%] truncate rounded bg-slate-900/90 px-1.5 py-0.5 font-mono text-[10px] text-white">{files.length > 1 ? `${baseName(file)} · ${page}` : page}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => downloadBlob(blob, name, blob.type)}
                      aria-label={`${t.common.download} ${name}`}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>{t.common.download}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="flex justify-end border-t border-slate-200 pt-4 dark:border-slate-800">
              <MainButton
                icon={pictures.length > 1 ? Archive : Download}
                label={pictures.length > 1 ? `${labels.downloadZip} (${pictures.length})` : t.common.download}
                busy={packing || Boolean(progress)}
                busyLabel={progress ? `${progress.page} / ${progress.count || "…"}` : labels.converting}
                disabled={!pictures.length}
                onClick={() => void saveAll()}
              />
            </div>
          </Workspace>
        )}
      </div>
    </ToolLayout>
  );
}
