"use client";

import React, { useMemo, useState } from "react";
import { Crop, Maximize, Ruler, ScanSearch } from "lucide-react";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { ToolLayout, type HowTo } from "@/components/tools/ToolLayout";
import { Check, Choice, ErrorNote, Field, FileHeader, fileSize, Finished, inputClass, MainButton, messageOf, namedAfter, Note, NumberInput, pages, Panel, QuietButton, Waiting, Workspace } from "@/components/tools/parts";
import { CropBox, Shade } from "@/components/tools/parts/CropBox";
import { Pager, PageView, type PageSize } from "@/components/tools/parts/PageView";
import { usePdf } from "@/components/tools/parts/usePdf";
import { around, cropPages, cutStrips, findContent, type CropArea } from "@/lib/pdf/crop-pdf";
import { downloadBlob, openPdfForEditing, parsePageRangeString } from "@/lib/pdf/pdf-utils";

type Mode = "all" | "some" | "each";
const MM = 72 / 25.4;
const WHOLE: CropArea = { x: 0, y: 0, width: 1, height: 1 };
const FIRST: CropArea = { x: 0.08, y: 0.08, width: 0.84, height: 0.84 };
const isWhole = (a: CropArea) => a.x < 0.0005 && a.y < 0.0005 && a.width > 0.9995 && a.height > 0.9995;

const HOW_TO: HowTo = {
  heading: "How to crop a PDF",
  steps: [
    { title: "Add the PDF", text: "Drop it into the box above. The first page appears with a frame around it." },
    { title: "Set the frame", text: "Drag the corners, type the margins in millimeters, or click 'Trim the margins'. Use the same frame for all pages, or give each page its own." },
    { title: "Download the cropped PDF", text: "Click 'Crop & download'. Tick 'Also delete what is cut off' first if nobody should be able to bring the margins back." },
  ],
};

const FAQS = [
  {
    question: "How do I crop a PDF?",
    answer: "Add the PDF and drag the box so that it holds the part you want to keep. Click 'Crop & download' to get the new file. You can also type the margins in millimeters.",
  },
  {
    question: "Can I remove the white margins automatically?",
    answer: "Yes. 'Trim the margins' looks for the edge of the content and sets the box around it. With 'Each page on its own' every page gets its own box, which is useful for scans that are not lined up.",
  },
  {
    question: "Does cropping lower the quality?",
    answer: "No. The pages are not redrawn. Text stays text and pictures keep their resolution. Only the visible size of the page changes.",
  },
  {
    question: "Is the part I cut off really gone?",
    answer:
      "Normally cropping only hides it, in this tool and in most others: the content stays in the file and someone with a PDF editor can bring it back. Tick 'Also delete what is cut off' to take it out of the file. To hide something in the middle of a page, use the Redact PDF tool.",
  },
  {
    question: "Can I crop only some pages?",
    answer: "Yes. Choose 'Some pages' and type them, for example 1-3, 7. The other pages stay as they are.",
  },
  { question: "Is my PDF uploaded?", answer: "No. The file is cropped inside your browser and never leaves your device." },
];

export default function CropPdfPage() {
  const { open, opening, error, setError, openFile, close } = usePdf();
  const [mode, setMode] = useState<Mode>("all");
  const [range, setRange] = useState("");
  const [area, setArea] = useState<CropArea>(FIRST);
  const [own, setOwn] = useState<ReadonlyMap<number, CropArea>>(new Map());
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<PageSize | null>(null);
  const [remove, setRemove] = useState(false);
  const [work, setWork] = useState<{ text: string; share: number } | null>(null);
  const [result, setResult] = useState<{ data: Uint8Array; name: string; count: number; covered: number[]; removed: boolean } | null>(null);
  const count = open?.pdf.numPages ?? 0;

  const { chosen, rangeError } = useMemo((): { chosen: number[]; rangeError: string | null } => {
    if (mode !== "some") return { chosen: Array.from({ length: count }, (_, i) => i + 1), rangeError: null };
    try {
      return { chosen: parsePageRangeString(range, count).map((i) => i + 1), rangeError: null };
    } catch (reason) {
      return { chosen: [], rangeError: range.trim() ? messageOf(reason, "These pages don't exist.") : null };
    }
  }, [mode, range, count]);

  const inUse = chosen.includes(page);
  const now = mode === "each" ? (own.get(page) ?? WHOLE) : area;
  const touch = () => {
    setResult(null);
    setError(null);
  };
  const change = (next: CropArea) => {
    if (mode === "each") setOwn(new Map(own).set(page, next));
    else setArea(next);
    touch();
  };
  const reset = () => {
    close();
    setMode("all");
    setRange("");
    setArea(FIRST);
    setOwn(new Map());
    setPage(1);
    setSize(null);
    setRemove(false);
    setResult(null);
  };

  const trim = async () => {
    if (!open || !chosen.length) return;
    touch();
    const found = new Map<number, CropArea>();
    try {
      for (const [i, number] of chosen.entries()) {
        setWork({ text: "Looking for the edge of the content…", share: i / chosen.length });
        const content = await findContent(open.pdf, number);
        if (content) found.set(number, content);
      }
      const all = around([...found.values()]);
      if (!all) setError("These pages look empty, so there is nothing to trim.");
      else if (mode === "each") setOwn(found);
      else if (isWhole(all)) setError("The content reaches the edge of the page, so there are no margins to trim.");
      else setArea(all);
    } catch (reason) {
      setError(messageOf(reason, "The margins couldn't be found."));
    } finally {
      setWork(null);
    }
  };

  const save = async () => {
    if (!open) return;
    if (rangeError || !chosen.length) return setError(rangeError ?? "Type the pages to crop, for example 1-3.");
    const areas = new Map(chosen.flatMap((number): [number, CropArea][] => {
      const wanted = mode === "each" ? own.get(number) : area;
      return wanted && !isWhole(wanted) ? [[number, wanted]] : [];
    }));
    if (!areas.size) return setError("The box still holds the whole page. Drag its edges first.");
    setError(null);
    setWork({ text: "Cropping…", share: 0 });
    try {
      let bytes = open.bytes;
      let covered: number[] = [];
      if (remove) {
        const [{ EditorSession }, { takeOutUnder }] = await Promise.all([import("@/lib/pdf/editor/session"), import("@/lib/pdf/redact-pdf")]);
        const session = await EditorSession.open(new File([open.bytes as BlobPart], open.file.name, { type: "application/pdf" }));
        try {
          const strips = [];
          for (const [number, wanted] of areas) {
            const { width, height } = (await open.pdf.getPage(number)).getViewport({ scale: 1 });
            strips.push(...cutStrips(number, wanted, { width, height }));
          }
          ({ bytes, covered } = await takeOutUnder(session, strips, "#ffffff", (done, total) => setWork({ text: "Deleting what is cut off…", share: done / total })));
        } finally {
          session.close();
        }
      }
      const { doc } = await openPdfForEditing(bytes, open.file.name);
      cropPages(doc, new Map([...areas].map(([number, wanted]) => [number - 1, wanted])));
      const data = await doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false });
      const name = namedAfter(open.file.name, "_cropped");
      downloadBlob(data, name);
      setResult({ data, name, count: areas.size, covered, removed: remove });
    } catch (reason) {
      setError(messageOf(reason, "This PDF couldn't be cropped."));
    } finally {
      setWork(null);
    }
  };

  const busy = work !== null;
  const width = size ? size.width / MM : 0;
  const height = size ? size.height / MM : 0;
  const margins = [
    { label: "Left", value: now.x * width, max: width, set: (mm: number) => ({ ...now, x: mm / width, width: now.x + now.width - mm / width }) },
    { label: "Right", value: (1 - now.x - now.width) * width, max: width, set: (mm: number) => ({ ...now, width: 1 - mm / width - now.x }) },
    { label: "Top", value: now.y * height, max: height, set: (mm: number) => ({ ...now, y: mm / height, height: now.y + now.height - mm / height }) },
    { label: "Bottom", value: (1 - now.y - now.height) * height, max: height, set: (mm: number) => ({ ...now, height: 1 - mm / height - now.y }) },
  ];

  return (
    <ToolLayout
      toolId="cropPdf"
      title="Crop PDF Pages"
      description="Cut the margins of PDF pages by dragging a box, or let the tool find them. Text stays sharp and selectable, and the file never leaves your device."
      howTo={HOW_TO}
      faqs={FAQS}
    >
      <div className="space-y-5">
        {!open && (
          <>
            <FileDropzone accept="application/pdf,.pdf" onFilesSelected={openFile} />
            {opening && <Waiting text="Opening the PDF…" />}
            {error && <ErrorNote>{error}</ErrorNote>}
          </>
        )}
        {open && (
          <Workspace>
            <FileHeader name={open.file.name} detail={`${fileSize(open.file.size)} • ${pages(count)}`} onClose={reset} disabled={busy} />
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_19rem]">
              <div className="space-y-3">
                <div className="rounded-xl border border-slate-200 bg-slate-200/60 p-4 sm:p-6 dark:border-slate-800 dark:bg-slate-950">
                  <PageView pdf={open.pdf} page={page} tallest={0.72} onSize={setSize}>
                    {inUse ? (
                      <>
                        <Shade box={now} />
                        <CropBox box={now} onChange={change} smallest={0.03} label="Part of the page to keep" className={`border-2 border-rose-600 ${busy ? "pointer-events-none" : ""}`} />
                      </>
                    ) : (
                      <p className="absolute inset-x-0 top-0 bg-slate-900/70 p-2 text-center text-xs font-semibold text-white">This page stays as it is.</p>
                    )}
                  </PageView>
                </div>
                <Pager page={page} count={count} onChange={setPage} />
              </div>
              <div className="space-y-4">
                <Panel title="Pages" icon={Crop}>
                  <Choice<Mode>
                    label="Pages to crop"
                    quiet
                    value={mode}
                    disabled={busy}
                    options={[
                      { value: "all", label: "All pages" },
                      { value: "some", label: "Some pages" },
                      { value: "each", label: "Each page on its own" },
                    ].slice(0, count > 1 ? 3 : 1) as { value: Mode; label: string }[]}
                    onChange={(next) => {
                      if (next === "each" && !own.size) setOwn(new Map(chosen.map((number) => [number, area])));
                      setMode(next);
                      touch();
                    }}
                  />
                  {mode === "some" && (
                    <Field label="Which pages?" hint={rangeError ?? "For example 1-3, 7 or 5- for page 5 to the end."}>
                      <input
                        type="text"
                        value={range}
                        placeholder={`1-${count}`}
                        disabled={busy}
                        onChange={(e) => {
                          setRange(e.target.value);
                          touch();
                        }}
                        className={inputClass}
                      />
                    </Field>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <QuietButton icon={ScanSearch} label="Trim the margins" onClick={() => void trim()} disabled={busy || !chosen.length} />
                    <QuietButton icon={Maximize} label="Whole page" onClick={() => change(WHOLE)} disabled={busy || !inUse} />
                  </div>
                </Panel>
                <Panel title="Cut off (mm)" icon={Ruler}>
                  <div dir="ltr" className="grid grid-cols-2 gap-3">
                    {margins.map(({ label, value, max, set }) => (
                      <Field key={label} label={label}>
                        <NumberInput
                          min={0}
                          max={Math.max(0, max * 0.97)}
                          decimals={1}
                          value={value}
                          disabled={busy || !inUse}
                          onChange={(mm) => {
                            const next = set(mm);
                            if (next.width >= 0.03 && next.height >= 0.03) change(next);
                          }}
                        />
                      </Field>
                    ))}
                  </div>
                  {size && inUse && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      New page size: {(now.width * width).toFixed(0)} × {(now.height * height).toFixed(0)} mm
                    </p>
                  )}
                </Panel>
                <Panel>
                  <Check
                    label="Also delete what is cut off"
                    hint="Otherwise it stays hidden in the file, and a PDF editor can bring it back."
                    checked={remove}
                    disabled={busy}
                    onChange={(on) => {
                      setRemove(on);
                      touch();
                    }}
                  />
                </Panel>
              </div>
            </div>
            {error && <ErrorNote>{error}</ErrorNote>}
            {work && <Waiting text={work.text} share={work.share} />}
            {!result && <MainButton label="Crop & download" busy={busy} busyLabel="Working…" onClick={() => void save()} />}
            {result && (
              <Finished message={`${pages(result.count)} cropped. "${result.name}" has been downloaded.`} onDownload={() => downloadBlob(result.data, result.name)} onReset={reset} resetLabel="Crop another PDF">
                {result.covered.length > 0 && (
                  <Note tone="warning">On page {result.covered.join(", ")} something outside the box could only be hidden, not deleted.</Note>
                )}
                {!result.removed && <Note>The part you cut off is hidden, not deleted. To take it out of the file, tick &ldquo;Also delete what is cut off&rdquo; and crop again.</Note>}
              </Finished>
            )}
          </Workspace>
        )}
      </div>
    </ToolLayout>
  );
}
