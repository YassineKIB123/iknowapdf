import { createLayoutHost, el, imagesReady, px } from "./layout-host";
import type { LayoutHost } from "./layout-host";
import { fontStack } from "./fonts";
import { writePdf } from "./pdf-writer";
import type { PageBox } from "./pdf-writer";

const A4: PageBox = { width: 595.28, height: 841.89, margin: { top: 62, right: 62, bottom: 62, left: 62 } };

/** Reads a text file whatever program saved it: UTF-8, UTF-16 or an older Windows encoding. */
export async function readTextFile(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const decode = (label: string) => new TextDecoder(label).decode(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return decode("utf-16le");
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return decode("utf-16be");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Not UTF-8. Mostly non-English letters means Cyrillic or Arabic; a few means accents.
    let high = 0;
    let letters = 0;
    let cyrillic = 0;
    let arabic = 0;
    for (const b of bytes) {
      if (b >= 0xc0) {
        high++;
        if (b === 0xee || b === 0xe5 || b === 0xe8 || b === 0xf2) cyrillic++;
        if (b === 0xc7 || b === 0xe1 || b === 0xed || b === 0xe3) arabic++;
      } else if ((b | 32) >= 97 && (b | 32) <= 122) letters++;
    }
    if (high < (high + letters) * 0.4) return decode("windows-1252");
    return decode(arabic > cyrillic ? "windows-1256" : "windows-1251");
  }
}

function pageBody(host: LayoutHost, page: PageBox): HTMLElement {
  const body = el(host.document, "div", { width: px(page.width - page.margin.left - page.margin.right), position: "relative" });
  host.root.append(body);
  return body;
}

/** Text laid out with spaces, like a table typed by hand, code or an ASCII drawing. */
function isAligned(lines: string[]): boolean {
  const filled = lines.filter((l) => l.trim());
  const gaps = filled.filter((l) => /\S {3,}\S/.test(l) || /^\s*[+|\u2500-\u257f]/.test(l)).length;
  return gaps >= 3 && gaps > filled.length * 0.3;
}

export async function textFileToPdf(file: File): Promise<Uint8Array> {
  const text = (await readTextFile(file)).replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
  const lines = text.replace(/\s+$/, "").split("\n");
  const mono = /\.(json|xml|csv|log)$/i.test(file.name) || isAligned(lines);
  const host = await createLayoutHost();
  try {
    const body = pageBody(host, A4);
    const size = mono ? 9.5 : 11;
    Object.assign(body.style, { fontFamily: fontStack(mono ? "Courier New" : "Arial"), fontSize: px(size), lineHeight: px(size * 1.36), whiteSpace: "pre-wrap", overflowWrap: "anywhere", tabSize: "4" });
    for (const line of lines) {
      const [first, ...rest] = line.split("\f");
      const add = (value: string, newPage: boolean) => {
        const p = el(host.document, "div", { minHeight: "1lh" }, value);
        p.dir = "auto";
        p.dataset.p = "";
        if (newPage) p.dataset.break = "";
        body.append(p);
      };
      add(first, false);
      rest.forEach((part) => add(part, true));
    }
    await host.fonts.prepare(body);
    return await writePdf(host, [{ kind: "flow", page: A4, body }], { title: file.name.replace(/\.[^.]+$/, "") });
  } finally {
    host.dispose();
  }
}

const MARKDOWN_CSS = `
  .md { font-family: ${fontStack("Arial")}; font-size: ${px(10.5)}; line-height: 1.5; overflow-wrap: anywhere; color: #1f2328; }
  .md > * { margin-bottom: ${px(9)}; }
  .md h1, .md h2, .md h3, .md h4, .md h5, .md h6 { font-weight: 700; line-height: 1.25; margin-top: ${px(14)}; color: #111; }
  .md > :first-child { margin-top: 0; }
  .md h1 { font-size: ${px(21)}; padding-bottom: ${px(5)}; border-bottom: ${px(0.75)} solid #d1d9e0; }
  .md h2 { font-size: ${px(16.5)}; padding-bottom: ${px(4)}; border-bottom: ${px(0.75)} solid #d1d9e0; }
  .md h3 { font-size: ${px(13.5)}; } .md h4 { font-size: ${px(11.5)}; } .md h5, .md h6 { font-size: ${px(10.5)}; }
  .md strong, .md b, .md th { font-weight: 700; } .md em, .md i, .md cite { font-style: italic; }
  .md del, .md s { text-decoration: line-through; } .md u, .md ins { text-decoration: underline; }
  .md a { color: #0550ae; text-decoration: underline; }
  .md code, .md kbd, .md samp { font-family: ${fontStack("Courier New")}; font-size: 0.92em; background: #eff1f3; border-radius: ${px(2)}; padding: 0 ${px(2)}; }
  .md pre { font-family: ${fontStack("Courier New")}; font-size: ${px(9.25)}; line-height: 1.4; background: #f6f8fa; border-radius: ${px(4)}; padding: ${px(9)} ${px(11)}; white-space: pre-wrap; tab-size: 4; }
  .md pre code { background: none; padding: 0; font-size: inherit; }
  .md blockquote { border-inline-start: ${px(3)} solid #d1d9e0; padding-inline-start: ${px(11)}; color: #59636e; }
  .md blockquote > *, .md li > *, .md td > * { margin-bottom: ${px(6)}; }
  .md blockquote > :last-child, .md li > :last-child { margin-bottom: 0; }
  .md ul, .md ol { list-style: none; padding-inline-start: ${px(22)}; }
  .md li { position: relative; margin-bottom: ${px(3)}; }
  .md li > .marker { position: absolute; inset-inline-start: ${px(-22)}; width: ${px(16)}; text-align: end; white-space: nowrap; }
  .md table { max-width: 100%; }
  .md th, .md td { border: ${px(0.75)} solid #c4ccd4; padding: ${px(4)} ${px(8)}; }
  .md thead th { background: #f0f3f6; }
  .md hr { border: 0; border-top: ${px(1.25)} solid #d1d9e0; margin: ${px(14)} 0; }
  .md img { max-width: 100%; }
  .md sup, .md sub { font-size: 0.75em; line-height: 0; } .md sup { vertical-align: super; } .md sub { vertical-align: sub; }
`;

export async function markdownToPdf(file: File): Promise<Uint8Array> {
  const source = (await readTextFile(file)).replace(/^\ufeff/, "").replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
  const { marked } = await import("marked");
  const host = await createLayoutHost(MARKDOWN_CSS);
  try {
    const doc = host.document;
    const body = pageBody(host, A4);
    body.className = "md";
    // Parsed in a detached document first, so nothing in the file can run or load.
    const parsed = new DOMParser().parseFromString(marked.parse(source, { async: false, gfm: true }), "text/html");
    parsed.querySelectorAll("script, style, link, meta, iframe, object, embed, video, audio, form, template, svg").forEach((n) => n.remove());
    for (const node of parsed.body.querySelectorAll("*")) for (const { name } of [...node.attributes]) if (/^(on|style$|class$|srcset$)/i.test(name)) node.removeAttribute(name);
    for (const img of parsed.body.querySelectorAll("img")) {
      if (/^data:image\//i.test(img.getAttribute("src") ?? "")) continue;
      // Pictures on the web are not fetched: files are converted without contacting other sites.
      const link = parsed.createElement("a");
      link.textContent = img.getAttribute("alt") || img.getAttribute("src");
      link.setAttribute("href", img.getAttribute("src") ?? "");
      img.replaceWith(link);
    }
    body.append(...[...parsed.body.childNodes].map((n) => doc.adoptNode(n)));
    const slugs = new Map<string, number>();
    for (const node of body.querySelectorAll<HTMLElement>("*")) {
      const tag = node.tagName;
      const name = node.id || node.getAttribute("name");
      if (name) node.dataset.anchor = name;
      if (/^H[1-6]$/.test(tag)) {
        // Same names GitHub gives headings, so links to sections work.
        const slug = (node.textContent ?? "").trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
        const seen = slugs.get(slug) ?? 0;
        slugs.set(slug, seen + 1);
        node.dataset.anchor = [node.dataset.anchor, seen ? `${slug}-${seen}` : slug].filter(Boolean).join("\n");
        node.dataset.heading = tag[1];
        node.dataset.keepNext = "";
      }
      if (/^(H[1-6]|P|PRE|LI|TD|TH|DT|DD)$/.test(tag)) node.dataset.p = "";
      if (/^(H[1-6]|P|LI|TD|TH|BLOCKQUOTE|UL|OL)$/.test(tag)) node.dir = "auto";
      if (tag === "A") node.dataset.href = decodeURIComponentSafe(node.getAttribute("href") ?? "");
    }
    for (const list of body.querySelectorAll<HTMLElement>("ul, ol")) {
      let depth = 0;
      for (let p = list.parentElement; p; p = p.parentElement) if (p.tagName === "UL") depth++;
      let n = Number(list.getAttribute("start") ?? 1);
      for (const item of [...list.children]) {
        if (item.tagName !== "LI") continue;
        const box = item.querySelector<HTMLInputElement>(":scope > input[type=checkbox], :scope > p:first-child > input[type=checkbox]");
        const text = box ? (box.checked ? "\u2611" : "\u2610") : list.tagName === "OL" ? `${n}.` : ["\u2022", "\u25e6", "\u25aa"][Math.min(depth, 2)];
        box?.remove();
        const marker = el(doc, "span", null, text);
        marker.className = "marker";
        item.prepend(marker);
        n++;
      }
    }
    for (const align of body.querySelectorAll<HTMLElement>("td[align], th[align]")) align.style.textAlign = align.getAttribute("align")!;
    await imagesReady(body);
    await host.fonts.prepare(body);
    const title = body.querySelector("h1")?.textContent?.trim() || file.name.replace(/\.[^.]+$/, "");
    return await writePdf(host, [{ kind: "flow", page: A4, body }], { title });
  } finally {
    host.dispose();
  }
}

function decodeURIComponentSafe(url: string): string {
  // "#my%20section" must match the anchor name; other links are kept as written.
  if (!url.startsWith("#")) return url;
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}
