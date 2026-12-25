import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNull, PDFNumber, PDFRef, PDFString } from "pdf-lib";
import type { PDFDocument, PDFObject } from "pdf-lib";

/**
 * Copying pages into another PDF loses its bookmarks and leaves internal links pointing at pages
 * that are no longer there. These helpers rebuild both from the source documents.
 */

export interface NavigationSource {
  doc: PDFDocument;
  /** Source page indices, in the order they were added to the output. */
  indices: number[];
  /** Used as the parent bookmark when several files are merged. */
  title?: string;
}

const key = (name: string) => PDFName.of(name);
const textOf = (value: PDFObject | undefined) =>
  value instanceof PDFString || value instanceof PDFHexString || value instanceof PDFName ? value.decodeText() : undefined;

function namedDestinations(doc: PDFDocument): Map<string, PDFObject> {
  const found = new Map<string, PDFObject>();
  const old = doc.catalog.lookup(key("Dests"));
  if (old instanceof PDFDict) for (const [name, value] of old.entries()) found.set(name.decodeText(), value);
  const names = doc.catalog.lookup(key("Names"));
  const visited = new Set<PDFObject>();
  const walk = (node: PDFObject | undefined) => {
    if (!(node instanceof PDFDict) || visited.has(node)) return;
    visited.add(node);
    const pairs = node.lookup(key("Names"));
    if (pairs instanceof PDFArray) {
      for (let i = 0; i + 1 < pairs.size(); i += 2) {
        const name = textOf(pairs.lookup(i));
        if (name !== undefined) found.set(name, pairs.get(i + 1));
      }
    }
    const kids = node.lookup(key("Kids"));
    if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i++) walk(kids.lookup(i));
  };
  if (names instanceof PDFDict) walk(names.lookup(key("Dests")));
  return found;
}

interface Target {
  pageIndex: number;
  /** Everything after the page reference: the fit mode and its numbers. */
  view: PDFObject[];
}

function makeResolver(doc: PDFDocument) {
  const names = namedDestinations(doc);
  const pageIndex = new Map(doc.getPages().map((page, index) => [page.ref.tag, index]));
  const resolve = (value: PDFObject | undefined, depth = 0): Target | null => {
    const object = value instanceof PDFRef ? doc.context.lookup(value) : value;
    if (!object || depth > 4) return null;
    if (object instanceof PDFDict) return resolve(object.get(key("D")), depth + 1);
    if (object instanceof PDFArray) {
      const first = object.size() > 0 ? object.get(0) : undefined;
      const index = first instanceof PDFRef ? pageIndex.get(first.tag) : first instanceof PDFNumber ? first.asNumber() : undefined;
      if (index === undefined) return null;
      const view = object.asArray().slice(1).map((v) => (v instanceof PDFRef ? doc.context.lookup(v) ?? PDFNull : v));
      return { pageIndex: index, view: view.length > 0 ? view : [key("Fit")] };
    }
    const name = textOf(object);
    return name !== undefined ? resolve(names.get(name), depth + 1) : null;
  };
  /** Destination of a link or bookmark; undefined when it doesn't point inside this document. */
  return (dict: PDFDict): Target | null | undefined => {
    if (dict.has(key("Dest"))) return resolve(dict.get(key("Dest")));
    const action = dict.lookup(key("A"));
    if (action instanceof PDFDict && action.lookup(key("S")) === key("GoTo")) return resolve(action.get(key("D")));
    return undefined;
  };
}

interface Bookmark {
  title: PDFObject;
  dest?: PDFArray;
  action?: PDFObject;
  children: Bookmark[];
}

/**
 * Call after the pages are in `output`, in source order. Safe on any input: failures leave the pages as they are.
 * `fileBookmarks`: true gives every file its own bookmark, false none; without it only files that come with bookmarks get them.
 */
export function rebuildNavigation(output: PDFDocument, sources: NavigationSource[], fileBookmarks?: boolean) {
  const pages = output.getPages();
  const roots: Bookmark[][] = [];
  // Where the pages of each file ended up. A file can come back later, after pages of another one.
  const places = new Map<PDFDocument, Map<number, number>>();
  let offset = 0;
  for (const { doc, indices } of sources) {
    const known = places.get(doc) ?? new Map<number, number>();
    places.set(doc, known);
    indices.forEach((index, i) => {
      if (!known.has(index)) known.set(index, offset + i);
    });
    offset += indices.length;
  }

  offset = 0;
  const outlined = new Set<PDFDocument>();
  for (const { doc, indices } of sources) {
    const targetOf = makeResolver(doc);
    const destination = (target: Target): PDFArray | undefined => {
      const at = places.get(doc)!.get(target.pageIndex);
      return at === undefined ? undefined : output.context.obj([pages[at].ref, ...target.view.map((v) => v.clone(output.context))]) as PDFArray;
    };

    indices.forEach((index, i) => {
      const from = doc.getPage(index).node.Annots();
      const to = pages[offset + i].node.Annots();
      if (!from || !to || from.size() !== to.size()) return;
      for (let k = to.size() - 1; k >= 0; k--) {
        const original = from.lookup(k);
        const copy = to.lookup(k);
        if (!(original instanceof PDFDict) || !(copy instanceof PDFDict) || original.lookup(key("Subtype")) !== key("Link")) continue;
        const target = targetOf(original);
        if (target === undefined) continue;
        const dest = target && destination(target);
        if (!dest) {
          to.remove(k); // the page it pointed to isn't in this file
          continue;
        }
        copy.delete(key("A"));
        copy.set(key("Dest"), dest);
      }
    });

    const seen = new Set<PDFObject>();
    const readLevel = (first: PDFObject | undefined, depth: number): Bookmark[] => {
      const list: Bookmark[] = [];
      for (let item = first; item instanceof PDFDict && !seen.has(item) && depth < 12; item = item.lookup(key("Next"))) {
        seen.add(item);
        const children = readLevel(item.lookup(key("First")), depth + 1);
        const target = targetOf(item);
        const dest = target ? destination(target) : undefined;
        const uri = item.lookup(key("A"));
        const action =
          target === undefined && uri instanceof PDFDict && uri.lookup(key("S")) === key("URI") && uri.lookup(key("URI")) instanceof PDFString
            ? output.context.obj({ S: "URI", URI: uri.lookup(key("URI"))!.clone(output.context) })
            : undefined;
        const title = item.lookup(key("Title"));
        if (title && (dest || action || children.length > 0)) {
          list.push({ title: title.clone(output.context), dest: dest ?? children[0]?.dest, action, children });
        }
      }
      return list;
    };
    const outlines = outlined.has(doc) ? undefined : doc.catalog.lookup(key("Outlines"));
    outlined.add(doc);
    roots.push(outlines instanceof PDFDict ? readLevel(outlines.lookup(key("First")), 0) : []);
    offset += indices.length;
  }

  for (const name of ["Outlines", "Dests"]) output.catalog.delete(key(name));
  const grouped = sources.length > 1 && fileBookmarks !== false;
  if (roots.every((level) => level.length === 0) && !(grouped && fileBookmarks)) return;

  let tree = roots.flat();
  if (grouped) {
    let start = 0;
    tree = sources.map(({ title, indices }, i) => {
      const dest = output.context.obj([pages[start].ref, "Fit"]) as PDFArray;
      start += indices.length;
      return { title: PDFHexString.fromText(title ?? `File ${i + 1}`), dest, children: roots[i] };
    });
  }

  const write = (items: Bookmark[], parent: PDFRef): { first: PDFRef; last: PDFRef } => {
    const refs = items.map(() => output.context.nextRef());
    items.forEach((item, i) => {
      const dict = output.context.obj({ Parent: parent }) as PDFDict;
      dict.set(key("Title"), item.title);
      if (item.dest) dict.set(key("Dest"), item.dest);
      if (item.action) dict.set(key("A"), item.action);
      if (i > 0) dict.set(key("Prev"), refs[i - 1]);
      if (i < refs.length - 1) dict.set(key("Next"), refs[i + 1]);
      if (item.children.length > 0) {
        const { first, last } = write(item.children, refs[i]);
        dict.set(key("First"), first);
        dict.set(key("Last"), last);
        dict.set(key("Count"), PDFNumber.of(-item.children.length)); // negative: closed
      }
      output.context.assign(refs[i], dict);
    });
    return { first: refs[0], last: refs[refs.length - 1] };
  };
  const rootRef = output.context.nextRef();
  const { first, last } = write(tree, rootRef);
  output.context.assign(rootRef, output.context.obj({ Type: "Outlines", First: first, Last: last, Count: tree.length }));
  output.catalog.set(key("Outlines"), rootRef);
}
