"use client";

import React, { useEffect, useState } from "react";
import { Layers, SlidersHorizontal } from "lucide-react";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { ToolLayout, type HowTo } from "@/components/tools/ToolLayout";
import { Check, Choice, ErrorNote, FileHeader, fileSize, Finished, MainButton, messageOf, namedAfter, Note, pages, Panel, Waiting, Workspace } from "@/components/tools/parts";
import { usePdf } from "@/components/tools/parts/usePdf";
import { downloadBlob } from "@/lib/pdf/pdf-utils";

const HOW_TO: HowTo = {
  heading: "How to flatten a PDF",
  steps: [
    { title: "Add the PDF", text: "Drop the filled form or the PDF with comments into the box above. The tool counts the fields and comments it finds." },
    { title: "Choose what becomes part of the page", text: "Form fields, comments and drawings, or both. Keep the text selectable, or turn every page into a picture." },
    { title: "Download the flat PDF", text: "Click 'Flatten & download'. Keep your original if you may want to change the form again." },
  ],
};

const FAQS = [
  {
    question: "What does it mean to flatten a PDF?",
    answer:
      "Form fields, comments, highlights, stamps and drawings lie on top of a PDF page as separate objects. Flattening makes them part of the page itself. The page looks the same, but the fields can't be filled in any more and the comments can't be moved or deleted.",
  },
  {
    question: "When do I need it?",
    answer:
      "Before you send a filled form, so nobody changes your answers by accident. When a printer or website leaves out your form values, stamps or signature. Or when a program shows the fields differently from the one you used.",
  },
  {
    question: "Can I still select and search the text?",
    answer: "Yes, if you keep the text. Links and bookmarks keep working too. With 'Turn pages into pictures' every page becomes one image: the text can't be selected, searched or edited in a normal PDF editor.",
  },
  {
    question: "Can flattening be undone?",
    answer: "No. The copy has no fields or comments any more. Your original file isn't changed, so keep it if you may need to edit the form again.",
  },
  {
    question: "Does flattening protect the PDF?",
    answer: "Not on its own. It stops accidental changes to a form, but the page can still be changed with a PDF editor. Use Protect PDF to set a password or block editing.",
  },
  { question: "Is my PDF uploaded?", answer: "No. The file is flattened inside your browser. It is never sent to a server." },
];

export default function FlattenPdfPage() {
  const { open, opening, error, setError, openFile, close } = usePdf();
  const [found, setFound] = useState<{ fields: number; comments: number } | null>(null);
  const [fields, setFields] = useState(true);
  const [comments, setComments] = useState(true);
  const [pictures, setPictures] = useState(false);
  const [dpi, setDpi] = useState(200);
  const [share, setShare] = useState<number | null>(null);
  const [result, setResult] = useState<{ data: Uint8Array; name: string; message: string; notes: number; signed: boolean } | null>(null);
  const busy = share !== null;

  useEffect(() => {
    if (!open) return;
    let live = true;
    void (async () => {
      const [{ countFlattenable }, { openPdfForEditing }] = await Promise.all([import("@/lib/pdf/flatten-pdf"), import("@/lib/pdf/pdf-utils")]);
      const counted = countFlattenable((await openPdfForEditing(open.bytes, open.file.name)).doc);
      if (live) setFound(counted);
    })().catch(() => live && setFound({ fields: 0, comments: 0 }));
    return () => {
      live = false;
      setFound(null);
    };
  }, [open]);

  const reset = () => {
    close();
    setResult(null);
    setFields(true);
    setComments(true);
    setPictures(false);
  };
  const changed = () => {
    setResult(null);
    setError(null);
  };

  const nothing = found && !(fields && found.fields) && !(comments && found.comments);
  const run = async () => {
    if (!open) return;
    if (nothing && !pictures) return setError("There is nothing to flatten with these settings. Choose what should become part of the page, or turn the pages into pictures.");
    setShare(0);
    setError(null);
    try {
      const { flattenPdf, pagesToPictures } = await import("@/lib/pdf/flatten-pdf");
      const flat = await flattenPdf(open.bytes, open.file.name, pictures ? { fields: true, comments: true } : { fields, comments });
      const data = pictures ? await pagesToPictures(flat.bytes, dpi, (done, total) => setShare(done / total)) : flat.bytes;
      const name = namedAfter(open.file.name, "_flattened");
      downloadBlob(data, name);
      const parts = [flat.fields && `${flat.fields} form ${flat.fields === 1 ? "field" : "fields"}`, flat.comments && `${flat.comments} ${flat.comments === 1 ? "comment or drawing" : "comments and drawings"}`].filter(Boolean);
      const what = pictures ? "Every page is now a picture." : `${parts.join(" and ")} ${flat.fields + flat.comments === 1 ? "is" : "are"} now part of the page.`;
      setResult({ data, name, message: `${what} "${name}" has been downloaded.`, notes: flat.notes, signed: flat.signed });
    } catch (reason) {
      setError(messageOf(reason, "This PDF couldn't be flattened."));
    } finally {
      setShare(null);
    }
  };

  return (
    <ToolLayout
      toolId="flattenPdf"
      title="Flatten PDF"
      description="Make form fields, comments, stamps and drawings a fixed part of the page, so they look the same everywhere and can't be changed by accident."
      howTo={HOW_TO}
      faqs={FAQS}
    >
      <div className="space-y-5">
        {!open && (
          <>
            <FileDropzone accept="application/pdf,.pdf" onFilesSelected={openFile} />
            {opening && <Waiting text="Opening the PDF…" />}
            {error && !opening && <ErrorNote>{error}</ErrorNote>}
          </>
        )}
        {open && (
          <Workspace>
            <FileHeader name={open.file.name} detail={`${fileSize(open.file.size)} • ${pages(open.pdf.numPages)}`} onClose={reset} disabled={busy} />
            <div className="grid gap-4 md:grid-cols-2">
              <Panel title="What to flatten" icon={Layers}>
                <Check
                  label={`Form fields${found ? ` (${found.fields})` : ""}`}
                  hint="Text boxes, ticks and lists. Their values stay visible."
                  checked={fields || pictures}
                  disabled={busy || pictures}
                  onChange={(on) => {
                    setFields(on);
                    changed();
                  }}
                />
                <Check
                  label={`Comments and drawings${found ? ` (${found.comments})` : ""}`}
                  hint="Highlights, stamps, signatures drawn by hand, notes and shapes."
                  checked={comments || pictures}
                  disabled={busy || pictures}
                  onChange={(on) => {
                    setComments(on);
                    changed();
                  }}
                />
              </Panel>
              <Panel title="Result" icon={SlidersHorizontal}>
                <Choice
                  label="Pages"
                  value={pictures ? "pictures" : "text"}
                  disabled={busy}
                  options={[
                    { value: "text", label: "Keep the text" },
                    { value: "pictures", label: "Turn pages into pictures" },
                  ]}
                  onChange={(next) => {
                    setPictures(next === "pictures");
                    changed();
                  }}
                />
                {pictures && (
                  <Choice
                    label="Sharpness"
                    value={dpi}
                    disabled={busy}
                    options={[
                      { value: 150, label: "150 dpi", hint: "Small file, fine on a screen" },
                      { value: 200, label: "200 dpi", hint: "Good for most uses" },
                      { value: 300, label: "300 dpi", hint: "For printing" },
                    ]}
                    onChange={(next) => {
                      setDpi(next);
                      changed();
                    }}
                  />
                )}
                <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  {pictures ? "Nobody can select, search or edit the text in a normal PDF editor. Links and bookmarks are lost, and the file can get bigger." : "Text can still be selected and searched, and links keep working."}
                </p>
              </Panel>
            </div>
            {found && !found.fields && !found.comments && !pictures && (
              <Note>
                <p>This PDF has no form fields or comments, so it is flat already. You can still turn its pages into pictures.</p>
              </Note>
            )}
            {error && <ErrorNote>{error}</ErrorNote>}
            {busy && pictures && <Waiting text="Drawing the pages…" share={share} />}
            {!result && <MainButton icon={Layers} label="Flatten & download" busy={busy} busyLabel="Flattening…" disabled={!found} onClick={() => void run()} />}
            {result && (
              <Finished message={result.message} onDownload={() => downloadBlob(result.data, result.name)} onReset={reset} resetLabel="Flatten another PDF">
                {(result.notes > 0 || result.signed) && (
                  <Note tone="warning">
                    {result.notes > 0 && <p>{result.notes === 1 ? "1 sticky note" : `${result.notes} sticky notes`}: only the icon is on the page. The text inside a note isn&apos;t visible on paper, so it isn&apos;t in the flat copy either.</p>}
                    {result.signed && <p>This PDF had a digital signature. The flat copy is a changed file, so it no longer counts as signed.</p>}
                  </Note>
                )}
              </Finished>
            )}
          </Workspace>
        )}
      </div>
    </ToolLayout>
  );
}
