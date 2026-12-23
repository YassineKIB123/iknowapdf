import { DocumentFonts, fontStack } from "./fonts";

/**
 * Layout pixels per point. Browsers round font metrics to whole pixels; laying out four times
 * larger keeps those errors too small to see.
 */
export const PX = 4;
export const px = (points: number) => `${Math.round(points * PX * 1000) / 1000}px`;

/** An off-screen document that lays out converted files without touching the page's own styles. */
export interface LayoutHost {
  document: Document;
  root: HTMLElement;
  fonts: DocumentFonts;
  dispose: () => void;
}

export async function createLayoutHost(css = ""): Promise<LayoutHost> {
  const frame = document.createElement("iframe");
  // No scripts: file contents (Markdown, HTML in documents) must never run here.
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  Object.assign(frame.style, { position: "fixed", left: "-30000px", top: "0", width: "20000px", height: "4000px", border: "0" });
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write(`<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src blob: data:; style-src 'unsafe-inline'; font-src blob: data:"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html { font-synthesis: none; text-rendering: geometricPrecision; -webkit-text-size-adjust: none; text-size-adjust: none; }
    body { width: max-content; font-family: ${fontStack("Arial")}; font-size: ${px(11)}; color: #000; background: #fff; }
    table { border-collapse: collapse; border-spacing: 0; }
    td, th { text-align: start; font-weight: inherit; vertical-align: top; }
    img { display: inline-block; max-width: none; }
    ${css}
  </style></head><body></body></html>`);
  doc.close();
  return { document: doc, root: doc.body, fonts: new DocumentFonts(doc), dispose: () => frame.remove() };
}

/** Tiny DOM builder: el(doc, "p", { color: "red" }, "text", child). */
export function el(doc: Document, tag: string, style?: Partial<CSSStyleDeclaration> | null, ...children: (Node | string | null | undefined | false)[]): HTMLElement {
  const node = doc.createElement(tag);
  if (style) for (const [key, value] of Object.entries(style)) if (value !== undefined && value !== null && value !== "") (node.style as unknown as Record<string, string>)[key] = String(value);
  for (const child of children) if (child) node.append(child);
  return node;
}

/** Waits until every image has its size, so the layout is final. Broken images are hidden. */
export async function imagesReady(root: ParentNode): Promise<void> {
  await Promise.all(
    [...root.querySelectorAll("img")].map((img) =>
      img.decode().catch(() => {
        if (!img.naturalWidth) img.style.visibility = "hidden";
      })
    )
  );
}
