"use client";

import { useCallback, useEffect, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { loadPdfJs, openPdfForEditing, PDFJS_DOC_OPTIONS } from "@/lib/pdf/pdf-utils";

export interface OpenPdf {
  file: File;
  /** What was really opened: the file, or its repaired copy. */
  bytes: Uint8Array;
  pdf: PDFDocumentProxy;
}

/** A PDF opened both for showing and for editing. Close it with `close`. */
export function usePdf() {
  const [open, setOpen] = useState<OpenPdf | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => void open?.pdf.loadingTask.destroy(), [open]);

  const openFile = useCallback(async ([file]: File[]): Promise<OpenPdf | null> => {
    if (!file) return null;
    setOpening(true);
    setError(null);
    try {
      const [pdfjs, { bytes }] = await Promise.all([loadPdfJs(), file.arrayBuffer().then((data) => openPdfForEditing(data, file.name))]);
      const pdf: PDFDocumentProxy = await pdfjs.getDocument({ data: bytes.slice(), ...PDFJS_DOC_OPTIONS }).promise;
      const next = { file, bytes, pdf };
      setOpen(next);
      return next;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "This PDF couldn't be opened.");
      return null;
    } finally {
      setOpening(false);
    }
  }, []);

  const close = useCallback(() => {
    setOpen(null);
    setError(null);
  }, []);

  return { open, opening, error, setError, openFile, close };
}
