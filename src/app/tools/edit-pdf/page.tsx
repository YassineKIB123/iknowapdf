"use client";

import React, { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { ToolLayout } from "@/components/tools/ToolLayout";
import { PdfEditor } from "@/components/tools/editor/PdfEditor";
import { useLanguage } from "@/context/LanguageContext";
import { EditorSession } from "@/lib/pdf/editor/session";
import { PdfPasswordRequiredError } from "@/lib/pdf/pdf-utils";

export default function EditPdfPage() {
  const { t } = useLanguage();
  const labels = t.toolUi.edit;
  const [session, setSession] = useState<EditorSession | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => session?.close(), [session]);

  const open = async ([file]: File[]) => {
    if (!file) return;
    setError(null);
    setOpening(true);
    try {
      setSession(await EditorSession.open(file));
    } catch (reason) {
      setError(reason instanceof PdfPasswordRequiredError ? labels.needsPassword : labels.openFailed);
    } finally {
      setOpening(false);
    }
  };

  return (
    <ToolLayout toolId="edit"
      title="Online PDF Editor"
      description="Click any line of text in your PDF and type to change it. Add text, links, images, signatures, highlights and shapes, fill in forms, or white out what shouldn't be there."
      faqs={[
        {
          question: "Why does edited text match the rest of the page?",
          answer:
            "The editor writes with the font that is inside your PDF, in the same size, color and position. PDFs often contain only the letters they use, so a letter that is missing comes from a font with the same or a very similar look.",
        },
        {
          question: "How do I edit existing text vs adding new text?",
          answer:
            "With the Text tool, click a line of text and type. Click an empty spot on the page to add new text there. Changes stay real text: you can select, copy and search it in the saved PDF.",
        },
        {
          question: "Does whiteout really remove what is under it?",
          answer:
            "Yes. Text, lines and parts of pictures under a whiteout box are taken out of the page, not just covered. In the rare case where something can only be covered, the editor tells you after saving.",
        },
        {
          question: "Can I edit a scanned PDF?",
          answer:
            "A scan is a picture of a page, so its text can't be changed directly. You can white out a part and type over it. To get the text out of a scan, use the Image to Text (OCR) tool.",
        },
        {
          question: "Can I sign, highlight, fill in forms or insert images?",
          answer:
            "Yes. The toolbar has tools for text, links, forms, images, signatures, whiteout, annotations and shapes. Form fields that are already in the PDF can be filled in on the page. Click Apply changes to save the new file.",
        },
      ]}
    >
      {session ? (
        <PdfEditor session={session} onClose={() => setSession(null)} />
      ) : (
        <div className="space-y-3">
          {opening ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white py-20 text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
              <Loader2 className="h-5 w-5 animate-spin text-sky-600" />
              {labels.opening}
            </div>
          ) : (
            <FileDropzone accept="application/pdf,.pdf" multiple={false} onFilesSelected={open} />
          )}
          {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">{error}</p>}
        </div>
      )}
    </ToolLayout>
  );
}
