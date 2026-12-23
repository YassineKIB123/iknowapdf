"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { BookmarkCheck, Calendar, CheckSquare, ChevronLeft, ChevronRight, Download, FileText, Loader2, Plus, ShieldCheck, Stamp, X } from "lucide-react";
import { ToolSuccessAlert } from "@/components/common/ToolSuccessAlert";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { SignatureDialog } from "@/components/tools/SignatureDialog";
import { SignStage, type PageSize } from "@/components/tools/SignStage";
import { ToolLayout } from "@/components/tools/ToolLayout";
import { useLanguage } from "@/context/LanguageContext";
import { checkMark, loadSignature, textToPicture, type PlacedPicture } from "@/lib/image/signature";
import { downloadBlob, ensureUnlockedPdf, loadPdfJs, PDFJS_DOC_OPTIONS, PdfPasswordRequiredError } from "@/lib/pdf/pdf-utils";
import type { PlacedMark, SignedPdf } from "@/lib/pdf/sign-pdf";

const SAVED_KEY = "pdfstudio_saved_signature_v1";
/** Text stamps are drawn at 160 pixels and placed at 13 points on an A4 page. */
const STAMP_SCALE = 13 / 160 / 595;

let serial = 0;

/** Today, written so that day and month can't be mixed up, the way the reader's own language does it. */
function today(language: string): string {
  const own = navigator.language.toLowerCase().startsWith(language.toLowerCase()) ? navigator.language : language.toLowerCase();
  return new Intl.DateTimeFormat(own === "ar" ? "ar-u-nu-latn" : own, { day: "numeric", month: "short", year: "numeric" }).format(new Date());
}

export default function SignPdfPage() {
  const { t, language } = useLanguage();
  const labels = t.toolUi.sign;
  const shared = t.toolUi.edit;
  const [open, setOpen] = useState<{ file: File; pdf: PDFDocumentProxy } | null>(null);
  const [opening, setOpening] = useState(false);
  const [page, setPage] = useState(1);
  const [marks, setMarks] = useState<PlacedMark[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [kept, setKept] = useState<PlacedPicture | null>(null);
  const [creating, setCreating] = useState(false);
  const [watermark, setWatermark] = useState("");
  const [record, setRecord] = useState(false);
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<(SignedPdf & { name: string }) | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const sizes = useRef(new Map<number, PageSize>());

  useEffect(() => {
    let live = true;
    let src: string | null = null;
    try {
      src = localStorage.getItem(SAVED_KEY);
    } catch {}
    if (src) loadSignature(src).then((picture) => live && setKept(picture), () => undefined);
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => () => void open?.pdf.loadingTask.destroy(), [open]);

  const openFile = async ([file]: File[]) => {
    if (!file) return;
    setOpening(true);
    setError(null);
    try {
      const pdfjs = await loadPdfJs();
      const data = await (await ensureUnlockedPdf(file)).arrayBuffer();
      const pdf: PDFDocumentProxy = await pdfjs.getDocument({ data, ...PDFJS_DOC_OPTIONS }).promise;
      sizes.current.clear();
      setPage(1);
      setMarks([]);
      setSelected(null);
      setSaved(null);
      setOpen({ file, pdf });
    } catch (reason) {
      const locked = reason instanceof PdfPasswordRequiredError || (reason as { name?: string })?.name === "PasswordException";
      setError(locked ? shared.needsPassword : shared.openFailed);
    } finally {
      setOpening(false);
    }
  };

  const change = (next: (all: PlacedMark[]) => PlacedMark[]) => {
    setMarks(next);
    setSaved(null);
  };

  /** Puts a picture in the middle of the part of the page that is on screen. `width` is a share of the page. */
  const place = (picture: PlacedPicture | null, width: number, tallest = 1) => {
    const size = sizes.current.get(page);
    const sheet = sheetRef.current?.getBoundingClientRect();
    if (!picture || !size || !sheet) return;
    const perWidth = ((picture.height / picture.width) * size.width) / size.height;
    const share = Math.min(width, 0.9, tallest / perWidth, 0.9 / perWidth);
    const top = Math.max(sheet.top, 90);
    const bottom = Math.max(top, Math.min(sheet.bottom, window.innerHeight));
    let x = 0.5 - share / 2;
    let y = Math.max(0.02, Math.min(0.98 - share * perWidth, ((top + bottom) / 2 - sheet.top) / sheet.height - (share * perWidth) / 2));
    while (marks.some((m) => m.page === page && Math.abs(m.x - x) < 0.01 && Math.abs(m.y - y) < 0.01) && x < 0.9 - share && y < 0.95 - share * perWidth) {
      x += 0.03;
      y += 0.03;
    }
    const id = `m${++serial}`;
    change((all) => [...all, { id, page, picture, x, y, width: share }]);
    setSelected(id);
  };

  const keep = (picture: PlacedPicture | null) => {
    setKept(picture);
    try {
      if (picture) localStorage.setItem(SAVED_KEY, picture.src);
      else localStorage.removeItem(SAVED_KEY);
    } catch {
      // Storage is full or blocked: the signature still works until the page is closed.
    }
  };

  const sign = async () => {
    if (!open) return;
    setSigning(true);
    setError(null);
    setSaved(null);
    try {
      const { signPdf } = await import("@/lib/pdf/sign-pdf");
      const result = await signPdf(open.file, marks, watermark, record);
      const name = `signed_${open.file.name}`;
      downloadBlob(result.bytes, name);
      setSaved({ ...result, name });
    } catch (reason) {
      setError(`${shared.saveFailed}${reason instanceof Error && reason.message ? ` ${reason.message}` : ""}`);
    } finally {
      setSigning(false);
    }
  };

  const onSize = useCallback((number: number, size: PageSize) => void sizes.current.set(number, size), []);
  const onError = useCallback(() => setError(shared.pageFailed), [shared.pageFailed]);
  const showPage = (number: number) => {
    setPage(number);
    setSelected(null);
    setError(null);
  };

  const ready = marks.length > 0 || Boolean(watermark.trim());
  const count = open?.pdf.numPages ?? 0;
  const button = "inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800";
  const arrow = "flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-100 disabled:opacity-30 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800";
  const row = "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900";

  return (
    <ToolLayout toolId="sign"
      title="Sign PDF Online — Electronic Signature & Stamps"
      description="Draw, type, or upload your signature, place date stamps and checkmarks, and sign PDF contracts 100% privately in your browser."
      faqs={[
        {
          question: "How do I sign a PDF document online without uploading it?",
          answer:
            "Open your PDF above and click 'New Signature'. Draw it with your mouse or finger, type your name in a handwriting font, or choose a photo of your signature. Drag it to the right place, pull the corner to resize it, and click 'Sign & Download PDF'. The file never leaves your device.",
        },
        {
          question: "Can I use a photo of my signature on paper?",
          answer:
            "Yes. Choose the photo in the Upload tab. The paper behind the ink is removed and empty edges are cut off, so only the signature lands on the page.",
        },
        {
          question: "Can I save my signature for future documents?",
          answer:
            "Yes. Your last signature is kept in this browser, on this device only, so you can add it to the next contract with one click. Use the small x next to 'Insert saved' to delete it, for example on a shared computer.",
        },
        {
          question: "Can I add dates and checkmarks to PDF forms?",
          answer:
            "Yes. The Date button adds today's date and the Check mark button adds a tick. Both can be moved, resized and placed on any page. To type in form fields, use the Edit PDF tool.",
        },
        {
          question: "Is this a certificate-based digital signature?",
          answer:
            "No. It is a simple electronic signature: a picture of your signature on the page. The optional record page notes the date and the SHA-256 fingerprint of the original file, but it is not a certificate from a trust provider.",
        },
      ]}
    >
      {!open ? (
        <div className="space-y-3">
          {opening ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white py-20 text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
              <Loader2 className="h-5 w-5 animate-spin text-rose-600" />
              {shared.opening}
            </div>
          ) : (
            <FileDropzone accept="application/pdf,.pdf" multiple={false} onFilesSelected={openFile} />
          )}
          {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">{error}</p>}
        </div>
      ) : (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50/60 p-3 max-sm:-mx-4 sm:p-5 dark:border-slate-800 dark:bg-slate-900/60">
          <div className="flex items-center gap-3">
            <FileText className="h-5 w-5 shrink-0 text-emerald-600" />
            <h2 className="min-w-0 flex-1 truncate text-sm font-bold text-slate-900 dark:text-white">{open.file.name}</h2>
            <button
              type="button"
              aria-label={shared.closePdf}
              title={shared.closePdf}
              onClick={() => (!marks.length || saved || window.confirm(shared.closeConfirm)) && setOpen(null)}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setCreating(true)} className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-xs font-bold text-white shadow-md shadow-rose-600/20 transition-colors hover:bg-rose-500">
              <Plus className="h-4 w-4" />
              {labels.newSignature}
            </button>
            {kept && (
              <div className="inline-flex min-h-10 items-stretch overflow-hidden rounded-xl border border-rose-200 bg-rose-50 text-xs font-semibold text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300">
                <button type="button" onClick={() => place(kept, 0.28, 0.12)} className="inline-flex items-center gap-1.5 ps-3 pe-2 hover:bg-rose-100 dark:hover:bg-rose-900/40">
                  <BookmarkCheck className="h-3.5 w-3.5" />
                  {labels.insertSaved}
                </button>
                <button type="button" aria-label={labels.forgetSaved} title={labels.forgetSaved} onClick={() => keep(null)} className="px-2.5 hover:bg-rose-100 dark:hover:bg-rose-900/40">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                const picture = textToPicture(today(language), "#0f172a", "SIZE Arial, Helvetica, sans-serif");
                if (picture) place(picture, picture.width * STAMP_SCALE);
              }}
              className={button}
            >
              <Calendar className="h-3.5 w-3.5 text-blue-600" />
              {labels.date}
            </button>
            <button type="button" onClick={() => place(checkMark("#059669"), 0.03)} className={button}>
              <CheckSquare className="h-3.5 w-3.5 text-emerald-600" />
              {labels.check}
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
            <span>{marks.some((m) => m.page === page) ? labels.hintMove : labels.hintEmpty}</span>
            {count > 1 && (
              <div className="flex shrink-0 items-center gap-2" dir="ltr">
                <button type="button" onClick={() => showPage(page - 1)} disabled={page <= 1} aria-label={shared.previousPage} title={shared.previousPage} className={arrow}><ChevronLeft className="h-4 w-4" /></button>
                <span className="font-mono font-bold text-slate-900 tabular-nums dark:text-white">{page} / {count}</span>
                <button type="button" onClick={() => showPage(page + 1)} disabled={page >= count} aria-label={shared.nextPage} title={shared.nextPage} className={arrow}><ChevronRight className="h-4 w-4" /></button>
              </div>
            )}
          </div>

          <div onClick={() => setSelected(null)} className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-200/70 p-2 sm:p-6 dark:border-slate-800 dark:bg-slate-950">
            <SignStage
              key={page}
              pdf={open.pdf}
              page={page}
              marks={marks.filter((m) => m.page === page)}
              selected={selected}
              sheetRef={sheetRef}
              labels={{ remove: shared.remove, mark: labels.hintMove }}
              onSize={onSize}
              onSelect={setSelected}
              onChange={(mark) => change((all) => all.map((m) => (m.id === mark.id ? mark : m)))}
              onRemove={(id) => change((all) => all.filter((m) => m.id !== id))}
              onError={onError}
            />
          </div>

          <label className={row}>
            <Stamp className="h-4 w-4 shrink-0 text-rose-600" />
            <span className="font-semibold text-slate-700 dark:text-slate-200">{labels.watermark}</span>
            <input
              type="text"
              value={watermark}
              maxLength={120}
              onChange={(e) => {
                setWatermark(e.target.value);
                setSaved(null);
              }}
              placeholder={labels.watermarkPlaceholder}
              className="min-h-10 min-w-0 flex-1 basis-56 rounded-lg border border-slate-200 bg-slate-50 px-3 text-base text-slate-900 placeholder-slate-400 focus:border-rose-500 focus:outline-none sm:text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </label>

          <label className={`${row} cursor-pointer`}>
            <input
              type="checkbox"
              checked={record}
              onChange={(e) => {
                setRecord(e.target.checked);
                setSaved(null);
              }}
              className="h-4 w-4 accent-emerald-600"
            />
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" />
            <span className="flex-1 basis-56">
              <span className="font-semibold text-slate-700 dark:text-slate-200">{labels.record}</span>
              <span className="block text-slate-500 dark:text-slate-400">{labels.recordHint}</span>
            </span>
          </label>

          {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">{error}</p>}
          {saved && (
            <div className="space-y-2">
              <ToolSuccessAlert message={shared.saved.replace("{name}", saved.name)} />
              {saved.wasSigned && <p className="text-xs text-amber-800 dark:text-amber-300">{shared.signedNote}</p>}
              {saved.fingerprint && (
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  {labels.fingerprint}
                  <code dir="ltr" className="mt-1 block font-mono text-[11px] break-all text-slate-900 select-all dark:text-white">{saved.fingerprint}</code>
                </p>
              )}
            </div>
          )}

          <div className="flex justify-end border-t border-slate-200 pt-4 dark:border-slate-800">
            <button
              type="button"
              onClick={sign}
              disabled={!ready || signing}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-6 text-sm font-semibold text-white shadow-md shadow-rose-600/20 transition-colors hover:bg-rose-500 disabled:opacity-40 sm:w-auto"
            >
              {signing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              {signing ? labels.signing : labels.signBtn}
            </button>
          </div>

          {creating && (
            <SignatureDialog
              onClose={() => setCreating(false)}
              onDone={(picture) => {
                setCreating(false);
                keep(picture);
                place(picture, 0.28, 0.12);
              }}
            />
          )}
        </div>
      )}
    </ToolLayout>
  );
}
