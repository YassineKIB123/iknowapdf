import { PDFDict, PDFDocument, PDFName, PDFRef, type PDFField, type PDFPage } from "pdf-lib";
import { rebuildNavigation } from "./pdf-navigation";
import { runQpdf } from "./qpdf";

interface PageSource {
  bytes: Uint8Array;
  doc: PDFDocument;
  indices: number[];
  /** File name, used to group bookmarks when several files are merged. */
  title?: string;
}

const Subtype = PDFName.of("Subtype");
const Widget = PDFName.of("Widget");
const Parent = PDFName.of("Parent");
const Kids = PDFName.of("Kids");
const formError = "The selected pages contain form fields that could not be preserved.";

function widgetOwners(doc: PDFDocument): Map<PDFDict, PDFField> {
  const owners = new Map<PDFDict, PDFField>();
  for (const field of doc.getForm().getFields()) {
    for (const widget of field.acroField.getWidgets()) owners.set(widget.dict, field);
  }
  return owners;
}

function pageWidgets(doc: PDFDocument, page: PDFPage) {
  return (page.node.Annots()?.asArray() ?? []).flatMap((ref) => {
    const dict = doc.context.lookup(ref);
    return ref instanceof PDFRef && dict instanceof PDFDict && dict.get(Subtype) === Widget ? [{ ref, dict }] : [];
  });
}

/**
 * qpdf may clone a field separately for each imported page. Rejoin its live widgets using
 * the field identity in the source document, excluding widgets on pages that were removed.
 */
function restoreFieldGroups(doc: PDFDocument, sources: PageSource[]) {
  const owners = widgetOwners(doc);
  const groups = new Map<PDFField, { field: PDFField; ref: PDFRef; dict: PDFDict }[]>();
  const kept = new Set<PDFField>();
  const outputPages = doc.getPages();
  let position = 0;
  const known = new Map<PDFDocument, Map<PDFDict, PDFField>>();
  for (const source of sources) {
    const originals = known.get(source.doc) ?? widgetOwners(source.doc);
    known.set(source.doc, originals);
    for (const index of source.indices) {
      const sourceWidgets = pageWidgets(source.doc, source.doc.getPage(index));
      const resultWidgets = pageWidgets(doc, outputPages[position++]);
      if (sourceWidgets.length !== resultWidgets.length) throw new Error(formError);
      resultWidgets.forEach((widget, i) => {
        const original = originals.get(sourceWidgets[i].dict);
        const field = owners.get(widget.dict);
        if (!original || !field) throw new Error(formError);
        const group = groups.get(original) ?? [];
        group.push({ ...widget, field });
        groups.set(original, group);
      });
    }
  }

  for (const group of groups.values()) {
    const { field } = group[0];
    if (kept.has(field)) throw new Error(formError);
    kept.add(field);
    if (group.length === 1 && group[0].ref === field.ref) continue;
    if (group.some((widget) => widget.ref === widget.field.ref)) throw new Error(formError);
    field.acroField.dict.set(Kids, doc.context.obj(group.map((widget) => widget.ref)));
    group.forEach((widget) => widget.dict.set(Parent, field.ref));
  }
  const acroForm = doc.catalog.getAcroForm();
  for (const field of new Set(owners.values())) {
    if (!kept.has(field)) acroForm?.removeField(field.acroField);
  }
}

/** Bookmarks and links are extras: a malformed outline must never stop the pages from being saved. */
function addNavigation(output: PDFDocument, sources: PageSource[], fileBookmarks?: boolean) {
  try {
    rebuildNavigation(output, sources, fileBookmarks);
  } catch (err: unknown) {
    console.warn("Bookmarks could not be carried over:", err);
  }
}

export async function selectPdfPages(sources: PageSource[], fileBookmarks?: boolean): Promise<Uint8Array> {
  if (sources.every(({ doc }) => !doc.catalog.getAcroForm())) {
    const output = await PDFDocument.create();
    // All pages of a file in one go: each further call would store its fonts and pictures again.
    const wanted = new Map<PDFDocument, number[]>();
    for (const { doc, indices } of sources) wanted.set(doc, [...(wanted.get(doc) ?? []), ...indices]);
    const copies = new Map<PDFDocument, PDFPage[]>();
    for (const [doc, indices] of wanted) copies.set(doc, await output.copyPages(doc, indices));
    for (const { doc, indices } of sources) copies.get(doc)!.splice(0, indices.length).forEach((page) => output.addPage(page));
    addNavigation(output, sources, fileBookmarks);
    const saved = await output.save({ useObjectStreams: true });
    // Copied links drag their old target pages along as hidden leftovers; qpdf drops them.
    const compact = await runQpdf(["--object-streams=generate", "/in.pdf", "/out.pdf"], saved).catch(() => null);
    return compact?.output && (compact.code === 0 || compact.code === 3) ? compact.output : saved;
  }

  const additionalFiles = new Map<string, Uint8Array>();
  const args = ["/in.pdf", "--pages"];
  const inputs = new Map<PDFDocument, string>([[sources[0].doc, "."]]);
  sources.forEach(({ doc, bytes, indices }, index) => {
    // A file can come back later: its pages may be mixed with those of another one.
    let input = inputs.get(doc);
    if (!input) {
      input = `/in-${index}.pdf`;
      inputs.set(doc, input);
      additionalFiles.set(input, bytes);
    }
    args.push(input, indices.map((page) => page + 1).join(","));
  });
  const selected = await runQpdf([...args, "--", "/out.pdf"], sources[0].bytes, additionalFiles);
  if (!selected.output || (selected.code !== 0 && selected.code !== 3)) throw new Error(formError);
  const output = await PDFDocument.load(selected.output, { updateMetadata: false });
  if (output.getPageCount() !== sources.reduce((count, source) => count + source.indices.length, 0)) throw new Error(formError);
  // XFA is a second copy of the form that only Acrobat reads. It describes the old page order, and
  // without it every reader uses the normal fields kept above.
  output.catalog.getAcroForm()?.dict.delete(PDFName.of("XFA"));
  output.catalog.delete(PDFName.of("NeedsRendering"));
  restoreFieldGroups(output, sources);
  addNavigation(output, sources, fileBookmarks);
  const serialized = await output.save({ useObjectStreams: true, updateFieldAppearances: false });
  const clean = await runQpdf(["/in.pdf", "/out.pdf"], serialized);
  if (!clean.output || (clean.code !== 0 && clean.code !== 3)) throw new Error(formError);
  return clean.output;
}
