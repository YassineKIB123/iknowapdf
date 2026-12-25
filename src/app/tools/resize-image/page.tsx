"use client";

import React, { useState } from "react";
import { FileOutput, Scaling } from "lucide-react";
import Link from "next/link";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { ToolLayout, type HowTo } from "@/components/tools/ToolLayout";
import { Check, Choice, Field, fileSize, Finished, inputClass, MainButton, messageOf, namedAfter, Note, NumberInput, Panel, QuietButton, Waiting, Workspace } from "@/components/tools/parts";
import { ANY_PICTURE, PictureGrid, Problems, usePictures, type Picture } from "@/components/tools/parts/Pictures";
import { packFiles, type PictureFormat } from "@/lib/image/picture";
import type { Fit } from "@/lib/image/render-picture";
import { downloadBlob } from "@/lib/pdf/pdf-utils";

type Way = "pixels" | "percent" | "print" | "ready";
const LONGEST = 12_000;

/** Sizes that people look up all the time. */
const READY: { group: string; sizes: { label: string; width: number; height: number; dpi?: number }[] }[] = [
  {
    group: "Social media",
    sizes: [
      { label: "Instagram post, portrait", width: 1080, height: 1350 },
      { label: "Square post", width: 1080, height: 1080 },
      { label: "Story, Reel, TikTok", width: 1080, height: 1920 },
      { label: "Link preview (Facebook, LinkedIn)", width: 1200, height: 630 },
      { label: "Facebook cover", width: 851, height: 315 },
      { label: "X header", width: 1500, height: 500 },
      { label: "LinkedIn cover", width: 1584, height: 396 },
      { label: "YouTube thumbnail", width: 1280, height: 720 },
      { label: "Pinterest pin", width: 1000, height: 1500 },
    ],
  },
  {
    group: "ID photos",
    sizes: [
      { label: "35 × 45 mm (Europe and many others)", width: 413, height: 531, dpi: 300 },
      { label: "2 × 2 in (US)", width: 600, height: 600, dpi: 300 },
      { label: "50 × 70 mm (Canada)", width: 591, height: 827, dpi: 300 },
    ],
  },
  {
    group: "Print, 300 dpi",
    sizes: [
      { label: "10 × 15 cm photo", width: 1181, height: 1772, dpi: 300 },
      { label: "A4 page", width: 2480, height: 3508, dpi: 300 },
      { label: "US Letter page", width: 2550, height: 3300, dpi: 300 },
    ],
  },
  {
    group: "Screens",
    sizes: [
      { label: "Full HD", width: 1920, height: 1080 },
      { label: "4K", width: 3840, height: 2160 },
    ],
  },
];
const ALL_READY = READY.flatMap(({ sizes }) => sizes);

const HOW_TO: HowTo = {
  heading: "How to resize a picture",
  steps: [
    { title: "Add your pictures", text: "Drop one or many into the box above. JPG, PNG, WebP, HEIC, AVIF, GIF, BMP and SVG work." },
    { title: "Choose the new size", text: "Type pixels or percent, a print size in centimeters or inches, or pick a ready size for social media and ID photos. The new size is shown below each picture." },
    { title: "Download", text: "One picture is saved directly, several come as one ZIP file. The originals stay as they are." },
  ],
};

const FAQS = [
  {
    question: "How do I resize a picture without stretching it?",
    answer:
      "Leave 'Keep the proportions' on. When you change the width, the height follows. If you need an exact width and height in another shape, turn it off and choose what happens with the edges: cut them off, add a border, or stretch the picture.",
  },
  {
    question: "Can I make a picture bigger?",
    answer:
      "Yes, but it won't get sharper. The missing pixels are calculated from the ones around them, so large steps look soft. Up to about 150% it is hardly visible.",
  },
  {
    question: "How many pixels do I need for printing?",
    answer: "Choose 'Print size', type the size in centimeters or inches and keep 300 dpi. For posters that people see from further away, 150 dpi is enough.",
  },
  {
    question: "Which size do I need for a passport photo?",
    answer:
      "Many countries use 35 × 45 mm, the US uses 2 × 2 inches. Both are in the list under 'Ready sizes'. The size of the head in the photo matters too, so check the rules of the office and cut the photo with Crop image first if needed.",
  },
  {
    question: "Which file format do I get?",
    answer: "The same as before for JPG, PNG and WebP. HEIC and AVIF photos become JPG, other formats become PNG. You can also choose the format yourself.",
  },
  {
    question: "What happens to the photo's location data?",
    answer: "The new file has no camera data and no location. Colors and the right way up are kept.",
  },
  { question: "Are my pictures uploaded?", answer: "No. They are resized inside your browser and never sent to a server." },
];

export default function ResizeImagePage() {
  const { pictures, problems, adding, add, remove, clear } = usePictures();
  const [way, setWay] = useState<Way>("pixels");
  const [size, setSize] = useState({ width: 1200, height: 900 });
  const [percent, setPercent] = useState(50);
  const [unit, setUnit] = useState<"cm" | "in">("cm");
  const [print, setPrint] = useState({ width: 15, height: 10 });
  const [dpi, setDpi] = useState(300);
  const [ready, setReady] = useState(0);
  const [keep, setKeep] = useState(true);
  const [fit, setFit] = useState<Fit>("cover");
  const [border, setBorder] = useState("#ffffff");
  const [format, setFormat] = useState<"same" | PictureFormat>("same");
  const [quality, setQuality] = useState(0.92);
  const [work, setWork] = useState<{ done: number; total: number } | null>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const [result, setResult] = useState<{ name: string; blob: Blob; message: string; reduced: number } | null>(null);
  const busy = work !== null;
  const first = pictures[0];
  const shape = first ? first.width / first.height : 4 / 3;

  const touch = () => {
    setResult(null);
    setFailed([]);
  };
  const start = async (files: File[]) => {
    touch();
    const none = !pictures.length;
    const [opened] = await add(files);
    if (!none || !opened) return;
    setSize({ width: opened.width, height: opened.height });
    const long = opened.width >= opened.height ? 15 : (15 * opened.width) / opened.height;
    setUnit("cm");
    setPrint({ width: long, height: (long * opened.height) / opened.width });
  };
  const reset = () => {
    clear();
    touch();
    setWay("pixels");
    setKeep(true);
  };

  const inch = unit === "in" ? 1 : 2.54;
  const exact = way === "ready" || (way !== "percent" && !keep);
  const box = way === "ready" ? ALL_READY[ready] : way === "print" ? { width: Math.max(1, Math.round((print.width / inch) * dpi)), height: Math.max(1, Math.round((print.height / inch) * dpi)) } : size;

  const targetOf = (picture: Picture): { width: number; height: number } => {
    if (way === "percent") return { width: Math.max(1, Math.round((picture.width * percent) / 100)), height: Math.max(1, Math.round((picture.height * percent) / 100)) };
    if (exact) return { width: box.width, height: box.height };
    // Fits inside the box, and touches it on at least one side.
    const height = Math.round((box.width * picture.height) / picture.width);
    if (height <= box.height + 1) return { width: box.width, height: Math.max(1, height) };
    return { width: Math.max(1, Math.round((box.height * picture.width) / picture.height)), height: box.height };
  };
  const tooLarge = pictures.some((picture) => Math.max(targetOf(picture).width, targetOf(picture).height) > LONGEST);
  const enlarged = pictures.filter((picture) => !picture.vector && (targetOf(picture).width > picture.width * 1.5 || targetOf(picture).height > picture.height * 1.5)).length;
  const lossy = format === "jpg" || format === "webp" || (format === "same" && pictures.some((picture) => ["jpg", "webp", "heic", "avif"].includes(picture.kind)));

  const save = async () => {
    touch();
    const files: { name: string; blob: Blob }[] = [];
    const errors: string[] = [];
    let reduced = 0;
    let bytes = 0;
    const { closestFormat, renderPicture } = await import("@/lib/image/render-picture");
    for (const [i, picture] of pictures.entries()) {
      setWork({ done: i, total: pictures.length });
      try {
        const target = targetOf(picture);
        const made = await renderPicture(picture.file, {
          ...target,
          fit: exact ? fit : "stretch",
          background: exact && fit === "contain" ? border : null,
          format: format === "same" ? await closestFormat(picture.kind, picture.clear) : format,
          quality,
          dpi: way === "print" ? dpi : way === "ready" ? ALL_READY[ready].dpi : undefined,
        });
        files.push({ name: namedAfter(picture.file.name, `_${made.width}x${made.height}`, made.format), blob: made.blob });
        bytes += made.blob.size;
        if (made.reduced) reduced++;
      } catch (reason) {
        errors.push(`${picture.file.name}: ${messageOf(reason, "This picture couldn't be resized.")}`);
      }
    }
    setFailed(errors);
    try {
      if (!files.length) return;
      const packed = await packFiles(files, "resized-images.zip");
      downloadBlob(packed.blob, packed.name, packed.blob.type || "application/zip");
      setResult({ ...packed, reduced, message: `${files.length === 1 ? "1 picture" : `${files.length} pictures`} resized (${fileSize(bytes)}). "${packed.name}" has been downloaded.` });
    } catch (reason) {
      setFailed([...errors, messageOf(reason, "The pictures couldn't be saved.")]);
    } finally {
      setWork(null);
    }
  };

  const set = <T,>(change: (value: T) => void) => (value: T) => {
    change(value);
    touch();
  };

  return (
    <ToolLayout
      toolId="resizeImage"
      title="Resize Image"
      description="Change the size of photos in pixels, percent, centimeters or inches, one or many at a time. With ready sizes for social media, ID photos and print."
      howTo={HOW_TO}
      faqs={FAQS}
    >
      <div className="space-y-5">
        {!pictures.length && (
          <>
            <FileDropzone accept={ANY_PICTURE} multiple onFilesSelected={(files) => void start(files)} title="Drop your pictures here" description="JPG, PNG, WebP, HEIC, AVIF, GIF, BMP or SVG" />
            {adding && <Waiting text="Opening the pictures…" share={adding.total > 1 ? adding.done / adding.total : undefined} />}
            <Problems list={problems} />
          </>
        )}
        {pictures.length > 0 && (
          <Workspace>
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
              <div className="space-y-3">
                <PictureGrid
                  pictures={pictures}
                  disabled={busy || Boolean(adding)}
                  onAdd={(files) => void start(files)}
                  onRemove={(id) => {
                    remove(id);
                    touch();
                  }}
                  frame={(picture) => ({ ...targetOf(picture), fit: !exact || fit === "stretch" ? "fill" : fit, background: exact && fit === "contain" ? border : undefined })}
                  detail={(picture) => {
                    const { width, height } = targetOf(picture);
                    return (
                      <>
                        <span className="block">
                          {picture.width} × {picture.height}
                        </span>
                        <span className="block font-semibold text-rose-600 dark:text-rose-400" data-testid="target">
                          → {width} × {height}
                        </span>
                      </>
                    );
                  }}
                />
                {adding && <Waiting text="Opening the pictures…" share={adding.done / adding.total} />}
                <Problems list={problems} />
              </div>
              <div className="space-y-4">
                <Panel title="New size" icon={Scaling}>
                  <Choice<Way>
                    label="How to choose the size"
                    quiet
                    value={way}
                    disabled={busy}
                    onChange={set(setWay)}
                    options={[
                      { value: "pixels", label: "Pixels" },
                      { value: "percent", label: "Percent" },
                      { value: "print", label: "Print size" },
                      { value: "ready", label: "Ready sizes" },
                    ]}
                  />
                  {way === "pixels" && (
                    <div dir="ltr" className="grid grid-cols-2 gap-3">
                      <Field label="Width (px)">
                        <NumberInput value={size.width} min={1} max={LONGEST} disabled={busy} onChange={set((width: number) => setSize({ width, height: keep ? Math.max(1, Math.min(LONGEST, Math.round(width / shape))) : size.height }))} />
                      </Field>
                      <Field label="Height (px)">
                        <NumberInput value={size.height} min={1} max={LONGEST} disabled={busy} onChange={set((height: number) => setSize({ height, width: keep ? Math.max(1, Math.min(LONGEST, Math.round(height * shape))) : size.width }))} />
                      </Field>
                    </div>
                  )}
                  {way === "percent" && (
                    <>
                      <Field label="Percent of the original size">
                        <NumberInput value={percent} min={1} max={400} disabled={busy} onChange={set(setPercent)} />
                      </Field>
                      <Choice label="Common sizes" quiet value={percent} disabled={busy} onChange={set(setPercent)} options={[25, 50, 75, 150, 200].map((value) => ({ value, label: `${value}%` }))} />
                    </>
                  )}
                  {way === "print" && (
                    <>
                      <Choice
                        label="Unit"
                        quiet
                        value={unit}
                        disabled={busy}
                        onChange={set((next: "cm" | "in") => {
                          if (next === unit) return;
                          const factor = next === "in" ? 1 / 2.54 : 2.54;
                          setUnit(next);
                          setPrint({ width: print.width * factor, height: print.height * factor });
                        })}
                        options={[
                          { value: "cm", label: "cm" },
                          { value: "in", label: "Inches" },
                        ]}
                      />
                      <div dir="ltr" className="grid grid-cols-3 gap-3">
                        <Field label={`Width (${unit})`}>
                          <NumberInput value={print.width} min={0.5} max={200} decimals={2} disabled={busy} onChange={set((width: number) => setPrint({ width, height: keep ? width / shape : print.height }))} />
                        </Field>
                        <Field label={`Height (${unit})`}>
                          <NumberInput value={print.height} min={0.5} max={200} decimals={2} disabled={busy} onChange={set((height: number) => setPrint({ height, width: keep ? height * shape : print.width }))} />
                        </Field>
                        <Field label="Dpi">
                          <NumberInput value={dpi} min={30} max={1200} disabled={busy} onChange={set(setDpi)} />
                        </Field>
                      </div>
                    </>
                  )}
                  {way === "ready" && (
                    <Field label="Size">
                      <select value={ready} disabled={busy} onChange={(e) => set(setReady)(Number(e.target.value))} className={inputClass}>
                        {READY.map(({ group, sizes }) => (
                          <optgroup key={group} label={group}>
                            {sizes.map((entry) => (
                              <option key={entry.label} value={ALL_READY.indexOf(entry)}>
                                {entry.label}, {entry.width} × {entry.height}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    </Field>
                  )}
                  {(way === "pixels" || way === "print") && (
                    <Check
                      checked={keep}
                      disabled={busy}
                      onChange={set((on: boolean) => {
                        setKeep(on);
                        if (!on) return;
                        setSize({ ...size, height: Math.max(1, Math.round(size.width / shape)) });
                        setPrint({ ...print, height: print.width / shape });
                      })}
                      label="Keep the proportions"
                      hint={pictures.length > 1 ? "Every picture is made to fit inside this size." : undefined}
                    />
                  )}
                  {exact && (
                    <>
                      <Choice<Fit>
                        label="If the shape is different"
                        value={fit}
                        disabled={busy}
                        onChange={set(setFit)}
                        options={[
                          { value: "cover", label: "Cut the edges" },
                          { value: "contain", label: "Add a border" },
                          { value: "stretch", label: "Stretch" },
                        ]}
                      />
                      {fit === "contain" && (
                        <label className="flex items-center gap-3 text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Border color
                          <input type="color" value={border} disabled={busy} onChange={(e) => set(setBorder)(e.target.value)} className="h-9 w-14 cursor-pointer rounded border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-950" />
                        </label>
                      )}
                      {fit === "cover" && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          The middle of the picture is kept. To choose the part yourself, use{" "}
                          <Link href="/tools/crop-image" className="font-semibold text-rose-600 underline dark:text-rose-400">
                            Crop image
                          </Link>{" "}
                          first.
                        </p>
                      )}
                    </>
                  )}
                </Panel>
                <Panel title="File" icon={FileOutput}>
                  <Choice<"same" | PictureFormat>
                    label="Format"
                    value={format}
                    disabled={busy}
                    onChange={set(setFormat)}
                    options={[
                      { value: "same", label: "Keep" },
                      { value: "jpg", label: "JPG" },
                      { value: "png", label: "PNG" },
                      { value: "webp", label: "WebP" },
                    ]}
                  />
                  {lossy && (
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
                </Panel>
              </div>
            </div>
            {tooLarge && <Note tone="warning">The longest side can have up to {LONGEST.toLocaleString("en-US")} pixels. Choose a smaller size.</Note>}
            {!tooLarge && enlarged > 0 && !result && <Note>{pictures.length === 1 ? "This is" : enlarged === 1 ? "For one picture this is" : `For ${enlarged} pictures this is`} much larger than the original, so the result will look soft.</Note>}
            {pictures.some((picture) => picture.animated) && <Note>Only the first frame of an animation is saved.</Note>}
            <Problems list={failed} />
            {work && <Waiting text={pictures.length > 1 ? `Resizing picture ${work.done + 1} of ${work.total}…` : "Resizing…"} share={work.total > 1 ? work.done / work.total : undefined} />}
            {!result && (
              <div className="flex flex-col gap-2 sm:flex-row">
                <MainButton label={pictures.length > 1 ? `Resize ${pictures.length} pictures` : "Resize & download"} busy={busy} busyLabel="Resizing…" disabled={tooLarge || Boolean(adding)} onClick={() => void save()} />
                <QuietButton label="Start over" onClick={reset} disabled={busy} />
              </div>
            )}
            {result && (
              <Finished message={result.message} onDownload={() => downloadBlob(result.blob, result.name, result.blob.type || "application/zip")} onReset={reset} resetLabel="Resize other pictures">
                {result.reduced > 0 && <Note tone="warning">{result.reduced === 1 ? "One picture was" : `${result.reduced} pictures were`} too large for this browser and saved at the largest size it can handle.</Note>}
              </Finished>
            )}
          </Workspace>
        )}
      </div>
    </ToolLayout>
  );
}
