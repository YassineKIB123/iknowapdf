/** Adds content to a page without touching what the page has already. */
import { PDFArray, PDFDict, PDFName } from "pdf-lib";
import type { PDFDocument, PDFPage, PDFRef } from "pdf-lib";
import { getPageContent, IDENTITY, multiply, parseContentStream, type Matrix } from "./content-stream";
import { readPageSource } from "./editor/page-source";
import { StreamEdits } from "./editor/take-out";
import { visualToPagePoint } from "./pdf-utils";

/** From the page as it is shown (origin bottom left, y up) to the page's own coordinates. */
export function visualMatrix(page: PDFPage): Matrix {
  const zero = visualToPagePoint(page, 0, 0);
  const right = visualToPagePoint(page, 1, 0);
  const up = visualToPagePoint(page, 0, 1);
  return [right.x - zero.x, right.y - zero.y, up.x - zero.x, up.y - zero.y, zero.x, zero.y];
}

const written = (matrix: readonly number[]) => matrix.map((v) => String(Math.round(v * 1e6) / 1e6)).join(" ");

/**
 * Runs `operators` after the page's own, in the coordinates that `matrix` gives.
 * `objects` are what they use: `operators` gets the names those have on this page.
 */
function addContent(doc: PDFDocument, page: PDFPage, kind: "XObject" | "Font", objects: PDFRef[], operators: (names: string[]) => string, matrix: Matrix) {
  const { context } = doc;
  // Whatever state the page's own content leaves behind must not reach what is added.
  let open = 0;
  let inText = false;
  let extraEnds = false;
  for (const { op } of parseContentStream(getPageContent(page))) {
    if (op === "q") open++;
    else if (op === "Q") {
      if (open) open--;
      else extraEnds = true;
    } else if (op === "BT") inText = true;
    else if (op === "ET") inText = false;
  }
  if (extraEnds) {
    // Readers skip a "Q" too many. Inside the "q" added here it would count, so those come out first.
    const names = objects.map((_, i) => `F${i + 1}`);
    const list = context.obj(Object.fromEntries(objects.map((object, i) => [names[i], object])));
    const box = [-20000, -20000, 20000, 20000];
    const form = context.register(context.flateStream(operators(names), { Type: "XObject", Subtype: "Form", BBox: box, Resources: { [kind]: list } }));
    new StreamEdits(doc, page, readPageSource(doc, page, IDENTITY), new Set()).apply([{ form, matrix }]);
    return;
  }

  const resources = (page.node.Resources()?.clone(context) ?? context.obj({})) as PDFDict;
  const known = resources.lookupMaybe(PDFName.of(kind), PDFDict);
  const own = (known?.clone(context) ?? context.obj({})) as PDFDict;
  let n = 1;
  const names = objects.map((object) => {
    while (own.has(PDFName.of(`IK${n}`))) n++;
    own.set(PDFName.of(`IK${n}`), object);
    return `IK${n}`;
  });
  resources.set(PDFName.of(kind), own);
  page.node.set(PDFName.of("Resources"), resources);

  const contents = page.node.get(PDFName.of("Contents"));
  const streams = page.node.Contents();
  const parts = streams instanceof PDFArray ? streams.asArray() : contents ? [contents] : [];
  const head = context.register(context.flateStream("q\n"));
  const tail = context.register(context.flateStream(`\n${inText ? "ET " : ""}${"Q ".repeat(open + 1)}\nq ${written(matrix)} cm ${operators(names)} Q\n`));
  page.node.set(PDFName.of("Contents"), context.obj([head, ...parts, tail]));
}

/** Draws the form with its origin at (x, y) of the page as it is shown. */
export const drawOver = (doc: PDFDocument, page: PDFPage, form: PDFRef, x: number, y: number) =>
  addContent(doc, page, "XObject", [form], ([name]) => `/${name} Do`, multiply([1, 0, 0, 1, x, y], visualMatrix(page)));

/** Draws forms in the page's own coordinates. */
export const placeForms = (doc: PDFDocument, page: PDFPage, forms: { form: PDFRef; matrix: Matrix }[]) =>
  addContent(doc, page, "XObject", forms.map((f) => f.form), (names) => names.map((name, i) => `q ${written(forms[i].matrix)} cm /${name} Do Q`).join("\n"), IDENTITY);

/** Writes text in one font. `operators` go between BT and ET, in points from the bottom left of the page as it is shown. */
export const writeOver = (doc: PDFDocument, page: PDFPage, font: PDFRef, operators: (name: string) => string) =>
  addContent(doc, page, "Font", [font], ([name]) => `BT\n${operators(name)}\nET`, visualMatrix(page));
