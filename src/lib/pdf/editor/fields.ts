/** Form fields that are already in the PDF, and new ones. */
import { degrees, PDFArray, PDFDict, PDFName, PDFString, StandardFonts, TextAlignment } from "pdf-lib";
import type { PDFDocument, PDFFont, PDFTextField } from "pdf-lib";
import type { Box } from "../layout/page-content";
import type { EditItem } from "./objects";
import type { PlacedBox } from "./save";

/* eslint-disable @typescript-eslint/no-explicit-any -- pdf.js is loaded as an untyped global script. */

export type FieldValue = string | boolean;

export interface FormField extends Box {
  /** Unique per box; fields with several boxes share `name`. */
  id: string;
  page: number;
  name: string;
  kind: "text" | "check" | "radio" | "choice";
  /** Value of this box when it is ticked. */
  on: string;
  initial: FieldValue;
  multiline: boolean;
  /** Letters in separate boxes. */
  comb: boolean;
  maxLength: number;
  size: number;
  color: string;
  align: "left" | "center" | "right";
  options: { value: string; label: string }[];
  /** Shown, but not to be filled in. */
  locked: boolean;
}

const textOfValue = (value: unknown): string => (Array.isArray(value) ? value.join(", ") : typeof value === "string" ? value : "");

export async function readFields(pdfPage: any, number: number): Promise<FormField[]> {
  const viewport = pdfPage.getViewport({ scale: 1 });
  const annotations: any[] = await pdfPage.getAnnotations().catch(() => []);
  return annotations.flatMap((a): FormField[] => {
    if (a.subtype !== "Widget" || !a.fieldName || a.hidden || !Array.isArray(a.rect)) return [];
    const kind = a.fieldType === "Tx" ? "text" : a.fieldType === "Ch" ? "choice" : a.checkBox ? "check" : a.radioButton ? "radio" : null;
    if (!kind || a.password) return [];
    const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(a.rect);
    const box = { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
    if (box.width < 2 || box.height < 2) return [];
    const on = String((kind === "radio" ? a.buttonValue : a.exportValue) ?? "Yes");
    const { fontSize = 0, fontColor } = a.defaultAppearanceData ?? {};
    const color = fontColor ? `#${Array.from(fontColor as ArrayLike<number>).map((v) => Number(v).toString(16).padStart(2, "0")).join("")}` : "#000000";
    return [{
      ...box, id: String(a.id), page: number, name: a.fieldName, kind, on,
      initial: kind === "text" || kind === "choice" ? textOfValue(a.fieldValue) : a.fieldValue === on,
      multiline: Boolean(a.multiLine), comb: Boolean(a.comb && a.maxLen), maxLength: Number(a.maxLen) || 0,
      size: fontSize > 0 ? fontSize : Math.min(12, a.multiLine ? 10 : box.height * 0.65), color,
      align: a.textAlignment === 1 ? "center" : a.textAlignment === 2 ? "right" : "left",
      options: (a.options ?? []).map((o: any) => ({ value: String(o.exportValue), label: String(o.displayValue ?? o.exportValue) })), locked: Boolean(a.readOnly),
    }];
  });
}

/** A font that has the letters of `text`. */
class FieldFonts {
  private plain: Promise<PDFFont> | null = null;
  private wide: Promise<PDFFont> | null = null;

  constructor(private readonly doc: PDFDocument) {}

  async for(text: string): Promise<PDFFont> {
    const plain = await (this.plain ??= this.doc.embedFont(StandardFonts.Helvetica));
    const known = new Set(plain.getCharacterSet());
    if ([...text].every((c) => c === "\n" || known.has(c.codePointAt(0)!))) return plain;
    // Complete, so that the field can still be filled in by the next person.
    return (this.wide ??= fetch("/fonts/office-1/IKSans-Regular.ttf")
      .then((r) => r.arrayBuffer())
      .then((bytes) => this.doc.embedFont(bytes)));
  }
}

const N = (name: string) => PDFName.of(name);

/** Ticks or clears the boxes of one field. `value` is the state to switch on, or null. */
function setButtons(widgets: PDFDict[], field: PDFDict, value: string | null) {
  let found = false;
  for (const widget of widgets) {
    const states = widget.lookupMaybe(N("AP"), PDFDict)?.lookup(N("N"));
    const has = value !== null && states instanceof PDFDict && states.keys().some((k) => k.decodeText() === value);
    widget.set(N("AS"), has ? N(value) : N("Off"));
    found ||= has;
  }
  field.set(N("V"), found && value !== null ? N(value) : N("Off"));
}

/** Writes changed values and new fields. Returns the names of fields that could not be filled in. */
export async function writeFields(
  doc: PDFDocument,
  fields: { field: FormField; value: FieldValue }[],
  created: EditItem[],
  place: (page: number, box: Box) => Promise<PlacedBox>
): Promise<string[]> {
  if (!fields.length && !created.length) return [];
  const failed: string[] = [];
  const fonts = new FieldFonts(doc);
  const form = doc.getForm();
  for (const { field, value } of fields) {
    try {
      const target = form.getField(field.name);
      const { acroField } = target as unknown as { acroField: { dict: PDFDict; getWidgets: () => { dict: PDFDict }[] } };
      if (field.kind === "check" || field.kind === "radio") {
        setButtons(acroField.getWidgets().map((w) => w.dict), acroField.dict, value ? field.on : null);
        continue;
      }
      const text = String(value);
      const font = await fonts.for(text);
      if (field.kind === "choice") {
        const choice = target as unknown as { select: (v: string) => void; clear: () => void; updateAppearances: (f: PDFFont) => void };
        if (text) choice.select(text);
        else choice.clear();
        choice.updateAppearances(font);
      } else {
        const input = target as PDFTextField;
        input.setText(field.maxLength ? [...text].slice(0, field.maxLength).join("") : text);
        input.updateAppearances(font);
      }
    } catch {
      failed.push(field.name);
    }
  }
  const taken = new Set(form.getFields().map((f) => f.getName()));
  let n = 1;
  for (const item of created) {
    while (taken.has(`Text ${n}`)) n++;
    const name = `Text ${n}`;
    taken.add(name);
    const { page, rect } = await place(item.page, item);
    const field = form.createTextField(name);
    const text = item.text ?? "";
    const font = await fonts.for(text);
    const turned = ((page.getRotation().angle % 360) + 360) % 360;
    if (text.includes("\n") || item.height > 40) field.enableMultiline();
    field.setText(text || undefined);
    field.setAlignment(TextAlignment.Left);
    // pdf-lib turns the box around its lower left corner.
    const [x1, y1, x2, y2] = rect;
    const corner = turned === 90 ? [x2, y1] : turned === 180 ? [x2, y2] : turned === 270 ? [x1, y2] : [x1, y1];
    const upright = turned % 180 === 0;
    field.addToPage(page, { x: corner[0], y: corner[1], width: upright ? x2 - x1 : y2 - y1, height: upright ? y2 - y1 : x2 - x1, rotate: degrees(turned), font, borderWidth: 0.75 });
    field.setFontSize(Math.max(6, Math.min(12, item.height * 0.62)));
    field.updateAppearances(font);
  }
  return failed;
}

/** Whether the document has a signature that editing would break. */
export function hasSignature(doc: PDFDocument): boolean {
  const fields = doc.catalog.lookupMaybe(N("AcroForm"), PDFDict)?.lookupMaybe(N("Fields"), PDFArray);
  return Boolean(fields?.asArray().some((ref) => {
    const field = doc.context.lookup(ref);
    return field instanceof PDFDict && field.get(N("FT")) === N("Sig") && field.has(N("V")) && !(field.get(N("V")) instanceof PDFString);
  }));
}
