"use client";

import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, Camera, X } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

/** Live camera view for computers. Phones use their own camera app, which takes much sharper photos. */
export function CameraDialog({ onPhoto, onClose }: { onPhoto: (canvas: HTMLCanvasElement) => void; onClose: () => void }) {
  const { t } = useLanguage();
  const labels = t.toolUi.scan;
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<"starting" | "ready" | "failed">("starting");

  useEffect(() => {
    let live = true;
    let stream: MediaStream | null = null;
    const start = async () => {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 3840 }, height: { ideal: 2160 } }, audio: false });
      if (!live || !videoRef.current) return stream.getTracks().forEach((track) => track.stop());
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
    };
    start().catch(() => live && setState("failed"));
    return () => {
      live = false;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const take = () => {
    const video = videoRef.current;
    if (!video?.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")?.drawImage(video, 0, 0);
    onPhoto(canvas);
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4">
      <div role="dialog" aria-modal="true" aria-label={labels.camera} className="flex max-h-full w-full max-w-3xl flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <Camera className="h-4 w-4 text-rose-600" />
            {labels.camera}
          </h3>
          <button type="button" onClick={onClose} aria-label={t.common.close} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="h-5 w-5" />
          </button>
        </div>
        {state === "failed" ? (
          <p role="alert" className="flex items-center justify-center gap-2 rounded-xl bg-red-50 px-4 py-10 text-center text-sm text-red-700">
            <AlertCircle className="h-5 w-5 shrink-0" />
            {labels.cameraFailed}
          </p>
        ) : (
          <>
            <video ref={videoRef} playsInline muted onLoadedData={() => setState("ready")} className="aspect-video max-h-[65vh] w-full rounded-xl bg-black object-contain" />
            <button
              type="button"
              onClick={take}
              disabled={state !== "ready"}
              aria-label={labels.takePhoto}
              className="mx-auto flex h-16 w-16 shrink-0 items-center justify-center rounded-full border-4 border-slate-300 bg-slate-100 transition-transform hover:border-rose-600 active:scale-95 disabled:opacity-40"
            >
              <span className="h-12 w-12 rounded-full bg-rose-600" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
