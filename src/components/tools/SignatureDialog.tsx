"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { PenTool, Undo2, Upload, X } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import {
  cutOutInk,
  drawStrokes,
  loadScriptFonts,
  openPicture,
  SCRIPT_FONTS,
  scriptStack,
  strokesToPicture,
  textToPicture,
  type PlacedPicture,
  type ScriptFont,
  type Stroke,
} from "@/lib/image/signature";

const INKS = ["#0f172a", "#1d4ed8", "#dc2626"] as const;
const PAPER = "repeating-conic-gradient(#e2e8f0 0% 25%, #ffffff 0% 50%) 50% / 16px 16px";

interface SignatureDialogProps {
  /** Shown instead of "New signature". */
  title?: string;
  onClose: () => void;
  onDone: (picture: PlacedPicture) => void;
}

/** Makes a signature: drawn, typed or from a picture. The result is cut to its ink. */
export function SignatureDialog({ title, onClose, onDone }: SignatureDialogProps) {
  const { t } = useLanguage();
  const s = t.toolUi.sign;
  const [mode, setMode] = useState<"draw" | "type" | "upload">("draw");
  const [ink, setInk] = useState<string>(INKS[0]);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [name, setName] = useState("");
  const [font, setFont] = useState<ScriptFont>(SCRIPT_FONTS[0]);
  const [fontsReady, setFontsReady] = useState(false);
  const [photo, setPhoto] = useState<HTMLCanvasElement | null>(null);
  const [clearPaper, setClearPaper] = useState(true);
  const [cutOut, setCutOut] = useState<PlacedPicture | null>(null);
  const [error, setError] = useState<string | null>(null);

  const padRef = useRef<HTMLCanvasElement>(null);
  const strokeRef = useRef<Stroke | null>(null);

  useEffect(() => {
    let live = true;
    void loadScriptFonts().then(() => live && setFontsReady(true));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const paint = useCallback(() => {
    const pad = padRef.current;
    if (!pad) return;
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    const width = Math.round(pad.clientWidth * ratio);
    const height = Math.round(pad.clientHeight * ratio);
    if (pad.width !== width || pad.height !== height) {
      pad.width = width;
      pad.height = height;
    }
    const context = pad.getContext("2d");
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, pad.clientWidth, pad.clientHeight);
    drawStrokes(context, strokeRef.current ? [...strokes, strokeRef.current] : strokes, ink);
  }, [strokes, ink]);

  useEffect(() => {
    paint();
    const pad = padRef.current;
    if (!pad) return;
    const observer = new ResizeObserver(paint);
    observer.observe(pad);
    return () => observer.disconnect();
  }, [paint, mode]);

  const addPoints = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const { clientX, clientY } of events.length ? events : [e.nativeEvent]) {
      const point: [number, number] = [clientX - box.left, clientY - box.top];
      const last = strokeRef.current?.[strokeRef.current.length - 1];
      if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) > 0.7) strokeRef.current?.push(point);
    }
  };

  const endStroke = () => {
    const stroke = strokeRef.current;
    strokeRef.current = null;
    if (stroke?.length) setStrokes((all) => [...all, stroke]);
  };

  const pickPhoto = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      const { canvas, clear } = await openPicture(file, 1600);
      setPhoto(canvas);
      setClearPaper(!clear);
      setCutOut(cutOutInk(canvas, !clear));
    } catch {
      setPhoto(null);
      setCutOut(null);
      setError(s.badPicture);
    }
  };

  const make = (): PlacedPicture | null => {
    if (mode === "draw") return strokesToPicture(strokes, ink);
    if (mode === "type") return textToPicture(name, ink, `SIZE ${scriptStack(font)}`);
    return cutOut;
  };
  const empty = mode === "draw" ? !strokes.length : mode === "type" ? !name.trim() || !fontsReady : !cutOut;

  const done = () => {
    const picture = make();
    if (picture) onDone(picture);
    else setError(s.emptySignature);
  };

  const tab = (id: typeof mode, label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={mode === id}
      onClick={() => {
        setMode(id);
        setError(null);
      }}
      className={`flex-1 rounded-lg px-2 py-2 font-semibold transition-colors ${
        mode === id ? "bg-sky-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200"
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-3" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title ?? s.newSignature} className="max-h-full w-full max-w-lg space-y-4 overflow-auto rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl sm:p-5 dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <PenTool className="h-4 w-4 text-sky-600" />
            {title ?? s.newSignature}
          </h3>
          <button type="button" onClick={onClose} aria-label={t.common.close} className="rounded p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex gap-2 text-xs" role="tablist">
          {tab("draw", s.drawTab)}
          {tab("type", s.typeTab)}
          {tab("upload", s.uploadTab)}
        </div>

        {mode === "draw" && (
          <div className="space-y-2">
            <div className="relative overflow-hidden rounded-xl border border-slate-300 bg-white">
              <div className="pointer-events-none absolute inset-x-6 bottom-9 border-b border-dashed border-slate-300" />
              <canvas
                ref={padRef}
                onPointerDown={(e) => {
                  if (e.button !== 0 || strokeRef.current) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  strokeRef.current = [];
                  addPoints(e);
                  paint();
                  setError(null);
                }}
                onPointerMove={(e) => {
                  if (!strokeRef.current) return;
                  addPoints(e);
                  paint();
                }}
                onPointerUp={endStroke}
                onPointerCancel={endStroke}
                className="relative block h-44 w-full cursor-crosshair touch-none select-none"
              />
            </div>
            <div className="flex gap-4 text-xs text-slate-600 dark:text-slate-300">
              <button type="button" disabled={!strokes.length} onClick={() => setStrokes((all) => all.slice(0, -1))} className="inline-flex items-center gap-1 underline disabled:opacity-40">
                <Undo2 className="h-3 w-3" />
                {s.undoStroke}
              </button>
              <button type="button" disabled={!strokes.length} onClick={() => setStrokes([])} className="underline disabled:opacity-40">
                {s.clearBtn}
              </button>
            </div>
          </div>
        )}

        {mode === "type" && (
          <div className="space-y-3">
            <input
              type="text"
              value={name}
              autoFocus
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
              placeholder={s.namePlaceholder}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-base text-slate-900 outline-none focus:border-sky-500"
            />
            <div className="space-y-2">
              {SCRIPT_FONTS.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={font === id}
                  onClick={() => setFont(id)}
                  style={{ fontFamily: fontsReady ? scriptStack(id) : undefined, color: ink }}
                  className={`block h-14 w-full overflow-hidden rounded-xl border bg-white px-4 text-start text-3xl leading-[3.25rem] whitespace-nowrap ${font === id ? "border-sky-500 ring-2 ring-sky-200" : "border-slate-200 hover:border-slate-400"}`}
                >
                  {name.trim() || s.namePlaceholder}
                </button>
              ))}
            </div>
          </div>
        )}

        {mode === "upload" && (
          <div className="space-y-3">
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 px-3 py-4 text-xs font-semibold text-slate-700 hover:border-sky-500 dark:text-slate-200">
              <Upload className="h-4 w-4 text-sky-600" />
              {s.choosePicture}
              <input
                type="file"
                accept="image/*,.heic,.heif"
                className="sr-only"
                onChange={(e) => {
                  void pickPhoto(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </label>
            {cutOut && (
              <div className="flex h-36 items-center justify-center overflow-hidden rounded-xl border border-slate-200 p-3" style={{ background: PAPER }}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a data URL made in the browser */}
                <img src={cutOut.src} alt="" className="max-h-full max-w-full object-contain" />
              </div>
            )}
            {photo && (
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={clearPaper}
                  onChange={(e) => {
                    setClearPaper(e.target.checked);
                    setCutOut(cutOutInk(photo, e.target.checked));
                  }}
                />
                {s.removePaper}
              </label>
            )}
          </div>
        )}

        {error && <p className="text-xs text-red-600">{error}</p>}

        <div className="flex items-center justify-between gap-3">
          <div className={`flex items-center gap-1 ${mode === "upload" ? "invisible" : ""}`}>
            {INKS.map((color) => (
              <button key={color} type="button" aria-label={color} aria-pressed={ink === color} onClick={() => setInk(color)} className="p-1.5">
                <span style={{ backgroundColor: color }} className={`block h-6 w-6 rounded-full ${ink === color ? "ring-2 ring-sky-500 ring-offset-2" : ""}`} />
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 text-xs">
            <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-3 py-2 font-semibold text-slate-600 dark:border-slate-700 dark:text-slate-300">
              {s.cancel}
            </button>
            <button type="button" onClick={done} disabled={empty} className="rounded-lg bg-sky-600 px-4 py-2 font-bold text-white hover:bg-sky-500 disabled:opacity-40">
              {s.useSignature}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
