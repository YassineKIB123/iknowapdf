"use client";

import React, { useEffect, useRef, useState } from "react";
import { ArrowLeftRight, Crop, FileOutput, FlipHorizontal2, FlipVertical2, RotateCcw, RotateCw, Ruler } from "lucide-react";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { ToolLayout, type HowTo } from "@/components/tools/ToolLayout";
import { Check, Choice, ErrorNote, Field, FileHeader, fileSize, Finished, MainButton, messageOf, namedAfter, Note, NumberInput, Panel, QuietButton, Waiting, Workspace } from "@/components/tools/parts";
import { CropBox, Shade, type Box } from "@/components/tools/parts/CropBox";
import { ANY_PICTURE } from "@/components/tools/parts/Pictures";
import { cropPicture, mirrored, showView, sizeIn, turned, upended, type View } from "@/lib/image/crop-picture";
import { drawSmooth, newCanvas, openPicture, type OpenPicture, type PictureFormat } from "@/lib/image/picture";
import { closestFormat } from "@/lib/image/render-picture";
import { downloadBlob } from "@/lib/pdf/pdf-utils";

const SHAPES = [
  { value: 0, label: "Free" },
  { value: 1, label: "1:1" },
  { value: 4 / 5, label: "4:5" },
  { value: 3 / 4, label: "3:4" },
  { value: 2 / 3, label: "2:3" },
  { value: 9 / 16, label: "9:16" },
  { value: 35 / 45, label: "35 × 45 mm" },
];
const FIRST: Box = { x: 0.1, y: 0.1, width: 0.8, height: 0.8 };
const STRAIGHT: View = { turn: 0, mirrored: false };

const HOW_TO: HowTo = {
  heading: "How to crop a picture",
  steps: [
    { title: "Add the picture", text: "Drop it into the box above or paste it. Turn it first if it lies on its side." },
    { title: "Set the part to keep", text: "Drag the frame, choose a fixed shape such as 1:1 or 35 × 45 mm, or type the exact size in pixels. Tick the circle for a round picture." },
    { title: "Download", text: "Click 'Crop & download'. JPG, PNG and WebP pictures keep their format, others become JPG or PNG. You can also choose it yourself." },
  ],
};

const FAQS = [
  {
    question: "How do I crop a picture to an exact size?",
    answer:
      "Type the width and height in pixels next to the picture, then drag the box to the right place. If the part you cut out has to be made smaller or larger afterwards, use Resize image.",
  },
  {
    question: "How do I cut a picture into a circle?",
    answer: "Tick 'Cut out a circle' and move the box. You get a PNG with see-through corners, which works for profile pictures, logos and slides.",
  },
  {
    question: "Does cropping lower the quality?",
    answer: "The part you keep has every pixel of the original. PNG files are saved without loss. JPG files are saved once more in high quality, which you can't see.",
  },
  {
    question: "How do I crop a passport photo?",
    answer: "Choose the shape 35 × 45 mm, or 1:1 for the 2 × 2 inch photos of the US. Then use Resize image and pick the ID photo size there. Check the rules of your office for the size of the head.",
  },
  {
    question: "Can I crop an iPhone photo (HEIC)?",
    answer: "Yes. HEIC photos open in every browser and are saved as JPG, unless you choose another format.",
  },
  { question: "Is my picture uploaded?", answer: "No. It is cropped inside your browser and never sent to a server." },
];

interface Opened {
  file: File;
  picture: OpenPicture;
  /** A version that is small enough to show. */
  small: HTMLCanvasElement;
}

/** The largest box in the middle with this shape. `ratio` is in shares of the picture. */
function largest(ratio: number): Box {
  const width = Math.min(1, ratio);
  const height = width / ratio;
  return { x: (1 - width) / 2, y: (1 - height) / 2, width, height };
}

function Preview({ small, view }: { small: HTMLCanvasElement; view: View }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (canvas.current) showView(canvas.current, small, view);
  }, [small, view]);
  return <canvas ref={canvas} data-testid="crop-preview" className="h-full w-full" />;
}

export default function CropImagePage() {
  const [open, setOpen] = useState<Opened | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>(STRAIGHT);
  const [box, setBox] = useState<Box>(FIRST);
  const [shape, setShape] = useState(0);
  const [lying, setLying] = useState(false);
  const [round, setRound] = useState(false);
  const [format, setFormat] = useState<"same" | PictureFormat>("same");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ blob: Blob; name: string; message: string; reduced: boolean } | null>(null);

  useEffect(() => () => open?.picture.release(), [open]);

  const load = async ([file]: File[]) => {
    if (!file) return;
    setOpening(true);
    setError(null);
    try {
      const picture = await openPicture(file);
      const scale = Math.min(1, 1600 / Math.max(picture.width, picture.height));
      const [small, context] = newCanvas(picture.width * scale, picture.height * scale);
      drawSmooth(context, picture.source, { x: 0, y: 0, width: picture.width, height: picture.height }, { x: 0, y: 0, width: small.width, height: small.height });
      setOpen({ file, picture, small });
    } catch (reason) {
      setError(messageOf(reason, "This picture couldn't be opened."));
    } finally {
      setOpening(false);
    }
  };

  const reset = () => {
    setOpen(null);
    setError(null);
    setView(STRAIGHT);
    setBox(FIRST);
    setShape(0);
    setLying(false);
    setRound(false);
    setResult(null);
  };

  const seen = open ? sizeIn(view, open.picture.width, open.picture.height) : { width: 1, height: 1 };
  /** Width divided by height in pixels, or 0 when the shape is free. */
  const wanted = round ? 1 : shape && lying ? 1 / shape : shape;
  const inShares = (ratio: number, size = seen) => (ratio * size.height) / size.width;

  const change = (next: Box) => {
    setBox(next);
    setResult(null);
    setError(null);
  };
  const reshape = (ratio: number, size = seen) => {
    if (ratio) change(largest(inShares(ratio, size)));
  };
  const turn = (by: 1 | -1) => {
    if (!open) return;
    const next = turned(view, by);
    setView(next);
    if (wanted) reshape(wanted, sizeIn(next, open.picture.width, open.picture.height));
    else change(by === 1 ? { x: 1 - box.y - box.height, y: box.x, width: box.height, height: box.width } : { x: box.y, y: 1 - box.x - box.width, width: box.height, height: box.width });
  };
  const flip = (upright: boolean) => {
    setView(upright ? upended(view) : mirrored(view));
    change(upright ? { ...box, y: 1 - box.y - box.height } : { ...box, x: 1 - box.x - box.width });
  };

  // Whole pixels. A fixed shape keeps it to the pixel.
  const width = Math.max(1, Math.round(box.width * seen.width));
  const height = Math.max(1, Math.min(seen.height, wanted ? Math.round(width / wanted) : Math.round(box.height * seen.height)));
  const part = { x: Math.min(seen.width - width, Math.round(box.x * seen.width)), y: Math.min(seen.height - height, Math.round(box.y * seen.height)), width, height };

  const setPart = (next: Partial<typeof part>) => {
    let { x, y, width: w, height: h } = { ...part, ...next };
    if (wanted && next.width) h = w / wanted;
    if (wanted && next.height) w = h * wanted;
    if (w > seen.width) [w, h] = [seen.width, wanted ? seen.width / wanted : h];
    if (h > seen.height) [w, h] = [wanted ? seen.height * wanted : w, seen.height];
    [x, y] = [Math.max(0, Math.min(x, seen.width - w)), Math.max(0, Math.min(y, seen.height - h))];
    change({ x: x / seen.width, y: y / seen.height, width: w / seen.width, height: h / seen.height });
  };

  const untouched = part.width === seen.width && part.height === seen.height && !view.turn && !view.mirrored && !round;
  const save = async () => {
    if (!open) return;
    if (untouched) return setError("The box still holds the whole picture. Drag its corners first.");
    setBusy(true);
    setError(null);
    try {
      const { picture, file } = open;
      const kept = format !== "same" ? format : round ? "png" : await closestFormat(picture.kind, picture.kind !== "heic");
      const made = await cropPicture(picture, view, part, { round, format: kept, quality: 0.95 });
      const name = namedAfter(file.name, "_cropped", kept);
      downloadBlob(made.blob, name, made.blob.type);
      setResult({ blob: made.blob, name, reduced: made.reduced, message: `"${name}" has been downloaded (${made.width} × ${made.height}, ${fileSize(made.blob.size)}).` });
    } catch (reason) {
      setError(messageOf(reason, "This picture couldn't be cropped."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ToolLayout
      toolId="cropImage"
      title="Crop Image"
      description="Cut a photo to the part you need: free, in a fixed shape, to exact pixels or as a circle. Rotate and flip it too."
      howTo={HOW_TO}
      faqs={FAQS}
    >
      <div className="space-y-5">
        {!open && (
          <>
            <FileDropzone accept={ANY_PICTURE} onFilesSelected={(files) => void load(files)} title="Drop a picture here to crop it" description="JPG, PNG, WebP, HEIC, AVIF, GIF, BMP or SVG" />
            {opening && <Waiting text="Opening the picture…" />}
            {error && <ErrorNote>{error}</ErrorNote>}
          </>
        )}
        {open && (
          <Workspace>
            <FileHeader name={open.file.name} detail={`${fileSize(open.file.size)} • ${open.picture.width} × ${open.picture.height}`} onClose={reset} disabled={busy} />
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_19rem]">
              <div className="space-y-3">
                <div className="flex justify-center rounded-xl border border-slate-200 bg-slate-200/60 p-4 sm:p-6 dark:border-slate-800 dark:bg-slate-950">
                  <div
                    dir="ltr"
                    className="relative bg-[repeating-conic-gradient(#e2e8f0_0_25%,#fff_0_50%)] bg-[length:16px_16px] shadow"
                    style={{ aspectRatio: `${seen.width} / ${seen.height}`, width: `min(100%, ${((68 * seen.width) / seen.height).toFixed(2)}vh, ${Math.max(seen.width, 240)}px)` }}
                  >
                    <Preview small={open.small} view={view} />
                    <Shade box={box} round={round} />
                    <CropBox
                      box={box}
                      onChange={change}
                      smallest={Math.min(0.05, 40 / Math.min(seen.width, seen.height))}
                      ratio={wanted ? inShares(wanted) : undefined}
                      label="Part of the picture to keep"
                      className={`border-2 border-rose-600 ${busy ? "pointer-events-none" : ""}`}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  <QuietButton icon={RotateCcw} label="Turn left" onClick={() => turn(-1)} disabled={busy} />
                  <QuietButton icon={RotateCw} label="Turn right" onClick={() => turn(1)} disabled={busy} />
                  <QuietButton icon={FlipHorizontal2} label="Mirror" onClick={() => flip(false)} disabled={busy} />
                  <QuietButton icon={FlipVertical2} label="Upside down" onClick={() => flip(true)} disabled={busy} />
                </div>
              </div>
              <div className="space-y-4">
                <Panel title="Shape" icon={Crop}>
                  <Choice
                    label="Shape"
                    quiet
                    value={round ? 1 : shape}
                    disabled={busy || round}
                    options={SHAPES.map(({ value, label }) => ({ value, label: lying && label.includes(":") ? label.split(":").reverse().join(":") : label }))}
                    onChange={(next) => {
                      setShape(next);
                      reshape(next && lying ? 1 / next : next);
                    }}
                  />
                  {shape !== 0 && shape !== 1 && !round && (
                    <QuietButton
                      icon={ArrowLeftRight}
                      label={lying ? "Make it upright" : "Make it wide"}
                      disabled={busy}
                      onClick={() => {
                        setLying(!lying);
                        reshape(lying ? shape : 1 / shape);
                      }}
                    />
                  )}
                  <Check
                    checked={round}
                    disabled={busy}
                    label="Cut out a circle"
                    hint="The corners become see-through."
                    onChange={(on) => {
                      setRound(on);
                      if (on) reshape(1);
                      else reshape(shape && lying ? 1 / shape : shape);
                      setResult(null);
                    }}
                  />
                </Panel>
                <Panel title="Exact pixels" icon={Ruler}>
                  <div dir="ltr" className="grid grid-cols-2 gap-3">
                    <Field label="Width">
                      <NumberInput value={part.width} min={1} max={seen.width} disabled={busy} onChange={(value) => setPart({ width: value })} />
                    </Field>
                    <Field label="Height">
                      <NumberInput value={part.height} min={1} max={seen.height} disabled={busy} onChange={(value) => setPart({ height: value })} />
                    </Field>
                    <Field label="From the left">
                      <NumberInput value={part.x} min={0} max={seen.width - 1} disabled={busy} onChange={(value) => setPart({ x: value })} />
                    </Field>
                    <Field label="From the top">
                      <NumberInput value={part.y} min={0} max={seen.height - 1} disabled={busy} onChange={(value) => setPart({ y: value })} />
                    </Field>
                  </div>
                </Panel>
                <Panel title="File" icon={FileOutput}>
                  <Choice<"same" | PictureFormat>
                    label="Format"
                    quiet
                    value={format}
                    disabled={busy}
                    onChange={(next) => {
                      setFormat(next);
                      setResult(null);
                    }}
                    options={[
                      { value: "same", label: "Keep" },
                      { value: "jpg", label: "JPG" },
                      { value: "png", label: "PNG" },
                      { value: "webp", label: "WebP" },
                    ]}
                  />
                  {round && format === "jpg" && <p className="text-[11px] text-slate-500 dark:text-slate-400">JPG has no see-through parts, so the corners become white.</p>}
                </Panel>
              </div>
            </div>
            {error && <ErrorNote>{error}</ErrorNote>}
            {!result && <MainButton label="Crop & download" busy={busy} busyLabel="Cropping…" onClick={() => void save()} />}
            {result && (
              <Finished message={result.message} onDownload={() => downloadBlob(result.blob, result.name, result.blob.type)} onReset={reset} resetLabel="Crop another picture">
                {result.reduced && <Note tone="warning">The picture is too large for this browser, so it was saved at the largest size it can handle.</Note>}
              </Finished>
            )}
          </Workspace>
        )}
      </div>
    </ToolLayout>
  );
}
