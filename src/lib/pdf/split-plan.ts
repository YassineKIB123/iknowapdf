/** Where to cut a PDF: at its bookmarks, or so that every part stays under a size. */
import { PDFArray, PDFDict, PDFName, PDFRawStream, PDFRef, PDFStream } from "pdf-lib";
import type { PDFDocument, PDFObject } from "pdf-lib";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { selectPdfPages } from "./pdf-page-selection";
import { ensureUnlockedPdf, openPdfForEditing } from "./pdf-utils";

export interface Chapter {
  title: string;
  /** 0-based page indices. */
  pages: number[];
}

/** One chapter for each bookmark of the first level. Pages before the first one are a chapter without a title. */
export async function readChapters(pdf: PDFDocumentProxy): Promise<Chapter[]> {
  let level = (await pdf.getOutline()) ?? [];
  // A single bookmark with the document's name, and the real ones below it.
  while (level.length === 1 && level[0].items.length) level = level[0].items;
  const starts: { title: string; page: number }[] = [];
  for (const { title, dest } of level) {
    try {
      const target = typeof dest === "string" ? await pdf.getDestination(dest) : dest;
      const page = target && (typeof target[0] === "object" ? await pdf.getPageIndex(target[0]) : Number(target[0]));
      if (typeof page === "number" && page >= 0 && page < pdf.numPages) starts.push({ title: title.replace(/\s+/g, " ").trim(), page });
    } catch {
      // A bookmark that leads nowhere.
    }
  }
  starts.sort((a, b) => a.page - b.page);
  const chapters: Chapter[] = [];
  const upTo = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
  if (starts.length && starts[0].page > 0) chapters.push({ title: "", pages: upTo(0, starts[0].page) });
  starts.forEach(({ title, page }, i) => {
    const next = starts[i + 1]?.page ?? pdf.numPages;
    // Two bookmarks on one page: the part belongs to both, the first one names it.
    if (next > page) chapters.push({ title: starts.find((start) => start.page === page)?.title || title, pages: upTo(page, next) });
  });
  return chapters;
}

/** The objects each page needs, with their sizes in the file. Fonts and pictures that pages share count once per part. */
function weighPages(doc: PDFDocument): Map<string, number>[] {
  const { context } = doc;
  const pages = doc.getPages();
  const pageRefs = new Set(pages.map((page) => page.ref.tag));
  const skipped = new Set(["Parent", "P", "Popup", "Dest", "A", "StructParents"].map((key) => PDFName.of(key)));
  return pages.map((page) => {
    const found = new Map<string, number>();
    const visit = (object: PDFObject | undefined) => {
      if (object instanceof PDFRef) {
        if (found.has(object.tag) || pageRefs.has(object.tag)) return;
        const target = context.lookup(object);
        found.set(object.tag, target instanceof PDFRawStream ? target.contents.length + 120 : 60);
        visit(target);
      } else if (object instanceof PDFStream) visit(object.dict);
      else if (object instanceof PDFDict) {
        for (const [key, value] of object.entries()) if (!skipped.has(key)) visit(value);
      } else if (object instanceof PDFArray) object.asArray().forEach(visit);
    };
    visit(page.node);
    return found;
  });
}

export interface SizedParts {
  parts: { pages: number[]; bytes: Uint8Array }[];
  /** 0-based pages that are over the limit on their own. */
  tooLarge: number[];
}

/** As few parts as possible, in page order, each one under `limit` bytes. */
export async function splitBySize(file: File, limit: number, onProgress?: (page: number, total: number) => void): Promise<SizedParts> {
  const { doc, bytes } = await openPdfForEditing(await (await ensureUnlockedPdf(file)).arrayBuffer(), file.name);
  const weights = weighPages(doc);
  const total = weights.length;
  const parts: SizedParts["parts"] = [];
  const tooLarge: number[] = [];
  const build = (from: number, to: number) => {
    const indices = Array.from({ length: to - from }, (_, i) => from + i);
    return selectPdfPages([{ bytes, doc, indices }]);
  };
  /** How much smaller or larger the real parts come out than the estimate. */
  let factor = 1;
  for (let from = 0; from < total; ) {
    onProgress?.(from + 1, total);
    // Estimated size of the part with 1, 2, 3… pages, until it is clearly too much.
    const seen = new Set<string>();
    const sizes: number[] = [];
    let size = 800;
    for (let page = from; page < total && (sizes.length < 2 || size * factor <= limit * 1.5); page++) {
      for (const [tag, weight] of weights[page]) {
        if (seen.has(tag)) continue;
        seen.add(tag);
        size += weight;
      }
      sizes.push(size);
    }
    const guess = () => sizes.filter((estimate) => estimate * factor <= limit * 0.995).length;
    let fits = 0;
    let part: Uint8Array | null = null;
    let tooMany = sizes.length + 1;
    let count = Math.max(1, guess());
    for (let tries = 0; ; tries++) {
      const made = await build(from, from + count);
      factor = made.length / sizes[count - 1];
      if (made.length <= limit || count === 1) {
        fits = count;
        part = made;
        if (made.length > limit) tooLarge.push(from);
        if (made.length > limit * 0.93 || tries >= 3) break;
      } else tooMany = count;
      if (tooMany - fits <= 1) break;
      count = Math.max(fits + 1, Math.min(tooMany - 1, guess()));
      // The guess can't be trusted twice: from then on the range is halved.
      if (tries > 1) count = Math.max(fits + 1, (fits + tooMany) >> 1);
    }
    parts.push({ pages: Array.from({ length: fits }, (_, i) => from + i), bytes: part! });
    from += fits;
  }
  return { parts, tooLarge };
}
