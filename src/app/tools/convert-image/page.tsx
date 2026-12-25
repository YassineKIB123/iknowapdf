"use client";

import React, { useState } from "react";
import { RefreshCw } from "lucide-react";
import Link from "next/link";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { ToolLayout, type HowTo } from "@/components/tools/ToolLayout";
import { Choice, Field, fileSize, Finished, MainButton, messageOf, namedAfter, Note, NumberInput, Panel, QuietButton, Waiting, Workspace } from "@/components/tools/parts";
import { ANY_PICTURE, PictureGrid, Problems, usePictures } from "@/components/tools/parts/Pictures";
import { packFiles, type PictureFormat } from "@/lib/image/picture";
import { downloadBlob } from "@/lib/pdf/pdf-utils";

type Format = PictureFormat | "ico";
const ICON_SIZES = [16, 32, 48, 64, 128, 256];

const ABOUT: Record<Format, string> = {
  jpg: "Opens everywhere and keeps photos small. Best for photos, forms and e-mail.",
  png: "Keeps every pixel and see-through parts. Best for logos, screenshots and drawings.",
  webp: "About a quarter smaller than JPG at the same quality. Best for websites.",
  ico: "One file with six sizes from 16 to 256 pixels, for favicons and Windows icons.",
};

const HOW_TO: HowTo = {
  heading: "How to convert a picture",
  steps: [
    { title: "Add your pictures", text: "Drop one or many into the box above. Different formats can be mixed." },
    { title: "Choose the new format", text: "JPG for photos, PNG for logos and screenshots, WebP for websites, ICO for a favicon. For JPG and WebP you can also choose the quality." },
    { title: "Download", text: "One picture is saved directly, several come as one ZIP file with the old names and the new ending." },
  ],
};

const FAQS = [
  {
    question: "Which pictures can I convert?",
    answer:
      "JPG, PNG, WebP, HEIC and HEIF from iPhones, AVIF, GIF, BMP and SVG. You can mix them and add as many as you like. HEIC works in every browser. AVIF needs a current browser version.",
  },
  {
    question: "Should I choose JPG or PNG?",
    answer:
      "JPG for photos: the file is small and opens everywhere. PNG for logos, screenshots and anything with text or see-through parts: it stays sharp, but photos become large files.",
  },
  {
    question: "What happens to a transparent background?",
    answer: "PNG, WebP and ICO keep it. JPG can't, so the empty parts get a color. White is the default, and you can pick another one.",
  },
  {
    question: "Does converting to PNG make my photo sharper?",
    answer: "No. PNG keeps the picture as it is now, but what JPG or HEIC lost before doesn't come back. The file only gets larger.",
  },
  {
    question: "How do I make a favicon?",
    answer: "Add your logo, choose ICO and download. Rename the file to favicon.ico and put it in the main folder of your website. A square logo works best; others get empty space on two sides.",
  },
  {
    question: "Can I turn pictures into a PDF?",
    answer: "Yes, with Images to PDF. It puts all your pictures into one file and lets you choose the page size.",
  },
  { question: "Are my pictures uploaded?", answer: "No. They are converted inside your browser and never sent to a server." },
];

export default function ConvertImagePage() {
  const { pictures, problems, adding, add, remove, clear } = usePictures();
  const [format, setFormat] = useState<Format>("jpg");
  const [quality, setQuality] = useState(0.92);
  const [background, setBackground] = useState("#ffffff");
  const [side, setSide] = useState(1024);
  const [work, setWork] = useState<{ done: number; total: number } | null>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const [result, setResult] = useState<{ name: string; blob: Blob; message: string; reduced: number } | null>(null);
  const busy = work !== null;
  const drawn = pictures.some((picture) => picture.vector);
  const clearParts = pictures.some((picture) => picture.clear);

  const touch = () => {
    setResult(null);
    setFailed([]);
  };
  const set = <T,>(change: (value: T) => void) => (value: T) => {
    change(value);
    touch();
  };
  const start = (files: File[]) => {
    touch();
    void add(files);
  };
  const reset = () => {
    clear();
    touch();
  };

  const save = async () => {
    touch();
    const files: { name: string; blob: Blob }[] = [];
    const errors: string[] = [];
    let reduced = 0;
    let before = 0;
    const { renderIcon, renderPicture } = await import("@/lib/image/render-picture");
    for (const [i, picture] of pictures.entries()) {
      setWork({ done: i, total: pictures.length });
      try {
        let blob: Blob;
        if (format === "ico") blob = await renderIcon(picture.file, ICON_SIZES);
        else {
          const scale = picture.vector ? side / Math.max(picture.width, picture.height) : 1;
          const made = await renderPicture(picture.file, { width: Math.max(1, Math.round(picture.width * scale)), height: Math.max(1, Math.round(picture.height * scale)), fit: "stretch", format, quality, background: format === "jpg" ? background : null });
          blob = made.blob;
          if (made.reduced) reduced++;
        }
        files.push({ name: namedAfter(picture.file.name, "", format), blob });
        before += picture.file.size;
      } catch (reason) {
        errors.push(`${picture.file.name}: ${messageOf(reason, "This picture couldn't be converted.")}`);
      }
    }
    setFailed(errors);
    try {
      if (!files.length) return;
      const after = files.reduce((sum, { blob }) => sum + blob.size, 0);
      const packed = await packFiles(files, `${format}-images.zip`);
      downloadBlob(packed.blob, packed.name, packed.blob.type || "application/zip");
      setResult({ ...packed, reduced, message: `${files.length === 1 ? "1 picture" : `${files.length} pictures`} converted to ${format === "webp" ? "WebP" : format.toUpperCase()} (${fileSize(before)} → ${fileSize(after)}). "${packed.name}" has been downloaded.` });
    } catch (reason) {
      setFailed([...errors, messageOf(reason, "The pictures couldn't be saved.")]);
    } finally {
      setWork(null);
    }
  };

  return (
    <ToolLayout
      toolId="convertImage"
      title="Convert Image"
      description="Turn HEIC, WebP, AVIF, PNG, SVG and other pictures into JPG, PNG, WebP or an icon file. One or many at a time."
      howTo={HOW_TO}
      faqs={FAQS}
    >
      <div className="space-y-5">
        {!pictures.length && (
          <>
            <FileDropzone accept={ANY_PICTURE} multiple onFilesSelected={start} title="Drop your pictures here" description="JPG, PNG, WebP, HEIC, AVIF, GIF, BMP or SVG" />
            {adding && <Waiting text="Opening the pictures…" share={adding.total > 1 ? adding.done / adding.total : undefined} />}
            <Problems list={problems} />
          </>
        )}
        {pictures.length > 0 && (
          <Workspace>
            <Panel title="Convert to" icon={RefreshCw}>
              <Choice<Format>
                label="New format"
                quiet
                value={format}
                disabled={busy}
                onChange={set(setFormat)}
                options={[
                  { value: "jpg", label: "JPG" },
                  { value: "png", label: "PNG" },
                  { value: "webp", label: "WebP" },
                  { value: "ico", label: "ICO (favicon)" },
                ]}
              />
              <p className="text-xs text-slate-600 dark:text-slate-300">{ABOUT[format]}</p>
              {(format === "jpg" || format === "webp") && (
                <Choice
                  label="Quality"
                  value={quality}
                  disabled={busy}
                  onChange={set(setQuality)}
                  options={[
                    { value: 0.92, label: "High" },
                    { value: 0.8, label: "Medium" },
                    { value: 0.6, label: "Small file" },
                  ]}
                />
              )}
              {format === "jpg" && clearParts && (
                <label className="flex items-center gap-3 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Color for see-through parts
                  <input type="color" value={background} disabled={busy} onChange={(e) => set(setBackground)(e.target.value)} className="h-9 w-14 cursor-pointer rounded border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-950" />
                </label>
              )}
              {drawn && format !== "ico" && (
                <div className="max-w-xs">
                  <Field label="Longest side of SVG drawings (px)" hint="SVG has no fixed size. It is sharp at any number.">
                    <NumberInput value={side} min={16} max={8000} disabled={busy} onChange={set(setSide)} />
                  </Field>
                </div>
              )}
            </Panel>
            <PictureGrid
              pictures={pictures}
              disabled={busy || Boolean(adding)}
              onAdd={start}
              onRemove={(id) => {
                remove(id);
                touch();
              }}
              detail={(picture) => (
                <>
                  <span className="block">
                    {picture.width} × {picture.height}, {fileSize(picture.file.size)}
                  </span>
                  <span className="block font-semibold text-rose-600 dark:text-rose-400">
                    {picture.kind.toUpperCase()} → {format.toUpperCase()}
                  </span>
                </>
              )}
            />
            {adding && <Waiting text="Opening the pictures…" share={adding.done / adding.total} />}
            <Problems list={problems} />
            {pictures.some((picture) => picture.animated) && <Note>Only the first frame of an animation is saved.</Note>}
            <Problems list={failed} />
            {work && <Waiting text={pictures.length > 1 ? `Converting picture ${work.done + 1} of ${work.total}…` : "Converting…"} share={work.total > 1 ? work.done / work.total : undefined} />}
            {!result && (
              <div className="flex flex-col gap-2 sm:flex-row">
                <MainButton label={pictures.length > 1 ? `Convert ${pictures.length} pictures` : "Convert & download"} busy={busy} busyLabel="Converting…" disabled={Boolean(adding)} onClick={() => void save()} />
                <QuietButton label="Start over" onClick={reset} disabled={busy} />
              </div>
            )}
            {result && (
              <Finished message={result.message} onDownload={() => downloadBlob(result.blob, result.name, result.blob.type || "application/zip")} onReset={reset} resetLabel="Convert other pictures">
                {result.reduced > 0 && <Note tone="warning">{result.reduced === 1 ? "One picture was" : `${result.reduced} pictures were`} too large for this browser and saved at the largest size it can handle.</Note>}
              </Finished>
            )}
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Need one file with all pictures? Use{" "}
              <Link href="/tools/images-to-pdf" className="font-semibold text-rose-600 underline dark:text-rose-400">
                Images to PDF
              </Link>
              .
            </p>
          </Workspace>
        )}
      </div>
    </ToolLayout>
  );
}
