"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check as Tick, Download, Images } from "lucide-react";
import Link from "next/link";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { ToolLayout, type HowTo } from "@/components/tools/ToolLayout";
import { Check, Choice, ErrorNote, FileHeader, fileSize, Finished, MainButton, messageOf, namedAfter, Note, pages, Panel, QuietButton, Waiting, Workspace } from "@/components/tools/parts";
import { usePdf } from "@/components/tools/parts/usePdf";
import { packFiles } from "@/lib/image/picture";
import type { FoundPicture, PictureBook } from "@/lib/pdf/extract-images";
import { formatPageList } from "@/lib/pdf/layout/read-pages";
import { downloadBlob } from "@/lib/pdf/pdf-utils";

const HOW_TO: HowTo = {
  heading: "How to save the pictures from a PDF",
  steps: [
    { title: "Add the PDF", text: "Drop it into the box above. The pictures appear as soon as they are found, with their page and size." },
    { title: "Pick the ones you want", text: "All are selected at first. Click a picture to leave it out, or save a single one with the arrow below it." },
    { title: "Download", text: "Keep them as they are, or save all of them as JPG or PNG. Several pictures come as one ZIP file." },
  ],
};

const FAQS = [
  {
    question: "Do the pictures lose quality?",
    answer:
      "No. A photo that is stored as JPG in the PDF is taken out as it is, without saving it again. Pictures in other formats are saved as PNG without loss. If the PDF was compressed before, you get the pictures at the size they have in the file.",
  },
  {
    question: "Why is a chart, logo or drawing missing?",
    answer:
      "Many charts and logos are drawn with lines and shapes, so there is no picture to take out. Use PDF to Images to save the whole page as a picture, then cut out the part you need with Crop image.",
  },
  {
    question: "Why does a picture look bigger than on the page, or in pieces?",
    answer:
      "You get the whole picture that is stored in the file, even if the page shows only a part of it. Some programs also cut one picture into strips when they write a PDF. Then each strip is a picture of its own.",
  },
  {
    question: "Can I get the pictures of a scanned PDF?",
    answer: "Yes. In a scan every page is one large picture, so you get one file per page.",
  },
  {
    question: "What are tiny pictures?",
    answer: "Bullets, lines, icons and parts of a background that are smaller than 40 pixels. They are hidden at first, because nobody wants them most of the time. You can show them with one click.",
  },
  { question: "Is my PDF uploaded?", answer: "No. The pictures are taken out inside your browser. The file is never sent to a server." },
];

const CHECKERS = "bg-[repeating-conic-gradient(#e2e8f0_0_25%,#fff_0_50%)] bg-[length:16px_16px] dark:bg-[repeating-conic-gradient(#1e293b_0_25%,#0f172a_0_50%)]";

function Thumbnail({ book, picture }: { book: PictureBook; picture: FoundPicture }) {
  const frame = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    let made: string | null = null;
    const watcher = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        watcher.disconnect();
        book.thumbnail(picture.id, 360).then(
          (blob) => {
            if (!live) return;
            made = URL.createObjectURL(blob);
            setUrl(made);
          },
          () => live && setFailed(true)
        );
      },
      { rootMargin: "300px" }
    );
    if (frame.current) watcher.observe(frame.current);
    return () => {
      live = false;
      watcher.disconnect();
      if (made) URL.revokeObjectURL(made);
    };
  }, [book, picture.id]);

  return (
    <span ref={frame} className={`flex aspect-square items-center justify-center overflow-hidden rounded-lg ${CHECKERS}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a picture made on this device */}
      {url && <img src={url} alt="" data-testid="thumbnail" className="max-h-full max-w-full object-contain" />}
      {failed && <span className="px-2 text-center text-[11px] text-slate-500">No preview</span>}
    </span>
  );
}

export default function ExtractImagesPage() {
  const { open, opening, error, setError, openFile, close } = usePdf();
  const [book, setBook] = useState<PictureBook | null>(null);
  const [progress, setProgress] = useState<{ text: string; share: number } | null>(null);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [showTiny, setShowTiny] = useState(false);
  const [as, setAs] = useState<"original" | "jpg" | "png">("original");
  const [result, setResult] = useState<{ blob: Blob; name: string; message: string } | null>(null);

  useEffect(() => () => book?.close(), [book]);

  const start = async (files: File[]) => {
    const opened = await openFile(files);
    if (!opened) return;
    setProgress({ text: "Looking for pictures…", share: 0 });
    try {
      const { openPictures } = await import("@/lib/pdf/extract-images");
      const found = await openPictures(opened.bytes, opened.file.name, (done, total) => setProgress({ text: "Looking for pictures…", share: done / total }));
      const large = found.pictures.filter((picture) => !picture.tiny);
      setBook(found);
      setShowTiny(!large.length);
      setChosen(new Set((large.length ? large : found.pictures).map((picture) => picture.id)));
    } catch (reason) {
      setError(messageOf(reason, "The pictures in this PDF couldn't be read."));
    } finally {
      setProgress(null);
    }
  };

  const reset = () => {
    close();
    setBook(null);
    setResult(null);
    setChosen(new Set());
    setAs("original");
  };

  const shown = book?.pictures.filter((picture) => showTiny || !picture.tiny) ?? [];
  const tiny = (book?.pictures.length ?? 0) - (book?.pictures.filter((picture) => !picture.tiny).length ?? 0);
  const selected = shown.filter((picture) => chosen.has(picture.id));
  const change = (next: Set<number>) => {
    setChosen(next);
    setResult(null);
  };
  const toggle = (id: number) => {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    change(next);
  };

  /** report_page-03_2.jpg: the second picture on page 3. */
  const nameOf = (picture: FoundPicture, extension: string) => {
    const [page] = picture.pages;
    const number = book!.pictures.filter((other) => other.pages[0] === page && other.id <= picture.id).length;
    const digits = String(open!.pdf.numPages).length;
    return namedAfter(open!.file.name, `_page-${String(page).padStart(digits, "0")}_${number}`, extension);
  };

  const save = async (list: FoundPicture[]) => {
    if (!book || !open) return;
    setError(null);
    const files: { name: string; blob: Blob }[] = [];
    const smaller: string[] = [];
    const failed: string[] = [];
    try {
      for (const [i, picture] of list.entries()) {
        setProgress({ text: `Saving picture ${i + 1} of ${list.length}…`, share: i / list.length });
        try {
          const saved = await book.save(picture.id, as);
          const name = nameOf(picture, saved.extension);
          files.push({ name, blob: saved.blob });
          if (saved.smaller) smaller.push(name);
        } catch {
          failed.push(formatPageList(picture.pages));
        }
      }
      if (!files.length) throw new Error(list.length === 1 ? "This picture is damaged and couldn't be saved." : "None of these pictures could be saved. They may be damaged.");
      const packed = await packFiles(files, namedAfter(open.file.name, "_images", "zip"));
      downloadBlob(packed.blob, packed.name, packed.blob.type || "application/zip");
      const notes = [
        smaller.length ? ` ${smaller.length === 1 ? "One picture was" : `${smaller.length} pictures were`} too large for this browser and saved smaller.` : "",
        failed.length ? ` ${failed.length === 1 ? "One picture is" : `${failed.length} pictures are`} damaged and left out (page ${failed.join(", ")}).` : "",
      ];
      setResult({ ...packed, message: `${files.length === 1 ? "1 picture was" : `${files.length} pictures were`} saved in "${packed.name}".${notes.join("")}` });
    } catch (reason) {
      setError(messageOf(reason, "The pictures couldn't be saved."));
    } finally {
      setProgress(null);
    }
  };

  return (
    <ToolLayout
      toolId="extractImages"
      title="Extract Images from PDF"
      description="Take the pictures out of a PDF in their original quality. See them all, pick the ones you want, and save them as JPG or PNG."
      howTo={HOW_TO}
      faqs={FAQS}
    >
      <div className="space-y-5">
        {!open && <FileDropzone accept="application/pdf,.pdf" onFilesSelected={(files) => void start(files)} title="Drop a PDF here to get its pictures" description="Photos, scans and logos, taken out as they are" />}
        {!open && opening && <Waiting text="Opening the PDF…" />}
        {!open && error && <ErrorNote>{error}</ErrorNote>}
        {open && (
          <Workspace>
            <FileHeader name={open.file.name} detail={`${fileSize(open.file.size)} • ${pages(open.pdf.numPages)}`} onClose={reset} disabled={Boolean(progress)} />
            {book && !book.pictures.length && (
              <>
                <Note>
                  <p className="font-semibold">There are no pictures in this PDF.</p>
                  <p>
                    Everything on its pages is text or drawn with lines and shapes. To save a page as a picture, use{" "}
                    <Link href="/tools/pdf-to-images" className="font-semibold text-rose-600 underline dark:text-rose-400">
                      PDF to Images
                    </Link>
                    .
                  </p>
                </Note>
                <QuietButton label="Try another PDF" onClick={reset} />
              </>
            )}
            {book && book.pictures.length > 0 && (
              <>
                <Panel title={shown.length === 1 ? "1 picture" : `${shown.length} pictures`} icon={Images}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    {shown.length > 1 && (
                      <QuietButton
                        label={selected.length === shown.length ? "Select none" : "Select all"}
                        disabled={Boolean(progress)}
                        onClick={() => change(selected.length === shown.length ? new Set() : new Set(shown.map((picture) => picture.id)))}
                      />
                    )}
                    {tiny > 0 && tiny < book.pictures.length && (
                      <Check checked={showTiny} onChange={setShowTiny} disabled={Boolean(progress)} label={`Show ${tiny} tiny ${tiny === 1 ? "picture" : "pictures"}`} />
                    )}
                  </div>
                  <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                    {shown.map((picture) => {
                      const on = chosen.has(picture.id);
                      const where = `${picture.pages.length === 1 ? "Page" : "Pages"} ${formatPageList(picture.pages)}`;
                      const about = `${picture.width} × ${picture.height}`;
                      return (
                        <li key={picture.id} className={`relative rounded-xl border-2 p-1.5 ${on ? "border-rose-500 bg-rose-50/60 dark:bg-rose-950/30" : "border-slate-200 dark:border-slate-800"}`}>
                          <button type="button" aria-pressed={on} aria-label={`${where}, ${about} pixels`} disabled={Boolean(progress)} onClick={() => toggle(picture.id)} className="block w-full text-start">
                            <Thumbnail book={book} picture={picture} />
                            <span className="block px-1 pb-0.5 pe-9 pt-2">
                              <span className="block truncate text-xs font-semibold text-slate-800 dark:text-slate-200">{where}</span>
                              <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                                {about} <span className="whitespace-nowrap">{picture.format.toUpperCase()}</span>
                              </span>
                            </span>
                          </button>
                          {on && (
                            <span className="pointer-events-none absolute start-3 top-3 flex h-5 w-5 items-center justify-center rounded-full bg-rose-600 text-white">
                              <Tick className="h-3.5 w-3.5" aria-hidden="true" />
                            </span>
                          )}
                          <button
                            type="button"
                            aria-label={`Download this picture (${where})`}
                            title="Download this picture"
                            disabled={Boolean(progress)}
                            onClick={() => void save([picture])}
                            className="absolute bottom-1.5 end-1.5 flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-rose-600 disabled:opacity-40 dark:hover:bg-slate-800"
                          >
                            <Download className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </Panel>
                <Choice
                  label="Save as"
                  value={as}
                  disabled={Boolean(progress)}
                  onChange={(next) => {
                    setAs(next);
                    setResult(null);
                  }}
                  options={[
                    { value: "original", label: "As they are" },
                    { value: "jpg", label: "JPG" },
                    { value: "png", label: "PNG" },
                  ]}
                />
              </>
            )}
            {progress && <Waiting text={progress.text} share={progress.share} />}
            {error && <ErrorNote>{error}</ErrorNote>}
            {book && book.pictures.length > 0 && !result && (
              <MainButton
                label={!selected.length ? "Select a picture first" : selected.length === 1 ? "Download 1 picture" : `Download ${selected.length} pictures as ZIP`}
                disabled={!selected.length}
                busy={Boolean(progress)}
                busyLabel="Saving…"
                onClick={() => void save(selected)}
              />
            )}
            {result && <Finished message={result.message} onDownload={() => downloadBlob(result.blob, result.name, result.blob.type || "application/zip")} onReset={reset} resetLabel="Open another PDF" />}
          </Workspace>
        )}
      </div>
    </ToolLayout>
  );
}
