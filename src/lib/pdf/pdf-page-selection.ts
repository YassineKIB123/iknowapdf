import { PDFDict, PDFDocument, PDFName, PDFRef, type PDFField, type PDFPage } from "pdf-lib";
import { runQpdf } from "./qpdf";

interface PageSource {
  bytes: ArrayBuffer;
  doc: PDFDocument;
  indices: number[];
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
  for (const source of sources) {
    const originals = widgetOwners(source.doc);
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

export async function selectPdfPages(sources: PageSource[]): Promise<Uint8Array> {
  if (sources.some(({ doc }) => doc.catalog.getAcroForm()?.dict.has(PDFName.of("XFA")))) {
    throw new Error("Page selection cannot preserve XFA forms.");
  }
  if (sources.every(({ doc }) => !doc.catalog.getAcroForm())) {
    const output = await PDFDocument.create();
    for (const { doc, indices } of sources) {
      const pages = await output.copyPages(doc, indices);
      pages.forEach((page) => output.addPage(page));
    }
    return output.save({ useObjectStreams: true });
  }

  const additionalFiles = new Map<string, Uint8Array>();
  const args = ["/in.pdf", "--pages"];
  sources.forEach(({ bytes, indices }, index) => {
    const input = index === 0 ? "." : `/in-${index}.pdf`;
    if (index > 0) additionalFiles.set(input, new Uint8Array(bytes));
    args.push(input, indices.map((page) => page + 1).join(","));
  });
  const selected = await runQpdf([...args, "--", "/out.pdf"], new Uint8Array(sources[0].bytes), additionalFiles);
  if (!selected.output || (selected.code !== 0 && selected.code !== 3)) throw new Error(formError);
  const output = await PDFDocument.load(selected.output, { updateMetadata: false });
  if (output.getPageCount() !== sources.reduce((count, source) => count + source.indices.length, 0)) throw new Error(formError);
  restoreFieldGroups(output, sources);
  const serialized = await output.save({ useObjectStreams: true, updateFieldAppearances: false });
  const clean = await runQpdf(["/in.pdf", "/out.pdf"], serialized);
  if (!clean.output || (clean.code !== 0 && clean.code !== 3)) throw new Error(formError);
  return clean.output;
}
