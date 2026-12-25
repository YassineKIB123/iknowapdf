"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Download, FileText, Loader2, Sliders, SplitSquareHorizontal, Target, Trash2, Zap } from "lucide-react";
import { ToolSuccessAlert } from "@/components/common/ToolSuccessAlert";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { ToolLayout } from "@/components/tools/ToolLayout";
import { Check, Choice, ErrorNote, messageOf, NumberInput, Note, Panel, QuietButton, inputClass, labelClass } from "@/components/tools/parts";
import { AddMore } from "@/components/tools/parts/AddMore";
import { BeforeAfter } from "@/components/tools/parts/BeforeAfter";
import { useWords } from "@/components/tools/parts/useWords";
import { useLanguage } from "@/context/LanguageContext";
import { rememberResult } from "@/lib/handoff";
import { packFiles } from "@/lib/image/picture";
import type { CompressOptions, CompressResult } from "@/lib/pdf/compress-pdf";
import { downloadBlob } from "@/lib/pdf/pdf-utils";
import { toolHref, type AnyLocale } from "@/lib/seo/site-index";

type Level = "recommended" | "extreme" | "low" | "custom";

interface Job {
  id: number;
  file: File;
  result?: CompressResult;
  error?: string;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 Bytes";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

const saving = (before: number, after: number) => Math.max(0, Math.round(((before - after) / before) * 100));

let serial = 0;

interface CompressPdfPageProps {
  targetKb?: number;
}

export default function CompressPdfPage({ targetKb: presetKb }: CompressPdfPageProps = {}) {
  const { t, language } = useLanguage();
  const say = useWords();
  const text = t.toolUi.compress;
  const [jobs, setJobs] = useState<Job[]>([]);
  const [level, setLevel] = useState<Level>(presetKb && presetKb <= 200 ? "extreme" : "recommended");
  const [aim, setAim] = useState<"quality" | "size">("quality");
  const [quality, setQuality] = useState(60);
  const [dpi, setDpi] = useState(150);
  const [size, setSize] = useState(1);
  const [unit, setUnit] = useState<"KB" | "MB">("MB");
  const [gray, setGray] = useState(false);
  const [working, setWorking] = useState<number | null>(null);
  const [progress, setProgress] = useState("");
  const [shown, setShown] = useState<number | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  const busy = working !== null;
  const done = jobs.filter((job) => job.result);
  const finished = jobs.length > 0 && !busy && jobs.every((job) => job.result || job.error);
  const limitKb = presetKb ?? (level === "custom" && aim === "size" ? size * (unit === "MB" ? 1024 : 1) : undefined);
  const missed = (job: Job) => Boolean(limitKb && job.result && job.result.bytes.length > limitKb * 1024);
  const before = done.reduce((sum, job) => sum + job.file.size, 0);
  const after = done.reduce((sum, job) => sum + job.result!.bytes.length, 0);

  /** Other settings: the results no longer belong to them. */
  const forget = () => {
    setShown(null);
    setJobs((list) => list.map(({ id, file }) => ({ id, file })));
  };
  const change = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    forget();
  };

  const add = (files: File[]) => setJobs((list) => [...list, ...files.map((file) => ({ id: ++serial, file }))]);
  const remove = (id: number) => {
    if (shown === id) setShown(null);
    setJobs((list) => list.filter((job) => job.id !== id));
  };

  const compress = async () => {
    const controller = (abort.current = new AbortController());
    const update = (id: number, change: Partial<Job>) => setJobs((list) => list.map((job) => (job.id === id ? { ...job, ...change } : job)));
    const options: CompressOptions = {
      level: level === "custom" ? "recommended" : level,
      images: level === "custom" && aim === "quality" ? { dpi, quality: quality / 100 } : undefined,
      targetKb: limitKb,
      gray,
      signal: controller.signal,
      onProgress: (current, total) =>
        setProgress(say(`Compressing image ${current} of ${total}...`, `Compression de l'image ${current} sur ${total}...`, `Comprimiendo imagen ${current} de ${total}...`, `Сжатие изображения ${current} из ${total}...`, `جاري ضغط العنصر ${current} من ${total}...`)),
    };
    let last: { file: File; bytes: Uint8Array } | null = null;
    try {
      const { compressPDFDocument } = await import("@/lib/pdf/compress-pdf");
      for (const { id, file, result } of jobs) {
        if (result) continue;
        setWorking(id);
        setProgress(text.analyzing);
        update(id, { error: undefined });
        try {
          const made = await compressPDFDocument(file, options);
          if (controller.signal.aborted) return;
          update(id, { result: made });
          last = { file, bytes: made.bytes };
        } catch (reason) {
          if (controller.signal.aborted) return;
          update(id, { error: messageOf(reason, "This PDF couldn't be compressed.") });
        }
      }
      if (last && jobs.length === 1) rememberResult(last.bytes, `compressed_${last.file.name}`, "application/pdf");
    } finally {
      if (abort.current === controller) {
        abort.current = null;
        setWorking(null);
        setProgress("");
      }
    }
  };

  const save = (job: Job) => downloadBlob(job.result!.bytes, `compressed_${job.file.name}`);
  const saveAll = async () => {
    if (done.length === 1) return save(done[0]);
    const { name, blob } = await packFiles(done.map((job) => ({ name: `compressed_${job.file.name}`, blob: new Blob([job.result!.bytes as BlobPart], { type: "application/pdf" }) })), "compressed_pdfs.zip");
    downloadBlob(blob, name, "application/zip");
  };

  const levels: { id: Level; title: string; desc: string }[] = [
    { id: "recommended", title: text.recommended, desc: text.recommendedDesc },
    { id: "extreme", title: text.extreme, desc: text.extremeDesc },
    { id: "low", title: text.lossless, desc: text.losslessDesc },
  ];
  // The pages for one size limit have their setting already.
  if (!presetKb) {
    levels.push({
      id: "custom",
      title: say("Custom", "Personnalisé", "Personalizado", "Свои настройки", "مخصص"),
      desc: say("Set the picture quality or the file size yourself", "Choisissez la qualité des images ou la taille du fichier", "Elija la calidad de las imágenes o el tamaño del archivo", "Качество картинок или размер файла на ваш выбор", "اختر جودة الصور أو حجم الملف بنفسك"),
    });
  }

  const summary = () => {
    const percent = saving(before, after);
    const [from, to] = [formatBytes(before), formatBytes(after)];
    if (done.length > 1) {
      return say(
        `${done.length} PDFs compressed from ${from} to ${to} (${percent}% smaller).`,
        `${done.length} PDF compressés : ${from} → ${to} (${percent} % de moins).`,
        `${done.length} PDF comprimidos: ${from} → ${to} (${percent} % menos).`,
        `Сжато PDF: ${done.length}. Было ${from}, стало ${to} (меньше на ${percent}%).`,
        `تم ضغط ${done.length} ملفات PDF: من ${from} إلى ${to} (أصغر بنسبة ${percent}%).`
      );
    }
    return say(
      percent < 5
        ? `This PDF is already well optimized: ${from} to ${to} (${percent}% smaller). Text-only PDFs have little left to remove.`
        : `Success! Compressed from ${from} to ${to} (${percent}% reduction).`,
      `Compression terminée ! Taille : ${to} (réduction : ${percent} %)`,
      `¡Compresión completada! Tamaño: ${to} (reducción: ${percent}%)`,
      `Сжатие завершено! Размер: ${to} (сокращение: ${percent}%)`,
      `اكتمل الضغط بنجاح! الحجم المضغوط: ${to} (نسبة التخفيض: ${percent}%)`
    );
  };

  const viewed = jobs.find((job) => job.id === shown && job.result);

  return (
    <ToolLayout
      toolId="compress"
      title="Compress PDF"
      description="Make PDFs smaller and compare the pages before and after. Several files at once, with your own quality or file size if you want. Everything runs in your browser."
      faqs={[
        {
          question: "Which compression level should I pick?",
          answer:
            "Recommended suits most files: it scales pictures to about 150 dpi and leaves text sharp. Extreme makes the file as small as possible for email or upload forms. Lossless changes no picture at all and only packs the file better.",
        },
        {
          question: "Can I get my PDF under a certain size?",
          answer:
            "Yes. Choose Custom, then File size, and type the limit in KB or MB. The tool lowers the picture quality step by step and keeps the best result that fits. If a file can't get that small, it tells you.",
        },
        {
          question: "Can I see what I lose before I download?",
          answer:
            "Yes. Open the before and after view and drag the line across the page. You see the original on one side and the compressed page on the other.",
        },
        {
          question: "Can I compress several PDFs at once?",
          answer:
            "Yes. Add all of them. Each file gets its own result with the size before and after, and you can save them one by one or together as a ZIP.",
        },
        {
          question: "Why does my PDF hardly get smaller?",
          answer:
            "Most of the size of a PDF is pictures. A file with only text, or one that was compressed before, has little left to save. The tool never gives you a file that is bigger than the original.",
        },
      ]}
    >
      <div className="space-y-6">
        {presetKb && (
          <div className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50/70 px-4 py-2.5 text-xs text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300">
            <div className="flex items-center gap-2 font-semibold">
              <Target className="h-4 w-4 text-rose-600 dark:text-rose-400" />
              <span>
                {language === "AR"
                  ? `الهدف النشط: حجم الملف أقل من ${presetKb >= 1024 ? `${+(presetKb / 1024).toFixed(1)} ميجابايت` : `${presetKb} كيلوبايت`}`
                  : `Preset Active: Target File Size Under ${presetKb >= 1024 ? `${+(presetKb / 1024).toFixed(1)} MB` : `${presetKb} KB`}`}
              </span>
            </div>
            <span className="font-mono text-[11px] uppercase font-bold">Auto-Tuned</span>
          </div>
        )}

        {jobs.length === 0 && <FileDropzone accept="application/pdf,.pdf" multiple onFilesSelected={add} />}

        {jobs.length > 0 && (
          <div className="space-y-6 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 sm:p-6 dark:border-slate-800 dark:bg-slate-900/60">
            <ul className="space-y-2">
              {jobs.map((job) => (
                <li key={job.id} data-testid="job" className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-rose-100 bg-rose-50 text-rose-600 dark:border-rose-900/40 dark:bg-rose-950/40 dark:text-rose-400">
                        {working === job.id ? <Loader2 className="h-5 w-5 animate-spin" /> : <FileText className="h-5 w-5" />}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-slate-900 dark:text-white">{job.file.name}</p>
                        <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                          {job.result ? (
                            <>
                              {formatBytes(job.file.size)} → <span className="font-bold text-emerald-700 dark:text-emerald-400">{formatBytes(job.result.bytes.length)}</span> (−{saving(job.file.size, job.result.bytes.length)}%)
                            </>
                          ) : (
                            `${t.common.originalSize}: ${formatBytes(job.file.size)}`
                          )}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {job.result && (
                        <button
                          type="button"
                          aria-pressed={shown === job.id}
                          onClick={() => setShown(shown === job.id ? null : job.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                        >
                          <SplitSquareHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                          <span className="hidden sm:inline">{say("Before and after", "Avant / après", "Antes y después", "До и после", "قبل وبعد")}</span>
                        </button>
                      )}
                      {job.result && jobs.length > 1 && (
                        <button
                          type="button"
                          aria-label={`${t.common.download} ${job.file.name}`}
                          onClick={() => save(job)}
                          className="rounded-lg border border-slate-200 bg-white p-2 text-emerald-700 hover:bg-emerald-50 dark:border-slate-700 dark:bg-slate-900 dark:text-emerald-400"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => remove(job.id)}
                        disabled={busy}
                        aria-label={`${t.common.remove} ${job.file.name}`}
                        className="rounded-lg border border-slate-200 bg-white p-2 text-slate-500 hover:text-rose-600 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  {job.error && <p className="mt-2 text-xs text-red-700 dark:text-red-400">{job.error}</p>}
                  {job.result?.flattened && <p className="mt-2 text-xs text-amber-800 dark:text-amber-300">{text.flattened}</p>}
                  {missed(job) && (
                    <p className="mt-2 text-xs text-amber-800 dark:text-amber-300">
                      {text.targetMissed.replace("{size}", formatBytes(job.result!.bytes.length)).replace("{limit}", formatBytes(limitKb! * 1024))}{" "}
                      <Link href={toolHref("/tools/split-pdf", language.toLowerCase() as AnyLocale)} className="font-bold underline">
                        {t.tools.splitTitle}
                      </Link>
                    </p>
                  )}
                </li>
              ))}
            </ul>
            <AddMore disabled={busy} onFiles={add} label={say("Add more PDFs", "Ajouter des PDF", "Añadir más PDF", "Добавить ещё PDF", "إضافة ملفات PDF أخرى")} />

            {viewed && (
              <BeforeAfter
                key={viewed.id}
                before={viewed.file}
                after={viewed.result!.bytes}
                labels={[
                  `${say("Before", "Avant", "Antes", "До", "قبل")} · ${formatBytes(viewed.file.size)}`,
                  `${say("After", "Après", "Después", "После", "بعد")} · ${formatBytes(viewed.result!.bytes.length)}`,
                ]}
              />
            )}

            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                <Sliders className="h-4 w-4 text-rose-600" />
                <span>{say("Compression Level", "Niveau de compression", "Nivel de compresión", "Уровень сжатия", "مستوى الضغط")}</span>
              </div>
              <div className={`grid grid-cols-1 gap-3 ${levels.length > 3 ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-3"}`}>
                {levels.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={level === item.id}
                    disabled={busy}
                    onClick={() => change(setLevel)(item.id)}
                    className={`rounded-xl border p-4 text-left rtl:text-right transition-all disabled:opacity-60 ${
                      level === item.id
                        ? "border-rose-500 bg-rose-50/60 ring-2 ring-rose-500/20 shadow-xs dark:border-rose-500 dark:bg-rose-950/40"
                        : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900"
                    }`}
                  >
                    <p className="text-sm font-bold text-slate-900 dark:text-white">{item.title}</p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{item.desc}</p>
                  </button>
                ))}
              </div>

              {level === "custom" && (
                <Panel>
                  <Choice
                    label={say("Set by", "Régler par", "Ajustar por", "Настроить по", "الضبط حسب")}
                    value={aim}
                    disabled={busy}
                    onChange={change(setAim)}
                    options={[
                      { value: "quality", label: say("Picture quality", "Qualité des images", "Calidad de imagen", "Качеству картинок", "جودة الصور") },
                      { value: "size", label: say("File size", "Taille du fichier", "Tamaño del archivo", "Размеру файла", "حجم الملف") },
                    ]}
                  />
                  {aim === "quality" ? (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <label className={`${labelClass} space-y-2`}>
                        <span className="flex justify-between">
                          <span>{say("Quality", "Qualité", "Calidad", "Качество", "الجودة")}</span>
                          <span className="font-mono">{quality}%</span>
                        </span>
                        <input type="range" min={10} max={95} step={5} value={quality} disabled={busy} onChange={(e) => change(setQuality)(Number(e.target.value))} className="w-full accent-rose-600" />
                      </label>
                      <label className={`${labelClass} space-y-1.5`}>
                        <span className="block">{say("Resolution of the pictures", "Résolution des images", "Resolución de las imágenes", "Разрешение картинок", "دقة الصور")}</span>
                        <select value={dpi} disabled={busy} onChange={(e) => change(setDpi)(Number(e.target.value))} className={inputClass}>
                          <option value={72}>72 dpi · {say("email, screen", "e-mail, écran", "correo, pantalla", "почта, экран", "البريد والشاشة")}</option>
                          <option value={100}>100 dpi</option>
                          <option value={150}>150 dpi · {say("reading, home printer", "lecture, imprimante", "lectura, impresora", "чтение, принтер", "القراءة والطباعة")}</option>
                          <option value={200}>200 dpi</option>
                          <option value={300}>300 dpi · {say("print shop", "imprimeur", "imprenta", "типография", "المطبعة")}</option>
                        </select>
                      </label>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-end gap-2">
                      <label className={`${labelClass} space-y-1.5`}>
                        <span className="block">{say("Largest size of each file", "Taille maximale de chaque fichier", "Tamaño máximo de cada archivo", "Наибольший размер каждого файла", "أكبر حجم لكل ملف")}</span>
                        <NumberInput value={size} min={unit === "MB" ? 0.1 : 20} max={unit === "MB" ? 500 : 99999} decimals={unit === "MB" ? 1 : 0} disabled={busy} onChange={change(setSize)} className="max-w-32" />
                      </label>
                      <select
                        aria-label={say("Unit", "Unité", "Unidad", "Единица", "الوحدة")}
                        value={unit}
                        disabled={busy}
                        onChange={(e) => {
                          const next = e.target.value as "KB" | "MB";
                          if (next !== unit) setSize(next === "KB" ? Math.max(20, Math.round(size * 1024)) : Math.max(0.1, Math.round((size / 1024) * 10) / 10));
                          change(setUnit)(next);
                        }}
                        className={`${inputClass} max-w-24`}
                      >
                        <option>KB</option>
                        <option>MB</option>
                      </select>
                    </div>
                  )}
                </Panel>
              )}
              <Check
                checked={gray}
                disabled={busy}
                onChange={change(setGray)}
                label={say("Black, white and gray", "Noir, blanc et gris", "Blanco, negro y gris", "Чёрно-белый", "أبيض وأسود ورمادي")}
                hint={say("Takes the colors out, which makes color scans smaller", "Retire les couleurs : les scans en couleur deviennent plus légers", "Quita los colores: los escaneos en color ocupan menos", "Убирает цвета: цветные сканы становятся легче", "يزيل الألوان فتصبح المستندات الملونة أصغر")}
              />
            </div>

            {finished && done.length > 0 && <ToolSuccessAlert message={summary()} />}
            {finished && done.length === 0 && jobs.length > 1 && <ErrorNote>{say("None of these PDFs could be compressed.", "Aucun de ces PDF n'a pu être compressé.", "No se pudo comprimir ninguno de estos PDF.", "Не удалось сжать ни один из этих PDF.", "تعذر ضغط أي من هذه الملفات.")}</ErrorNote>}
            {busy && jobs.length > 1 && (
              <Note>
                {say("File", "Fichier", "Archivo", "Файл", "الملف")} {jobs.findIndex((job) => job.id === working) + 1} / {jobs.length}
              </Note>
            )}

            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
              <span className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 font-medium">
                <Zap className="h-3.5 w-3.5 text-amber-500" />
                <span>{progress || t.dropzone.processedLocally}</span>
              </span>

              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                {busy && <QuietButton label={t.toolUi.convert.cancel} onClick={() => {
                  abort.current?.abort();
                  abort.current = null;
                  setWorking(null);
                  setProgress("");
                }} />}
                {finished && done.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => void saveAll()}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-6 py-2.5 text-sm font-semibold text-white shadow-md shadow-emerald-600/20 transition-all"
                  >
                    <Download className="h-4 w-4 text-white" />
                    <span>{done.length > 1 ? say(`Download all (${done.length}) as ZIP`, `Tout télécharger (${done.length}) en ZIP`, `Descargar todo (${done.length}) en ZIP`, `Скачать всё (${done.length}) в ZIP`, `تنزيل الكل (${done.length}) بصيغة ZIP`) : text.downloadBtn}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void compress()}
                    disabled={busy}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 hover:bg-rose-500 px-6 py-2.5 text-sm font-semibold text-white shadow-md shadow-rose-600/20 disabled:opacity-40 transition-all"
                  >
                    {busy ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin text-white" />
                        <span>{progress || t.common.processing}</span>
                      </>
                    ) : (
                      <span>{jobs.length > 1 ? `${text.compressBtn} (${jobs.length})` : text.compressBtn}</span>
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </ToolLayout>
  );
}
