"use client";

import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, Camera, Check, ChevronLeft, ChevronRight, FileDown, Image as ImageIcon, Loader2, Maximize, Move, Plus, RotateCw, SlidersHorizontal, Sparkles, Trash2 } from "lucide-react";
import { ToolSuccessAlert } from "@/components/common/ToolSuccessAlert";
import { ToolLayout } from "@/components/tools/ToolLayout";
import { CameraDialog } from "@/components/tools/scan/CameraDialog";
import { CornerEditor, isPageShape } from "@/components/tools/scan/CornerEditor";
import { useLanguage } from "@/context/LanguageContext";
import { downloadBlob } from "@/lib/pdf/pdf-utils";
import { FULL_FRAME, type FilterType, type Point } from "@/lib/scanner/image-processing";
import { useEarlyFiles } from "@/lib/use-early-files";
import { findCorners, forgetScan, photoFromCanvas, photoFromFile, renderScan, scansToPdf, suggestFilter, type ScanLook, type ScannedPage, type ScanPhoto } from "@/lib/scanner/scan-page";

const PICTURES = "image/*,.heic,.heif";
let serial = 0;

/** Lets the browser show the spinner before heavy work starts. */
const nextPaint = () => (document.hidden ? Promise.resolve() : new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));

export default function ScanToPdfPage() {
  const { t } = useLanguage();
  const labels = t.toolUi.scan;
  const shared = t.toolUi.edit;
  const [step, setStep] = useState<"input" | "crop" | "result">("input");
  /** The photo whose corners are being set; `page` is the page it already belongs to. */
  const [crop, setCrop] = useState<{ photo: ScanPhoto; page: ScannedPage | null } | null>(null);
  const [corners, setCorners] = useState<Point[]>(FULL_FRAME);
  const [pages, setPages] = useState<ScannedPage[]>([]);
  const [active, setActive] = useState(0);
  const [strength, setStrength] = useState<{ id: string; value: number } | null>(null);
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const uploadRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);

  // Pictures are kept as object URLs; free them when the tool is left.
  const urls = useRef(new Set<string>());
  const keep = <T extends { url: string }>(item: T) => {
    urls.current.add(item.url);
    return item;
  };
  const drop = (url: string) => {
    URL.revokeObjectURL(url);
    urls.current.delete(url);
  };
  useEffect(() => {
    const all = urls.current;
    return () => {
      all.forEach((url) => URL.revokeObjectURL(url));
      all.clear();
      forgetScan();
    };
  }, []);

  const work = async (label: string, action: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    setSaved(null);
    try {
      await nextPaint();
      await action();
    } catch (reason) {
      setError(reason instanceof Error && reason.message ? reason.message : labels.failed);
    } finally {
      setBusy(null);
    }
  };

  const startCrop = async (photo: ScanPhoto) => {
    setCorners(await findCorners(photo));
    setCrop({ photo, page: null });
    setStep("crop");
  };

  const makePage = async (photo: ScanPhoto, look: ScanLook): Promise<ScannedPage> => {
    const blob = await renderScan(photo, look);
    return keep({ ...look, id: `p${++serial}`, photo, blob, url: URL.createObjectURL(blob) });
  };

  /** One photo opens the corner editor. Several photos are cut out by themselves; each page can still be changed. */
  const addFiles = (list: FileList | File[]) => {
    const files = Array.from(list);
    if (!files.length) return;
    void work(labels.working, async () => {
      const bad: string[] = [];
      const made: ScannedPage[] = [];
      for (const [i, file] of files.entries()) {
        if (files.length > 1) setBusy(`${labels.working} ${i + 1} / ${files.length}`);
        let photo: ScanPhoto;
        try {
          photo = keep(await photoFromFile(file));
        } catch {
          bad.push(file.name);
          continue;
        }
        if (files.length === 1) return startCrop(photo);
        const found = await findCorners(photo);
        made.push(await makePage(photo, { corners: found, turn: 0, filter: await suggestFilter(photo, found), bwOffset: 0 }));
      }
      if (made.length) {
        setPages([...pages, ...made]);
        setActive(pages.length);
        setStep("result");
      }
      if (bad.length) setError(files.length === 1 ? shared.badPicture : `${shared.badPicture} (${bad.join(", ")})`);
    });
  };

  useEarlyFiles(uploadRef, addFiles);
  useEarlyFiles(phoneRef, addFiles);

  // Photos dropped on the home page.
  const addRef = useRef(addFiles);
  useEffect(() => {
    addRef.current = addFiles;
  });
  useEffect(() => {
    const home = window as Window & { __pdfStudioPendingFiles?: File[] | null };
    const waiting = home.__pdfStudioPendingFiles;
    if (!waiting?.length) return;
    home.__pdfStudioPendingFiles = null;
    setTimeout(() => addRef.current(waiting), 0);
  }, []);
  useEffect(() => {
    if (step !== "input") return;
    const paste = (e: ClipboardEvent) => e.clipboardData?.files.length && addRef.current(e.clipboardData.files);
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [step]);

  const page = pages[active];

  const finishCrop = () =>
    void work(labels.working, async () => {
      if (!crop) return;
      const { photo, page: old } = crop;
      const made = await makePage(photo, { corners, turn: old?.turn ?? 0, bwOffset: old?.bwOffset ?? 0, filter: old?.filter ?? (await suggestFilter(photo, corners)) });
      if (old) {
        drop(old.url);
        setPages(pages.map((p) => (p.id === old.id ? made : p)));
      } else {
        setPages([...pages, made]);
        setActive(pages.length);
      }
      setCrop(null);
      setStep("result");
    });

  const leaveCrop = () => {
    if (crop && !crop.page) drop(crop.photo.url);
    setCrop(null);
    setError(null);
    setStep(pages.length ? "result" : "input");
  };

  const change = (look: Partial<ScanLook>) =>
    void work(labels.working, async () => {
      if (!page) return;
      const next = { ...page, ...look };
      const blob = await renderScan(page.photo, next);
      drop(page.url);
      const made = keep({ ...next, blob, url: URL.createObjectURL(blob) });
      setPages((all) => all.map((p) => (p.id === page.id ? made : p)));
    });

  // The B&W strength is applied shortly after the slider stops.
  const changeRef = useRef(change);
  useEffect(() => {
    changeRef.current = change;
  });
  const shownStrength = page && strength?.id === page.id ? strength.value : page?.bwOffset ?? 0;
  useEffect(() => {
    if (!page || busy || page.filter !== "bw" || shownStrength === page.bwOffset) return;
    const timer = setTimeout(() => changeRef.current({ bwOffset: shownStrength }), 180);
    return () => clearTimeout(timer);
  }, [page, busy, shownStrength]);

  const move = (by: number) => {
    const next = [...pages];
    [next[active], next[active + by]] = [next[active + by], next[active]];
    setPages(next);
    setActive(active + by);
    setSaved(null);
  };

  const remove = () => {
    drop(page.url);
    drop(page.photo.url);
    const next = pages.filter((p) => p.id !== page.id);
    setPages(next);
    setActive(Math.max(0, Math.min(active, next.length - 1)));
    setSaved(null);
    if (!next.length) setStep("input");
  };

  const save = () =>
    void work(labels.exporting, async () => {
      const now = new Date();
      const name = `scan-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}.pdf`;
      downloadBlob(await scansToPdf(pages), name);
      setSaved(name);
    });

  const hasPhoneCamera = () => window.matchMedia("(pointer: coarse)").matches;
  const takePhoto = () => (hasPhoneCamera() ? phoneRef.current?.click() : setCamera(true));
  /** Labels open the file window by themselves, so a tap works before the page's code has loaded. */
  const asButton = (open: () => void) => ({
    role: "button",
    tabIndex: 0,
    "aria-disabled": busy !== null,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      if (busy === null) open();
    },
  });

  const shape = isPageShape(corners);
  const small = "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800";
  const main = "inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-6 text-sm font-semibold text-white shadow-md shadow-rose-600/20 transition-colors hover:bg-rose-500 disabled:opacity-40 sm:w-auto";
  const card = "group flex flex-col items-center justify-center gap-4 rounded-2xl border border-slate-200 bg-slate-50/60 p-8 text-center transition-all hover:border-rose-400 hover:bg-white hover:shadow-md aria-disabled:opacity-60 cursor-pointer sm:p-10 dark:border-slate-800 dark:bg-slate-900/50 dark:hover:border-rose-500";
  const badge = "flex h-16 w-16 items-center justify-center rounded-2xl border border-rose-100 bg-rose-50 text-rose-600 dark:border-rose-900/50 dark:bg-rose-950/50 dark:text-rose-400";
  const filters: [FilterType, string][] = [["original", labels.filterOriginal], ["magic", labels.filterColor], ["bw", labels.filterClean], ["grayscale", labels.filterGray]];
  const input = (ref: React.RefObject<HTMLInputElement | null>, props: React.InputHTMLAttributes<HTMLInputElement>) => (
    <input
      ref={ref} type="file" accept={PICTURES} disabled={busy !== null} className="hidden" {...props}
      onChange={(e) => {
        addFiles(Array.from(e.target.files ?? []));
        e.target.value = "";
      }}
    />
  );

  return (
    <ToolLayout toolId="scan"
      title="Online Document Scanner to PDF"
      description="Scan physical receipts, invoices, IDs, and paper contracts using your phone camera or uploaded photos with automatic edge detection and perspective correction."
      faqs={[
        {
          question: "How does the browser-based document scanner work?",
          answer:
            "Take a photo with your phone or webcam, or choose photos you already have. The tool finds the four corners of the paper, straightens the page and cleans it up. You can move the corners yourself if they are not right.",
        },
        {
          question: "Which scan filter should I use for text documents and receipts?",
          answer:
            "The color filter whitens the paper and keeps ink colors. The black and white filter gives sharp black text on white paper, like an office scan. For photos and slides, use Original.",
        },
        {
          question: "Can I scan multiple pages into a single PDF?",
          answer:
            "Yes. Choose several photos at once, or add pages one by one. You can turn, reorder and delete pages before you download them as one PDF.",
        },
        {
          question: "Can I scan iPhone photos in HEIC format?",
          answer: "Yes. HEIC photos open in every browser here, along with JPG, PNG and WebP. Nothing is uploaded: the photos are processed on your device.",
        },
      ]}
    >
      <div className="space-y-5">
        {input(uploadRef, { id: "scan-upload", multiple: true })}
        {input(phoneRef, { id: "scan-camera", capture: "environment" })}

        {step === "input" && (
          <>
            <div
              className="grid grid-cols-1 gap-5 sm:grid-cols-2"
              onDragOver={(e) => {
                e.preventDefault();
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(false);
                addFiles(e.dataTransfer.files);
              }}
            >
              <label
                htmlFor="scan-camera"
                {...asButton(takePhoto)}
                onClick={(e) => {
                  if (hasPhoneCamera()) return;
                  e.preventDefault();
                  if (busy === null) setCamera(true);
                }}
                className={card}
              >
                <span className={badge}><Camera className="h-8 w-8" /></span>
                <span>
                  <span className="block text-base font-bold text-slate-900 dark:text-white">{labels.takePhoto}</span>
                  <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">{labels.takePhotoDesc}</span>
                </span>
              </label>
              <label htmlFor="scan-upload" {...asButton(() => uploadRef.current?.click())} className={`${card} ${over ? "border-rose-500 bg-rose-50" : ""}`}>
                <span className={badge}>{busy ? <Loader2 className="h-8 w-8 animate-spin" /> : <ImageIcon className="h-8 w-8" />}</span>
                <span>
                  <span className="block text-base font-bold text-slate-900 dark:text-white">{busy ?? labels.uploadImage}</span>
                  <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">{labels.uploadImageDesc}</span>
                </span>
              </label>
            </div>
            {pages.length > 0 && (
              <button type="button" onClick={() => setStep("result")} className={small}>
                <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
                {labels.backToPages.replace("{count}", String(pages.length))}
              </button>
            )}
          </>
        )}

        {step === "crop" && crop && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <Move className="h-4 w-4 shrink-0 text-rose-600" />
                {labels.cornersHint}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => void findCorners(crop.photo).then(setCorners)} className={small}>
                  <Sparkles className="h-3.5 w-3.5 text-rose-600" />
                  {labels.findEdges}
                </button>
                <button type="button" onClick={() => setCorners(FULL_FRAME)} className={small}>
                  <Maximize className="h-3.5 w-3.5" />
                  {labels.wholePhoto}
                </button>
              </div>
            </div>
            <CornerEditor photo={crop.photo} corners={corners} onChange={setCorners} label={labels.corner} />
            {!shape && <p role="alert" className="text-xs text-amber-800 dark:text-amber-300">{labels.badCorners}</p>}
            <div className="flex flex-col-reverse items-center justify-between gap-3 sm:flex-row">
              <button type="button" onClick={leaveCrop} className={`${small} w-full sm:w-auto`}>{t.toolUi.sign.cancel}</button>
              <button type="button" onClick={finishCrop} disabled={busy !== null || !shape} className={main}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                {busy ?? labels.next}
              </button>
            </div>
          </>
        )}

        {step === "result" && page && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-rose-600" />
              {filters.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={page.filter === id}
                  disabled={busy !== null}
                  onClick={() => page.filter !== id && change({ filter: id })}
                  className={`min-h-10 rounded-lg border px-3 text-xs font-semibold transition-colors disabled:cursor-wait ${
                    page.filter === id ? "border-rose-600 bg-rose-600 text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {page.filter === "bw" && (
              <label className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                <span className="font-semibold">{labels.strength}</span>
                <span className="flex flex-1 basis-56 items-center gap-3">
                  {labels.lighter}
                  <input type="range" min={-40} max={40} step={5} value={shownStrength} onChange={(e) => setStrength({ id: page.id, value: Number(e.target.value) })} className="h-10 min-w-0 flex-1 accent-rose-600" />
                  {labels.darker}
                </span>
              </label>
            )}

            <div className="relative flex justify-center overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 p-3 sm:p-4 dark:border-slate-800 dark:bg-slate-950">
              {busy && (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/50 dark:bg-slate-950/50">
                  <Loader2 className="h-6 w-6 animate-spin text-rose-600" />
                </div>
              )}
              {/* eslint-disable-next-line @next/next/no-img-element -- a picture made in the browser */}
              <img src={page.url} alt="" data-testid="scan-result" className="max-h-[62vh] max-w-full border border-slate-200 bg-white object-contain shadow-lg" />
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2">
              <button type="button" disabled={busy !== null} onClick={() => change({ turn: (page.turn + 1) % 4 })} className={small}>
                <RotateCw className="h-4 w-4" />
                {labels.turn}
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => {
                  setCorners(page.corners);
                  setCrop({ photo: page.photo, page });
                  setStep("crop");
                }}
                className={small}
              >
                <Move className="h-4 w-4" />
                {labels.adjust}
              </button>
              {pages.length > 1 && (
                <>
                  <button type="button" disabled={busy !== null || active === 0} onClick={() => move(-1)} aria-label={labels.earlier} title={labels.earlier} className={small}><ChevronLeft className="h-4 w-4 rtl:rotate-180" /></button>
                  <span className="text-xs font-bold text-slate-600 tabular-nums dark:text-slate-300" dir="ltr">{active + 1} / {pages.length}</span>
                  <button type="button" disabled={busy !== null || active === pages.length - 1} onClick={() => move(1)} aria-label={labels.later} title={labels.later} className={small}><ChevronRight className="h-4 w-4 rtl:rotate-180" /></button>
                </>
              )}
              <button type="button" disabled={busy !== null} onClick={remove} className={`${small} hover:text-red-600`}>
                <Trash2 className="h-4 w-4" />
                {shared.remove}
              </button>
            </div>

            <div className="flex items-center gap-3 overflow-x-auto p-1">
              {pages.map((p, i) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={i === active}
                  aria-label={`${i + 1} / ${pages.length}`}
                  disabled={busy !== null}
                  onClick={() => setActive(i)}
                  className={`relative shrink-0 rounded-lg border bg-white p-1 ${i === active ? "border-rose-600 ring-2 ring-rose-500/20" : "border-slate-200 hover:border-slate-400 dark:border-slate-700"}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- a picture made in the browser */}
                  <img src={p.url} alt="" className="h-20 w-16 rounded object-contain" />
                  <span className="absolute bottom-1.5 left-1.5 rounded bg-slate-900/90 px-1 font-mono text-[10px] text-white">{i + 1}</span>
                </button>
              ))}
              <button type="button" disabled={busy !== null} onClick={() => setStep("input")} className="flex h-[88px] w-20 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 bg-white px-1 text-center text-[11px] font-semibold text-slate-600 hover:border-rose-500 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300">
                <Plus className="h-4 w-4" />
                {labels.addPage}
              </button>
            </div>

            <div className="flex justify-end">
              <button type="button" onClick={save} disabled={busy !== null} className={main}>
                {busy === labels.exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
                {busy === labels.exporting ? busy : `${labels.exportBtn} (${pages.length})`}
              </button>
            </div>
          </>
        )}

        {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">{error}</p>}
        {saved && <ToolSuccessAlert message={shared.saved.replace("{name}", saved)} />}

        {camera && (
          <CameraDialog
            onClose={() => setCamera(false)}
            onPhoto={(canvas) => {
              setCamera(false);
              void work(labels.working, async () => startCrop(keep(await photoFromCanvas(canvas))));
            }}
          />
        )}
      </div>
    </ToolLayout>
  );
}
