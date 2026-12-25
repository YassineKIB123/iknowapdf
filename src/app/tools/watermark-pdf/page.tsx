"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Hash, ImagePlus, Layers, Stamp, Type, X } from "lucide-react";
import type { PDFDocument } from "pdf-lib";
import { ToolSuccessAlert } from "@/components/common/ToolSuccessAlert";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { ToolLayout } from "@/components/tools/ToolLayout";
import { Choice, ErrorNote, fileSize, inputClass, labelClass, MainButton, messageOf, Panel, QuietButton, Workspace } from "@/components/tools/parts";
import { AddMore } from "@/components/tools/parts/AddMore";
import { useWords } from "@/components/tools/parts/useWords";
import { useLanguage } from "@/context/LanguageContext";
import { PICTURE_ACCEPT, pickerTypes } from "@/lib/file-types";
import { downloadBlob, loadPdfJs, openPdfForEditing, parsePageRangeString, PDFJS_DOC_OPTIONS } from "@/lib/pdf/pdf-utils";
import type { PageNumberPosition, WatermarkFont, WatermarkOptions, WatermarkPicture, WatermarkPlace } from "@/lib/pdf/watermark-pdf";
import { canvasBlob } from "@/lib/background";

const COLORS = ["#d91f3d", "#404756", "#1f59d1", "#15803d", "#000000"];
const PRESETS = ["CONFIDENTIAL", "DRAFT", "DO NOT COPY", "APPROVED"];
const SPOTS: WatermarkPlace[] = ["tl", "tc", "tr", "ml", "mc", "mr", "bl", "bc", "br"];

export default function WatermarkPdfPage() {
  const { t, isRTL } = useLanguage();
  const say = useWords();
  const [files, setFiles] = useState<File[]>([]);
  /** The first file, kept open for the preview. */
  const [sample, setSample] = useState<{ doc: PDFDocument; pageCount: number } | null>(null);
  const [kind, setKind] = useState<"text" | "picture">("text");
  const [text, setText] = useState("CONFIDENTIAL");
  const [picture, setPicture] = useState<(WatermarkPicture & { name: string }) | null>(null);
  const [color, setColor] = useState(COLORS[0]);
  const [font, setFont] = useState<WatermarkFont>("sans");
  const [opacity, setOpacity] = useState(20);
  const [size, setSize] = useState(100);
  const [angle, setAngle] = useState(35);
  const [place, setPlace] = useState<WatermarkPlace>("mc");
  const [layer, setLayer] = useState<"over" | "under">("over");
  const [range, setRange] = useState("");
  const [pageNumbers, setPageNumbers] = useState<PageNumberPosition>("none");
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const pictureInput = useRef<HTMLInputElement>(null);
  const busy = progress !== null;

  let problem: string | null = null;
  if (range.trim() && sample) {
    try {
      parsePageRangeString(range, sample.pageCount);
    } catch (reason) {
      problem = messageOf(reason, "Check the page numbers.");
    }
  }

  const optionsFor = useCallback(
    (pageCount: number): WatermarkOptions => {
      // One range for several files: a shorter file takes the pages that it has.
      const wanted = range.trim() ? range.replace(/\d+/g, (n) => String(Math.min(pageCount, Number(n)))) : "";
      return {
        text: kind === "text" ? text : "",
        picture: kind === "picture" && picture ? picture : undefined,
        color,
        font,
        opacity: opacity / 100,
        size: size / 100,
        angle,
        place,
        under: layer === "under",
        pages: wanted ? parsePageRangeString(wanted, pageCount) : undefined,
        pageNumbers,
      };
    },
    [range, angle, kind, text, picture, color, font, opacity, size, place, layer, pageNumbers]
  );

  const addFiles = async (added: File[]) => {
    setError(null);
    setDone(null);
    const next = [...files, ...added];
    if (!files.length) {
      try {
        const { doc } = await openPdfForEditing(await next[0].arrayBuffer(), next[0].name);
        setSample({ doc, pageCount: doc.getPageCount() });
      } catch (reason) {
        setError(messageOf(reason, "This PDF could not be opened."));
        return;
      }
    }
    setFiles(next);
  };

  const removeFile = (index: number) => {
    const next = files.filter((_, i) => i !== index);
    setDone(null);
    setError(null);
    if (index === 0) {
      setFiles([]);
      setSample(null);
      if (next.length) {
        void (async () => {
          const { doc } = await openPdfForEditing(await next[0].arrayBuffer(), next[0].name);
          setSample({ doc, pageCount: doc.getPageCount() });
          setFiles(next);
        })().catch((reason) => setError(messageOf(reason, "This PDF could not be opened.")));
      }
    } else setFiles(next);
  };

  const choosePicture = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      const { openPicture } = await import("@/lib/image/signature");
      const { canvas, clear } = await openPicture(file, 2000);
      const mime = clear || file.type === "image/png" ? "image/png" : "image/jpeg";
      const blob = await canvasBlob(canvas, mime, 0.9);
      canvas.width = canvas.height = 0;
      if (!blob) throw new Error("This picture is too large for your browser.");
      setPicture({ bytes: new Uint8Array(await blob.arrayBuffer()), kind: mime === "image/png" ? "png" : "jpg", name: file.name });
      if (kind === "text") {
        // Pictures look best straight and smaller than the page.
        setKind("picture");
        setAngle(0);
        setSize(50);
      }
      setDone(null);
    } catch {
      setError(say("This picture couldn't be opened. Use PNG, JPG, WebP, SVG or HEIC.", "Cette image n'a pas pu être ouverte. Utilisez PNG, JPG, WebP, SVG ou HEIC.", "No se pudo abrir la imagen. Use PNG, JPG, WebP, SVG o HEIC.", "Не удалось открыть картинку. Подойдут PNG, JPG, WebP, SVG или HEIC.", "تعذر فتح هذه الصورة. استخدم PNG أو JPG أو WebP أو SVG أو HEIC."));
    }
  };

  // The preview is the real result for the first page that gets the mark, not a drawing of it.
  useEffect(() => {
    if (!sample || problem) return;
    let live = true;
    const timer = setTimeout(async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let pdf: any = null;
      try {
        const [{ PDFDocument }, { stampWatermark }, pdfjs] = await Promise.all([import("pdf-lib"), import("@/lib/pdf/watermark-pdf"), loadPdfJs()]);
        const options = optionsFor(sample.pageCount);
        const index = options.pages?.[0] ?? 0;
        const single = await PDFDocument.create();
        single.addPage((await single.copyPages(sample.doc, [index]))[0]);
        await stampWatermark(single, { ...options, pages: undefined, totalPages: sample.pageCount, pagesBefore: index });
        pdf = await pdfjs.getDocument({ data: await single.save({ updateFieldAppearances: false }), ...PDFJS_DOC_OPTIONS }).promise;
        const page = await pdf.getPage(1);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: 1100 / Math.max(base.width, base.height) });
        const buffer = document.createElement("canvas");
        buffer.width = Math.round(viewport.width);
        buffer.height = Math.round(viewport.height);
        await page.render({ canvasContext: buffer.getContext("2d")!, viewport }).promise;
        const canvas = preview.current;
        if (!live || !canvas) return;
        canvas.width = buffer.width;
        canvas.height = buffer.height;
        canvas.getContext("2d")!.drawImage(buffer, 0, 0);
      } catch {
        // The preview is a convenience; the download reports real errors.
      } finally {
        void pdf?.destroy();
      }
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [sample, optionsFor, problem]);

  const hasMark = kind === "text" ? text.trim() !== "" : picture !== null;

  const apply = async () => {
    if (!hasMark && pageNumbers === "none") {
      setError(say("Write a text, choose a picture or turn on page numbers.", "Écrivez un texte, choisissez une image ou activez la numérotation.", "Escriba un texto, elija una imagen o active los números de página.", "Введите текст, выберите картинку или включите номера страниц.", "اكتب نصا أو اختر صورة أو فعّل أرقام الصفحات."));
      return;
    }
    setError(null);
    setDone(null);
    setProgress(t.toolUi.watermark.applying);
    try {
      const [{ stampWatermark }, { packFiles }] = await Promise.all([import("@/lib/pdf/watermark-pdf"), import("@/lib/image/picture")]);
      const made: { name: string; blob: Blob }[] = [];
      for (const [i, file] of files.entries()) {
        if (files.length > 1) setProgress(`${t.toolUi.watermark.applying} ${i + 1} / ${files.length}`);
        const { doc } = await openPdfForEditing(await file.arrayBuffer(), file.name);
        await stampWatermark(doc, optionsFor(doc.getPageCount()));
        const bytes = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
        made.push({ name: `watermarked_${file.name}`, blob: new Blob([bytes as BlobPart], { type: "application/pdf" }) });
      }
      const { name, blob } = await packFiles(made, "watermarked_pdfs.zip");
      downloadBlob(blob, name, blob.type || "application/zip");
      setDone(
        say(
          `Saved "${name}"${files.length > 1 ? ` with ${files.length} PDFs` : ""}.`,
          `"${name}" enregistré.`,
          `"${name}" guardado.`,
          `Файл "${name}" сохранён.`,
          `تم حفظ "${name}".`
        )
      );
    } catch (reason) {
      setError(messageOf(reason, "The watermark couldn't be added."));
    } finally {
      setProgress(null);
    }
  };

  const change = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setDone(null);
  };
  const changePlace = (next: WatermarkPlace) => {
    // A mark that fills the page has no corner to go to.
    if (next !== "mc" && place === "mc" && size === 100) {
      setSize(next === "tile" ? 30 : 40);
      if (next !== "tile") setAngle(0);
    }
    change(setPlace)(next);
  };

  const spotNames: Record<string, Record<string, string>> = {
    t: {
      l: say("Top left", "En haut à gauche", "Arriba a la izquierda", "Вверху слева", "أعلى اليسار"),
      c: say("Top center", "En haut au centre", "Arriba al centro", "Вверху по центру", "أعلى الوسط"),
      r: say("Top right", "En haut à droite", "Arriba a la derecha", "Вверху справа", "أعلى اليمين"),
    },
    m: {
      l: say("Middle left", "Au milieu à gauche", "En medio a la izquierda", "Посередине слева", "وسط اليسار"),
      c: say("Middle", "Au milieu", "En el centro", "По центру", "الوسط"),
      r: say("Middle right", "Au milieu à droite", "En medio a la derecha", "Посередине справа", "وسط اليمين"),
    },
    b: {
      l: say("Bottom left", "En bas à gauche", "Abajo a la izquierda", "Внизу слева", "أسفل اليسار"),
      c: say("Bottom center", "En bas au centre", "Abajo al centro", "Внизу по центру", "أسفل الوسط"),
      r: say("Bottom right", "En bas à droite", "Abajo a la derecha", "Внизу справа", "أسفل اليمين"),
    },
  };

  const slider = (label: string, value: number, unit: string, min: number, max: number, set: (value: number) => void, step = 1) => (
    <label className={`${labelClass} space-y-1.5`}>
      <span className="flex justify-between">
        <span>{label}</span>
        <span dir="ltr" className="font-mono font-normal text-slate-500 dark:text-slate-400">
          {value}
          {unit}
        </span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} disabled={busy} onChange={(e) => change(set)(Number(e.target.value))} className="w-full accent-rose-600" />
    </label>
  );

  return (
    <ToolLayout
      toolId="watermark"
      title="Add Watermark & Page Numbers to PDF Online"
      description="Put a text or a logo over the pages of your PDF: anywhere on the page, at any angle, on the pages you choose. The file never leaves your device."
      faqs={[
        {
          question: "Can I use my logo as a watermark?",
          answer:
            "Yes. Choose Picture and add a PNG, JPG, WebP, SVG or HEIC file. See-through parts of a PNG or SVG stay see-through. You set the size, the angle, the opacity and the place on the page.",
        },
        {
          question: "Can I add both a watermark and page numbers at the same time?",
          answer:
            "Yes. Choose a place under Page numbers and 'Page X of Y' is added in the same go. For other styles, such as Roman numerals or your own first number, use the Add page numbers tool.",
        },
        {
          question: "Can I put the watermark on some pages only?",
          answer:
            "Yes. Type the pages, for example 1-3, 8. Leave the field empty for all pages. The preview shows the first page that gets the mark.",
        },
        {
          question: "Will the watermark cover the text?",
          answer:
            "Not if you keep the opacity low: 12 to 20 percent is easy to read through. You can also put the mark behind the page's content. On scans, which are one large picture, a mark behind the page can't be seen.",
        },
        {
          question: "Can I watermark several PDFs at once?",
          answer: "Yes. Add all of them. They get the same mark and are saved together as a ZIP.",
        },
      ]}
    >
      <div className="space-y-6">
        {files.length === 0 && <FileDropzone accept="application/pdf,.pdf" multiple onFilesSelected={(added) => void addFiles(added)} />}
        {files.length === 0 && error && <ErrorNote>{error}</ErrorNote>}

        {files.length > 0 && (
          <Workspace>
            <ul className="space-y-1.5">
              {files.map((file, i) => (
                <li key={`${i}-${file.name}`} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
                  <span className="min-w-0 truncate text-sm font-semibold text-slate-900 dark:text-white">{file.name}</span>
                  <span className="flex shrink-0 items-center gap-2 font-mono text-xs text-slate-500 dark:text-slate-400">
                    {fileSize(file.size)}
                    <button type="button" disabled={busy} onClick={() => removeFile(i)} aria-label={`${t.common.remove} ${file.name}`} className="rounded-lg p-1.5 hover:bg-slate-100 hover:text-rose-600 disabled:opacity-40 dark:hover:bg-slate-800">
                      <X className="h-4 w-4" />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
            <AddMore disabled={busy} onFiles={(added) => void addFiles(added)} label={say("Add more PDFs", "Ajouter des PDF", "Añadir más PDF", "Добавить ещё PDF", "إضافة ملفات PDF أخرى")} />

            <div className="grid items-start gap-5 lg:grid-cols-2">
              <div className="space-y-4">
                <Panel title={say("Watermark", "Filigrane", "Marca de agua", "Водяной знак", "العلامة المائية")} icon={Stamp}>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        ["text", Type, say("Text", "Texte", "Texto", "Текст", "نص")],
                        ["picture", ImagePlus, say("Picture", "Image", "Imagen", "Картинка", "صورة")],
                      ] as const
                    ).map(([id, Icon, label]) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={kind === id}
                        disabled={busy}
                        onClick={() => (id === "picture" && !picture ? pictureInput.current?.click() : change(setKind)(id))}
                        className={`flex items-center justify-center gap-2 rounded-lg border py-2 text-xs font-semibold ${
                          kind === id
                            ? "border-rose-500 bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
                            : "border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        }`}
                      >
                        <Icon className="h-4 w-4" aria-hidden="true" />
                        {label}
                      </button>
                    ))}
                  </div>
                  <input
                    ref={pictureInput}
                    type="file"
                    accept={pickerTypes(`${PICTURE_ACCEPT},.svg`)}
                    aria-label={say("Choose the picture", "Choisir l'image", "Elegir la imagen", "Выбрать картинку", "اختر الصورة")}
                    className="hidden"
                    onChange={(e) => {
                      void choosePicture(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />

                  {kind === "text" ? (
                    <>
                      <input
                        type="text"
                        value={text}
                        disabled={busy}
                        aria-label={t.toolUi.watermark.watermarkTextLabel}
                        onChange={(e) => change(setText)(e.target.value)}
                        placeholder={say("Your text, or empty for page numbers only", "Votre texte, ou vide pour la numérotation seule", "Su texto, o vacío para numerar solamente", "Ваш текст или пусто, если нужны только номера", "النص، أو اتركه فارغا لأرقام الصفحات فقط")}
                        className={inputClass}
                      />
                      <div className="flex flex-wrap gap-1.5">
                        {PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            disabled={busy}
                            onClick={() => change(setText)(preset)}
                            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:border-rose-400 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
                        <div role="group" aria-label={say("Color", "Couleur", "Color", "Цвет", "اللون")} className="flex items-center gap-1.5">
                          {COLORS.map((option) => (
                            <button
                              key={option}
                              type="button"
                              aria-label={option}
                              aria-pressed={color === option}
                              disabled={busy}
                              onClick={() => change(setColor)(option)}
                              style={{ backgroundColor: option }}
                              className={`h-7 w-7 rounded-full border-2 border-white shadow-sm dark:border-slate-900 ${color === option ? "ring-2 ring-rose-500" : "ring-1 ring-slate-300 dark:ring-slate-600"}`}
                            />
                          ))}
                          <input
                            type="color"
                            value={color}
                            disabled={busy}
                            aria-label={say("Own color", "Autre couleur", "Otro color", "Свой цвет", "لون آخر")}
                            onChange={(e) => change(setColor)(e.target.value)}
                            className="h-8 w-9 cursor-pointer rounded border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900"
                          />
                        </div>
                        <Choice
                          quiet
                          label={say("Font", "Police", "Fuente", "Шрифт", "الخط")}
                          value={font}
                          disabled={busy}
                          onChange={change(setFont)}
                          options={[
                            { value: "sans", label: "Sans" },
                            { value: "serif", label: "Serif" },
                            { value: "mono", label: "Mono" },
                          ]}
                        />
                      </div>
                    </>
                  ) : (
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <span className="min-w-0 truncate font-semibold text-slate-800 dark:text-slate-200">{picture?.name}</span>
                      <QuietButton label={say("Change picture", "Changer d'image", "Cambiar imagen", "Другая картинка", "تغيير الصورة")} disabled={busy} onClick={() => pictureInput.current?.click()} className="shrink-0 px-3 py-2" />
                    </div>
                  )}
                </Panel>

                <Panel>
                  <div className="grid gap-4 sm:grid-cols-[auto_1fr]">
                    <div className="space-y-1.5">
                      <p className={labelClass}>{say("Place", "Position", "Posición", "Место", "الموضع")}</p>
                      <div dir="ltr" role="radiogroup" aria-label={say("Place", "Position", "Posición", "Место", "الموضع")} className="grid w-28 grid-cols-3 gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1.5 dark:border-slate-700 dark:bg-slate-950">
                        {SPOTS.map((spot) => (
                          <button
                            key={spot}
                            type="button"
                            role="radio"
                            aria-checked={place === spot}
                            aria-label={spotNames[spot[0]][spot[1]]}
                            data-spot={spot}
                            disabled={busy}
                            onClick={() => changePlace(spot)}
                            className={`h-8 rounded ${place === spot ? "bg-rose-600" : "border border-slate-300 bg-white hover:border-rose-400 hover:bg-rose-50 dark:border-slate-600 dark:bg-slate-800 dark:hover:bg-slate-700"}`}
                          />
                        ))}
                      </div>
                      <button
                        type="button"
                        aria-pressed={place === "tile"}
                        disabled={busy}
                        onClick={() => changePlace(place === "tile" ? "mc" : "tile")}
                        className={`w-28 rounded-lg border px-2 py-1.5 text-[11px] font-semibold ${place === "tile" ? "border-rose-500 bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300" : "border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"}`}
                      >
                        {say("All over", "Partout", "Por toda la página", "По всей странице", "على كامل الصفحة")}
                      </button>
                    </div>
                    <div className="space-y-3">
                      {slider(say("Opacity", "Opacité", "Opacidad", "Непрозрачность", "العتامة"), opacity, "%", 5, 100, setOpacity)}
                      {slider(say("Size", "Taille", "Tamaño", "Размер", "الحجم"), size, "%", 5, 100, setSize)}
                      {slider(say("Angle", "Angle", "Ángulo", "Угол", "الزاوية"), angle, "°", -90, 90, setAngle, 5)}
                    </div>
                  </div>
                  <Choice
                    label={say("Layer", "Calque", "Capa", "Слой", "الطبقة")}
                    value={layer}
                    disabled={busy}
                    onChange={change(setLayer)}
                    options={[
                      { value: "over", label: say("Over the page", "Sur la page", "Sobre la página", "Поверх страницы", "فوق الصفحة") },
                      { value: "under", label: say("Behind the text", "Derrière le texte", "Detrás del texto", "Под текстом", "خلف النص") },
                    ]}
                  />
                  <label className={`${labelClass} space-y-1.5`}>
                    <span className="flex items-center gap-1.5">
                      <Layers className="h-3.5 w-3.5 text-rose-600" aria-hidden="true" />
                      {say("Pages", "Pages", "Páginas", "Страницы", "الصفحات")}
                    </span>
                    <input
                      type="text"
                      dir="ltr"
                      value={range}
                      disabled={busy}
                      aria-invalid={Boolean(problem)}
                      onChange={(e) => change(setRange)(e.target.value)}
                      placeholder={say("all, or 1-3, 8", "toutes, ou 1-3, 8", "todas, o 1-3, 8", "все или 1-3, 8", "الكل أو 1-3, 8")}
                      className={`${inputClass} font-mono ${isRTL ? "text-right" : ""}`}
                    />
                    {problem && <span className="block text-xs font-normal text-red-700 dark:text-red-400">{problem}</span>}
                  </label>
                </Panel>

                <Panel title={t.toolUi.watermark.pageNumbersLabel} icon={Hash}>
                  <Choice
                    quiet
                    label={t.toolUi.watermark.pageNumbersLabel}
                    value={pageNumbers}
                    disabled={busy}
                    onChange={change(setPageNumbers)}
                    options={[
                      { value: "none", label: say("None", "Aucun", "Ninguno", "Нет", "بدون") },
                      { value: "bottom-center", label: say("Bottom center", "En bas au centre", "Abajo al centro", "Внизу по центру", "أسفل الوسط") },
                      { value: "bottom-right", label: say("Bottom right", "En bas à droite", "Abajo a la derecha", "Внизу справа", "أسفل اليمين") },
                      { value: "top-right", label: say("Top right", "En haut à droite", "Arriba a la derecha", "Вверху справа", "أعلى اليمين") },
                    ]}
                  />
                </Panel>
              </div>

              <div className="flex justify-center rounded-xl border border-slate-200 bg-slate-100 p-3 lg:sticky lg:top-20 dark:border-slate-800 dark:bg-slate-950">
                <canvas ref={preview} role="img" aria-label={say("Preview", "Aperçu", "Vista previa", "Предпросмотр", "معاينة")} className="max-h-[70vh] w-auto max-w-full bg-white shadow-sm" />
              </div>
            </div>

            {error && <ErrorNote>{error}</ErrorNote>}
            {done && <ToolSuccessAlert message={done} />}

            <div className="flex justify-end border-t border-slate-200 pt-4 dark:border-slate-800">
              <MainButton label={t.toolUi.watermark.applyBtn} busy={busy} busyLabel={progress ?? undefined} disabled={Boolean(problem)} onClick={() => void apply()} />
            </div>
          </Workspace>
        )}
      </div>
    </ToolLayout>
  );
}
