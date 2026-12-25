"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EyeOff, Plus, Search, SlidersHorizontal, Trash2, Undo2, UserSearch } from "lucide-react";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { ToolLayout, type HowTo } from "@/components/tools/ToolLayout";
import { Check, Choice, ErrorNote, Field, FileHeader, fileSize, Finished, inputClass, MainButton, messageOf, namedAfter, Note, pages, Panel, QuietButton, Waiting, Workspace } from "@/components/tools/parts";
import { CropBox, type Box } from "@/components/tools/parts/CropBox";
import { Pager, PageView, type PageSize } from "@/components/tools/parts/PageView";
import { usePdf } from "@/components/tools/parts/usePdf";
import type { EditorSession } from "@/lib/pdf/editor/session";
import { downloadBlob } from "@/lib/pdf/pdf-utils";
import { findOnPage, hasText, isUnder, PERSONAL, readPageText, redactPdf, searchFor, wordAt, type Blackout, type PageText, type Search as SearchFor } from "@/lib/pdf/redact-pdf";

interface Mark extends Blackout {
  id: string;
}

let serial = 0;
const marked = (boxes: Blackout[]): Mark[] => boxes.map((box) => ({ ...box, id: `r${++serial}` }));

const HOW_TO: HowTo = {
  heading: "How to redact a PDF",
  steps: [
    { title: "Add the PDF", text: "Drop it into the box above. It is read in your browser and not sent anywhere." },
    { title: "Black out what has to go", text: "Click single words, drag boxes over pictures or signatures, or type a name to mark every place it appears. Then look through every page yourself." },
    { title: "Download and check", text: "Click 'Redact & download'. The tool opens the new file again to check that no text is left under the boxes. Try it too: select the page, copy it and paste it into a text editor." },
  ],
};

const FAQS = [
  {
    question: "How do I black out text in a PDF?",
    answer:
      "Add the PDF, then click a word or drag a box over what has to go. You can also type a name and black out every place it appears, or let the tool look for e-mail addresses, phone numbers and card numbers. Then click 'Redact & download'.",
  },
  {
    question: "Is the text really removed, or only covered?",
    answer:
      "It is removed. Drawing a black box in a normal editor leaves the text underneath, where anyone can copy it. This tool takes the letters, picture parts, links and form fields under each box out of the file and then opens the result to check that no text is left there. If something could only be covered, it tells you the page.",
  },
  {
    question: "Does it work on scanned pages?",
    answer: "Yes. On a scan, the pixels under the box are painted over in the picture itself, and hidden text from text recognition is removed too. Finding words by typing only works if the scan has recognized text: run the OCR PDF tool first if you need that.",
  },
  {
    question: "What about hidden information in the file?",
    answer: "Removed words are also taken out of bookmarks, comments and hidden form data. With 'Clean hidden information' on, the author, title and other properties and any attached files are deleted too.",
  },
  {
    question: "Can I undo a redaction later?",
    answer: "Not in the redacted copy, that is the point. Your original file isn't changed, so keep it if you still need the full version.",
  },
  { question: "Is my PDF uploaded?", answer: "No. Everything happens inside your browser. The document is never sent to a server, which matters most for files you need to redact." },
];

export default function RedactPdfPage() {
  const { open, opening, error, setError, openFile, close } = usePdf();
  const [session, setSession] = useState<EditorSession | null>(null);
  const [texts, setTexts] = useState<ReadonlyMap<number, PageText>>(new Map());
  const [marks, setMarks] = useState<Mark[]>([]);
  const [past, setPast] = useState<Mark[][]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<PageSize | null>(null);
  const [query, setQuery] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWords, setWholeWords] = useState(false);
  const [color, setColor] = useState("#000000");
  const [clean, setClean] = useState(true);
  const [draft, setDraft] = useState<Box | null>(null);
  const [share, setShare] = useState<number | null>(null);
  const [result, setResult] = useState<{ data: Uint8Array; name: string; count: number; covered: number[]; signed: boolean } | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const drawing = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const count = open?.pdf.numPages ?? 0;
  const busy = share !== null;

  // Reads the text of all pages, to search it.
  useEffect(() => {
    if (!open) return;
    let live = true;
    let own: EditorSession | null = null;
    void (async () => {
      const { EditorSession } = await import("@/lib/pdf/editor/session");
      own = await EditorSession.open(new File([open.bytes as BlobPart], open.file.name, { type: "application/pdf" }));
      if (!live) return own.close();
      setSession(own);
      const known = new Map<number, PageText>();
      let shown = 0;
      for (let number = 1; number <= open.pdf.numPages && live; number++) {
        try {
          known.set(number, await readPageText(own, open.pdf, number));
        } catch {
          known.set(number, { tracks: [], extras: [] });
        }
        if (live && (number === open.pdf.numPages || Date.now() - shown > 500)) {
          shown = Date.now();
          setTexts(new Map(known));
        }
      }
    })().catch(() => live && setError("This PDF couldn't be read."));
    return () => {
      live = false;
      own?.close();
      setSession(null);
      setTexts(new Map());
    };
  }, [open, setError]);

  const change = useCallback(
    (next: Mark[]) => {
      setPast((all) => [...all.slice(-49), marks]);
      setMarks(next);
      setResult(null);
      setError(null);
    },
    [marks, setError]
  );
  const undo = () => {
    const before = past[past.length - 1];
    if (!before) return;
    setMarks(before);
    setPast(past.slice(0, -1));
    setSelected(null);
    setResult(null);
  };
  const reset = () => {
    close();
    setMarks([]);
    setPast([]);
    setSelected(null);
    setPage(1);
    setSize(null);
    setQuery("");
    setResult(null);
  };

  /** Matches that are not blacked out yet. */
  const lookFor = useCallback(
    (search: SearchFor | null): Blackout[][] =>
      search
        ? [...texts].flatMap(([number, text]) => {
            const under = marks.filter((m) => m.page === number);
            return findOnPage(text, search)
              .filter((boxes) => !boxes.every((box) => isUnder(box, under)))
              .map((boxes) => boxes.map((box) => ({ ...box, page: number })));
          })
        : [],
    [texts, marks]
  );
  const matches = useMemo(() => lookFor(searchFor(query, matchCase, wholeWords)), [lookFor, query, matchCase, wholeWords]);
  const personal = useMemo(() => PERSONAL.map((kind) => ({ ...kind, found: lookFor(kind) })), [lookFor]);
  const read = texts.size;
  const reading = Boolean(open) && read < count;
  const blackOut = (found: Blackout[][]) => {
    if (!found.length) return;
    change([...marks, ...marked(found.flat())]);
    if (!found.some((boxes) => boxes.some((b) => b.page === page))) setPage(found[0][0].page);
  };

  const pointOf = (e: React.PointerEvent | React.MouseEvent) => {
    const sheet = sheetRef.current!.getBoundingClientRect();
    return { x: (e.clientX - sheet.left) / sheet.width, y: (e.clientY - sheet.top) / sheet.height };
  };
  const between = (a: { x: number; y: number }, b: { x: number; y: number }): Box => {
    const [x0, x1] = [a.x, b.x].map((v) => Math.max(0, Math.min(1, v))).sort((p, q) => p - q);
    const [y0, y1] = [a.y, b.y].map((v) => Math.max(0, Math.min(1, v))).sort((p, q) => p - q);
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  };
  const inPoints = (box: Box): Blackout => ({ page, x: box.x * size!.width, y: box.y * size!.height, width: box.width * size!.width, height: box.height * size!.height });
  const inShares = (box: Box): Box => ({ x: box.x / size!.width, y: box.y / size!.height, width: box.width / size!.width, height: box.height / size!.height });
  const add = (box: Box) => {
    const [mark] = marked([inPoints(box)]);
    change([...marks, mark]);
    setSelected(mark.id);
  };

  /** A click takes the word under it. Fingers scroll the page, so there a tap on an empty place puts a box to drag. */
  const tap = (at: { x: number; y: number }, touch: boolean) => {
    if (!size) return;
    const text = texts.get(page);
    const word = text ? wordAt(text, at.x * size.width, at.y * size.height) : [];
    if (word.length) {
      const next = marked(word.map((box) => ({ ...box, page })));
      change([...marks, ...next]);
      setSelected(next[0].id);
    } else if (touch && !selected) add({ x: Math.max(0, Math.min(0.7, at.x - 0.15)), y: Math.max(0, Math.min(0.96, at.y - 0.02)), width: 0.3, height: 0.04 });
    else setSelected(null);
  };
  const sheetProps: React.HTMLAttributes<HTMLDivElement> = busy
    ? {}
    : {
        className: "cursor-crosshair",
        onPointerDown: (e) => {
          if (e.pointerType === "touch" || e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          drawing.current = { ...pointOf(e), moved: false };
        },
        onPointerMove: (e) => {
          if (!drawing.current) return;
          const box = between(drawing.current, pointOf(e));
          if (!drawing.current.moved && box.width * sheetRef.current!.clientWidth < 4 && box.height * sheetRef.current!.clientHeight < 4) return;
          drawing.current.moved = true;
          setDraft(box);
        },
        onPointerUp: (e) => {
          const from = drawing.current;
          drawing.current = null;
          setDraft(null);
          if (!from) return;
          const to = pointOf(e);
          if (!from.moved) return tap(to, false);
          const box = between(from, to);
          if (box.width > 0.002 && box.height > 0.002) add(box);
        },
        onPointerCancel: () => {
          drawing.current = null;
          setDraft(null);
        },
        onClick: (e) => {
          if ((e.nativeEvent as PointerEvent).pointerType === "touch") tap(pointOf(e), true);
        },
      };

  const save = async () => {
    if (!open || !session) return;
    if (!marks.length) return setError("Nothing is blacked out yet. Click a word, drag a box or search for text first.");
    setShare(0);
    setSelected(null);
    setError(null);
    try {
      const { bytes, covered, signed } = await redactPdf(session, marks, texts, { color, clean }, setShare);
      const name = namedAfter(open.file.name, "_redacted");
      downloadBlob(bytes, name);
      setResult({ data: bytes, name, count: marks.length, covered, signed });
    } catch (reason) {
      setError(messageOf(reason, "This PDF couldn't be redacted."));
    } finally {
      setShare(null);
    }
  };

  const here = marks.filter((m) => m.page === page);
  const withMarks = [...new Set(marks.map((m) => m.page))].sort((a, b) => a - b);
  const noText = Boolean(open) && !reading && ![...texts.values()].some(hasText);

  return (
    <ToolLayout
      toolId="redactPdf"
      title="Redact PDF"
      description="Black out names, numbers and pictures in a PDF. What is under the boxes is removed from the file, so it can't be copied or uncovered. Nothing is uploaded."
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
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
              <div className="min-w-0 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <QuietButton icon={Plus} label="Add a box" onClick={() => add({ x: 0.3, y: 0.3, width: 0.4, height: 0.05 })} disabled={busy || !size} />
                  <QuietButton icon={Undo2} label="Undo" onClick={undo} disabled={busy || !past.length} />
                  <QuietButton
                    icon={Trash2}
                    label={selected ? "Delete box" : "Clear all"}
                    onClick={() => {
                      change(selected ? marks.filter((m) => m.id !== selected) : []);
                      setSelected(null);
                    }}
                    disabled={busy || !marks.length}
                  />
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">Click a word or drag a box over what has to go.</span>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-200/60 p-2 sm:p-5 dark:border-slate-800 dark:bg-slate-950">
                  <PageView pdf={open.pdf} page={page} onSize={setSize} sheetRef={sheetRef} sheetProps={sheetProps}>
                    {size && (
                      <>
                        {matches.flat().map((box, i) => {
                          if (box.page !== page) return null;
                          const place = inShares(box);
                          return <div key={i} data-testid="match" className="pointer-events-none absolute bg-amber-300/60" style={{ left: `${place.x * 100}%`, top: `${place.y * 100}%`, width: `${place.width * 100}%`, height: `${place.height * 100}%` }} />;
                        })}
                        {here.map((mark) => (
                          <CropBox
                            key={mark.id}
                            box={inShares(mark)}
                            smallest={0.004}
                            label="Blacked out area"
                            selected={mark.id === selected}
                            onSelect={() => setSelected(mark.id)}
                            onChange={(box) => {
                              setMarks((all) => all.map((m) => (m.id === mark.id ? { ...inPoints(box), id: mark.id } : m)));
                              setResult(null);
                            }}
                            onRemove={() => {
                              change(marks.filter((m) => m.id !== mark.id));
                              setSelected(null);
                            }}
                            className={`${color === "#000000" ? "bg-black/70 hover:bg-black/60" : "border border-slate-500 bg-white/80"} ${mark.id === selected ? "ring-2 ring-rose-600" : ""} ${busy ? "pointer-events-none" : ""}`}
                          />
                        ))}
                        {draft && <div className="pointer-events-none absolute border border-rose-600 bg-black/40" style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%`, width: `${draft.width * 100}%`, height: `${draft.height * 100}%` }} />}
                      </>
                    )}
                  </PageView>
                </div>
                <Pager
                  page={page}
                  count={count}
                  onChange={(next) => {
                    setPage(next);
                    setSelected(null);
                  }}
                />
              </div>
              <div className="space-y-4 lg:sticky lg:top-20 lg:self-start">
                <Panel title="Find text" icon={Search}>
                  <Field label="Word, name or number">
                    <input type="search" value={query} disabled={busy} dir="auto" onChange={(e) => setQuery(e.target.value)} className={inputClass} />
                  </Field>
                  <div className="flex flex-wrap gap-x-5 gap-y-2">
                    <Check label="Whole words" checked={wholeWords} disabled={busy} onChange={setWholeWords} />
                    <Check label="Match case" checked={matchCase} disabled={busy} onChange={setMatchCase} />
                  </div>
                  {query.trim() && (
                    <QuietButton
                      icon={EyeOff}
                      label={matches.length ? `Black out ${matches.length === 1 ? "1 match" : `all ${matches.length} matches`}` : reading ? "Still reading…" : "No matches left"}
                      onClick={() => blackOut(matches)}
                      disabled={busy || !matches.length}
                    />
                  )}
                </Panel>
                <Panel title="Find personal data" icon={UserSearch}>
                  <div className="flex flex-wrap gap-1.5">
                    {personal.map(({ id, label, found }) => (
                      <button
                        key={id}
                        type="button"
                        disabled={busy || !found.length}
                        onClick={() => blackOut(found)}
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:border-rose-400 hover:text-rose-600 disabled:opacity-50 disabled:hover:border-slate-200 disabled:hover:text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      >
                        {label} ({found.length})
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                    {reading ? `Reading page ${read + 1} of ${count}…` : noText ? "These pages are pictures without text, so nothing can be searched. Drag boxes instead, or run OCR PDF first." : "This is a help, not a guarantee. Check every page yourself."}
                  </p>
                </Panel>
                <Panel title="Options" icon={SlidersHorizontal}>
                  <Choice
                    label="Color of the boxes"
                    value={color}
                    disabled={busy}
                    options={[
                      { value: "#000000", label: "Black" },
                      { value: "#ffffff", label: "White" },
                    ]}
                    onChange={(next) => {
                      setColor(next);
                      setResult(null);
                    }}
                  />
                  <Check
                    label="Clean hidden information"
                    hint="Author, title, other properties and attached files."
                    checked={clean}
                    disabled={busy}
                    onChange={(on) => {
                      setClean(on);
                      setResult(null);
                    }}
                  />
                </Panel>
                {marks.length > 0 && (
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    {marks.length === 1 ? "1 box" : `${marks.length} boxes`} on page{" "}
                    {withMarks.slice(0, 12).map((number, i) => (
                      <React.Fragment key={number}>
                        {i > 0 && ", "}
                        <button type="button" onClick={() => setPage(number)} className="font-semibold text-rose-600 underline-offset-2 hover:underline dark:text-rose-400">
                          {number}
                        </button>
                      </React.Fragment>
                    ))}
                    {withMarks.length > 12 && ` and ${withMarks.length - 12} more`}
                  </p>
                )}
              </div>
            </div>
            {error && <ErrorNote>{error}</ErrorNote>}
            {busy && <Waiting text="Removing what is under the boxes, then checking the result…" share={share} />}
            {!result && <MainButton icon={EyeOff} label="Redact & download" busy={busy} busyLabel="Working…" disabled={!session} onClick={() => void save()} />}
            {result && (
              <Finished
                message={`${result.count === 1 ? "1 area" : `${result.count} areas`} redacted. "${result.name}" has been downloaded.`}
                onDownload={() => downloadBlob(result.data, result.name)}
                onReset={reset}
                resetLabel="Redact another PDF"
              >
                {result.covered.length > 0 ? (
                  <Note tone="warning">
                    On page {result.covered.join(", ")} something under a box could only be covered, not removed. Don&apos;t share the file as it is: save those pages as pictures with PDF to Images first.
                  </Note>
                ) : (
                  <Note>Checked: no text is left under the boxes. Look through the file once more before you share it.</Note>
                )}
                {result.signed && <Note tone="warning">The digital signature in this PDF is no longer valid, because the file has changed.</Note>}
              </Finished>
            )}
          </Workspace>
        )}
      </div>
    </ToolLayout>
  );
}
