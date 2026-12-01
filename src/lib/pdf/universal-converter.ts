// pdf-lib and JSZip are heavy; load them only when a conversion actually runs.
const loadPdfLib = () => import("pdf-lib");
const loadJSZip = async () => (await import("jszip")).default;
import { loadPdfJs } from "./pdf-utils";
import { buildParagraphs, documentBodySize, readPdfText, type ReadPdfProgress } from "./pdf-text";
import { createWordDocument, findTables } from "./pdf-to-word";
import type { OcrLanguage } from "@/lib/ocr/ocr";
import type { PDFDocument as PdfDocument } from "pdf-lib";

declare global {
  interface Window {
    pdfjsLib?: any;
    XLSX?: any;
    mammoth?: any;
    docx?: any;
    PptxGenJS?: any;
  }
}

async function ensureLibrary(url: string, globalKey: string): Promise<any> {
  if (typeof window === "undefined") return null;
  if ((window as any)[globalKey]) return (window as any)[globalKey];

  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${url}"]`);
    if (existing) {
      if ((window as any)[globalKey]) {
        resolve((window as any)[globalKey]);
        return;
      }
      existing.remove();
    }

    const script = document.createElement("script");
    script.src = url;
    script.async = true;
    script.crossOrigin = "anonymous";
    script.onload = () => resolve((window as any)[globalKey]);
    script.onerror = (err) => {
      script.remove();
      reject(err);
    };
    document.body.appendChild(script);
  });
}

// Characters above U+00FF that the built-in PDF fonts (WinAnsi encoding) can still draw:
// curly quotes, dashes, bullet, ellipsis, euro, trademark and a few accented letters.
const WINANSI_EXTRA =
  "\u20AC\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u017D\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u017E\u0178";

function hasNonWinAnsiCharacters(text: string): boolean {
  for (const ch of text) {
    if (ch.charCodeAt(0) > 0xff && !WINANSI_EXTRA.includes(ch)) return true;
  }
  return false;
}

/** Shortens `text` with "..." so it fits in `maxWidth` at the given font size. */
function fitTextToWidth(
  font: { widthOfTextAtSize: (t: string, s: number) => number },
  text: string,
  size: number,
  maxWidth: number
): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && font.widthOfTextAtSize(out + "...", size) > maxWidth) {
    out = out.slice(0, -1);
  }
  return out.trimEnd() + "...";
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&");
}

function sanitizeWinAnsiText(text: string): string {
  return text
    .replace(/\t/g, "    ")
    .replace(/[\x00-\x1F\x7F-\x9F]/g, " ");
}

function loadOfficeImage(dataUrl: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = dataUrl;
  return image.decode().then(() => image);
}

async function embedOfficeImage(pdf: PdfDocument, url: string) {
  if (/^data:image\/(?:png|jpe?g);base64,/i.test(url)) {
    return /^data:image\/png/i.test(url) ? pdf.embedPng(url) : pdf.embedJpg(url);
  }
  const image = await loadOfficeImage(url);
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 2200 / Math.max(image.naturalWidth, image.naturalHeight));
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The browser could not decode an embedded image.");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  try {
    return await pdf.embedPng(canvas.toDataURL("image/png"));
  } finally {
    canvas.width = canvas.height = 0;
  }
}

async function unicodeTextToPDFViaCanvas(title: string, rawText: string, images?: ReadonlyMap<string, string>): Promise<Uint8Array> {
  const { PDFDocument, PageSizes } = await loadPdfLib();
  const pdfDoc = await PDFDocument.create();
  const A4_W = PageSizes.A4[0];
  const A4_H = PageSizes.A4[1];
  const SCALE = 2;
  const canvasW = Math.round(A4_W * SCALE);
  const canvasH = Math.round(A4_H * SCALE);
  const margin = 45 * SCALE;
  const maxLineW = canvasW - margin * 2;
  const lineHeight = 18 * SCALE;

  const isRTL = /[\u0600-\u06FF]/.test(rawText);

  const measureCanvas = document.createElement("canvas");
  const mCtx = measureCanvas.getContext("2d");
  if (!mCtx) throw new Error("Canvas context unavailable for Unicode text rendering.");

  const bodyFont = `${11 * SCALE}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  const boldFont = `bold ${13 * SCALE}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;

  const rawLines = rawText.split(/\r?\n/);
  const wrappedLines: { text: string; isHeader: boolean }[] = [];

  for (const rawLine of rawLines) {
    if (images?.has(rawLine)) {
      wrappedLines.push({ text: rawLine, isHeader: false });
      continue;
    }
    if (rawLine.trim() === "") {
      wrappedLines.push({ text: "", isHeader: false });
      continue;
    }
    const isHeader = rawLine.startsWith("# ") || rawLine.startsWith("## ");
    const cleanLine = rawLine.replace(/^#+\s*/, "");
    mCtx.font = isHeader ? boldFont : bodyFont;

    const words = cleanLine.split(" ");
    let currentLine = "";

    for (const word of words) {
      const testLine = currentLine ? `${currentLine} ${word}` : word;
      if (mCtx.measureText(testLine).width <= maxLineW) {
        currentLine = testLine;
      } else {
        if (currentLine) wrappedLines.push({ text: currentLine, isHeader });
        currentLine = word;
      }
    }
    if (currentLine) {
      wrappedLines.push({ text: currentLine, isHeader });
    }
  }

  let lineCursor = 0;
  let pageIndex = 0;
  const pageCanvas = document.createElement("canvas");
  pageCanvas.width = canvasW;
  pageCanvas.height = canvasH;
  const ctx = pageCanvas.getContext("2d")!;

  while (lineCursor < wrappedLines.length || pageIndex === 0) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvasW, canvasH);
    ctx.direction = isRTL ? "rtl" : "ltr";
    ctx.textAlign = isRTL ? "right" : "left";
    const textX = isRTL ? canvasW - margin : margin;

    let y = margin + 20 * SCALE;

    if (pageIndex === 0 && title) {
      ctx.font = `bold ${16 * SCALE}px system-ui, sans-serif`;
      ctx.fillStyle = "#0f172a";
      ctx.fillText(title, textX, y);
      y += 28 * SCALE;
    }

    while (lineCursor < wrappedLines.length && y < canvasH - margin) {
      const item = wrappedLines[lineCursor];
      const imageUrl = images?.get(item.text);
      if (imageUrl) {
        const image = await loadOfficeImage(imageUrl).catch(() => null);
        if (!image) {
          ctx.font = bodyFont;
          ctx.fillStyle = "#1e293b";
          ctx.fillText("[Embedded image could not be rendered]", textX, y);
          y += lineHeight;
          lineCursor++;
          continue;
        }
        const availableHeight = canvasH - margin - y;
        const scale = Math.min(SCALE * 0.75, maxLineW / image.naturalWidth, (canvasH - margin * 2 - 30 * SCALE) / image.naturalHeight);
        if (image.naturalHeight * scale > availableHeight && y > margin + 30 * SCALE) break;
        const w = image.naturalWidth * scale;
        const h = image.naturalHeight * scale;
        ctx.drawImage(image, isRTL ? canvasW - margin - w : margin, y, w, h);
        y += h + lineHeight;
        lineCursor++;
        continue;
      }
      if (item.text.trim() !== "") {
        ctx.font = item.isHeader ? boldFont : bodyFont;
        ctx.fillStyle = item.isHeader ? "#0f172a" : "#1e293b";
        ctx.fillText(item.text, textX, y);
      }
      y += lineHeight;
      lineCursor++;
    }

    const blob = await new Promise<Blob | null>((res) =>
      pageCanvas.toBlob((b) => res(b), "image/jpeg", 0.92)
    );
    if (blob) {
      const bytes = await blob.arrayBuffer();
      const jpg = await pdfDoc.embedJpg(bytes);
      const page = pdfDoc.addPage(PageSizes.A4);
      page.drawImage(jpg, { x: 0, y: 0, width: A4_W, height: A4_H });
    }
    pageIndex++;
  }

  pageCanvas.width = 0;
  pageCanvas.height = 0;
  return await pdfDoc.save({ useObjectStreams: true });
}

// ==========================================
// 1. CONVERT TO PDF
// ==========================================

export async function textToPDF(
  file: File,
  options: { showTitle?: boolean; images?: ReadonlyMap<string, string> } = {}
): Promise<Uint8Array> {
  const text = await file.text();
  const cleanTitle = options.showTitle === false ? "" : file.name.replace(/\.[^/.]+$/, "");
  const safeTitle = sanitizeWinAnsiText(cleanTitle);

  if (hasNonWinAnsiCharacters(text) || hasNonWinAnsiCharacters(cleanTitle)) {
    return await unicodeTextToPDFViaCanvas(cleanTitle, text, options.images);
  }

  const { PDFDocument, rgb, StandardFonts, PageSizes } = await loadPdfLib();
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const fontSize = 10.5;
  const lineHeight = 15;
  const margin = 45;
  const pageWidth = PageSizes.A4[0];
  const pageHeight = PageSizes.A4[1];
  const maxLineWidth = pageWidth - margin * 2;

  const rawLines = text.split(/\r?\n/);
  const wrappedLines: { text: string; isHeader: boolean }[] = [];

  for (const rawLine of rawLines) {
    if (options.images?.has(rawLine)) {
      wrappedLines.push({ text: rawLine, isHeader: false });
      continue;
    }
    if (rawLine.trim() === "") {
      wrappedLines.push({ text: "", isHeader: false });
      continue;
    }

    const isHeader = rawLine.startsWith("# ") || rawLine.startsWith("## ");
    const activeFont = isHeader ? boldFont : font;
    const activeSize = isHeader ? fontSize + 2 : fontSize;
    const cleanLine = sanitizeWinAnsiText(rawLine.replace(/^#+\s*/, ""));
    const words = cleanLine.split(" ");
    let currentLine = "";

    for (const word of words) {
      const testLine = currentLine ? `${currentLine} ${word}` : word;
      const testWidth = activeFont.widthOfTextAtSize(testLine, activeSize);

      if (testWidth <= maxLineWidth) {
        currentLine = testLine;
      } else {
        if (currentLine) wrappedLines.push({ text: currentLine, isHeader });
        // Break single overlong tokens (such as long URLs) so they don't overflow right margin
        if (activeFont.widthOfTextAtSize(word, activeSize) > maxLineWidth) {
          let chunk = "";
          for (const ch of word) {
            if (activeFont.widthOfTextAtSize(chunk + ch, activeSize) <= maxLineWidth) {
              chunk += ch;
            } else {
              if (chunk) wrappedLines.push({ text: chunk, isHeader });
              chunk = ch;
            }
          }
          currentLine = chunk;
        } else {
          currentLine = word;
        }
      }
    }
    if (currentLine) {
      wrappedLines.push({ text: currentLine, isHeader });
    }
  }

  let currentPage = pdfDoc.addPage(PageSizes.A4);
  let y = pageHeight - margin;

  if (safeTitle) {
    currentPage.drawText(safeTitle, {
      x: margin,
      y,
      size: 16,
      font: boldFont,
      color: rgb(0.1, 0.1, 0.1),
    });
    y -= 28;
  }

  for (const line of wrappedLines) {
    if (y < margin + lineHeight) {
      currentPage = pdfDoc.addPage(PageSizes.A4);
      y = pageHeight - margin;
    }
    const imageUrl = options.images?.get(line.text);
    if (imageUrl) {
      const image = await embedOfficeImage(pdfDoc, imageUrl).catch(() => null);
      if (!image) {
        currentPage.drawText("[Embedded image could not be rendered]", { x: margin, y, size: fontSize, font });
        y -= lineHeight;
        continue;
      }
      const scale = Math.min(0.75, maxLineWidth / image.width, (pageHeight - margin * 2) / image.height);
      const { width, height } = image.scale(scale);
      if (y - height < margin) {
        currentPage = pdfDoc.addPage(PageSizes.A4);
        y = pageHeight - margin;
      }
      currentPage.drawImage(image, { x: margin, y: y - height, width, height });
      y -= height + lineHeight;
      continue;
    }

    if (line.text.trim() !== "") {
      currentPage.drawText(line.text, {
        x: margin,
        y,
        size: line.isHeader ? fontSize + 2 : fontSize,
        font: line.isHeader ? boldFont : font,
        color: rgb(0.15, 0.15, 0.15),
      });
    }

    y -= lineHeight;
  }

  return await pdfDoc.save({ useObjectStreams: true });
}

export async function wordToPDF(file: File): Promise<Uint8Array> {
  let mammothLib = window.mammoth;
  if (!mammothLib) {
    try {
      const mod = await import("mammoth");
      mammothLib = (mod as any).default || mod;
    } catch {
      mammothLib = await ensureLibrary(
        "https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js",
        "mammoth"
      );
    }
  }

  const arrayBuffer = await file.arrayBuffer();
  if (typeof mammothLib.convertToHtml === "function") {
    const { value: html }: { value: string } = await mammothLib.convertToHtml({ arrayBuffer });
    const images = new Map<string, string>();
    const marker = crypto.randomUUID();
    const structuredText = html
      .replace(/<img\b[^>]*>/gi, (tag) => {
        const url = tag.match(/\bsrc="(data:image\/[^"]+)"/i)?.[1];
        if (!url) return "";
        const key = marker + "-" + images.size;
        images.set(key, url);
        return "\n" + key + "\n";
      })
      .replace(/<h[1-3][^>]*>(.*?)<\/h[1-3]>/gi, "\n# $1\n")
      .replace(/<li[^>]*>(.*?)<\/li>/gi, "\n• $1")
      .replace(/<\/p>|<\/div>|<\/tr>|<br\s*\/?>/gi, "\n")
      .replace(/<\/td>|<\/th>/gi, "  |  ")
      .replace(/<[^>]+>/g, "");
    const cleanText = decodeHtmlEntities(structuredText)
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    const textFile = new File([cleanText], file.name.replace(/\.docx?$/i, ".txt"), {
      type: "text/plain",
    });
    return await textToPDF(textFile, { showTitle: false, images });
  }

  const { value: rawText } = await mammothLib.extractRawText({ arrayBuffer });
  const textFile = new File([rawText], file.name.replace(/\.docx?$/i, ".txt"), {
    type: "text/plain",
  });
  return await textToPDF(textFile, { showTitle: false });
}

export async function powerpointToPDF(file: File): Promise<Uint8Array> {
  const [JSZip, { PDFDocument, StandardFonts, rgb }] = await Promise.all([loadJSZip(), loadPdfLib()]);
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const parser = new DOMParser();
  const readXml = async (part: string) => {
    const xml = await zip.file(part)?.async("string");
    return xml ? parser.parseFromString(xml, "application/xml") : undefined;
  };
  const elements = (root: Document | Element | undefined, name: string) =>
    root ? Array.from(root.getElementsByTagNameNS("*", name)) : [];
  const first = (root: Document | Element | undefined, name: string): Element | undefined => elements(root, name)[0];
  const relId = (element: Element, name: string) =>
    Array.from(element.attributes).find((attr) => attr.localName === name && attr.namespaceURI)?.value;
  const relTargets = async (part: string) => {
    const xml = await readXml(part.replace(/([^/]+)$/, "_rels/$1.rels"));
    return new Map(elements(xml, "Relationship").flatMap((rel) => {
      const id = rel.getAttribute("Id");
      const target = rel.getAttribute("Target");
      if (!id || !target || rel.getAttribute("TargetMode") === "External") return [];
      const url = new URL(target, "https://package.invalid/" + part);
      return url.origin === "https://package.invalid" ? [[id, decodeURIComponent(url.pathname.slice(1))] as const] : [];
    }));
  };

  const presentation = await readXml("ppt/presentation.xml");
  const presentationRels = await relTargets("ppt/presentation.xml");
  const ordered = elements(presentation, "sldId").map((slide) => presentationRels.get(relId(slide, "id") ?? ""));
  const slideFiles = ordered.length && ordered.every((part): part is string => Boolean(part && zip.file(part)))
    ? ordered
    : Object.keys(zip.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name)).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true })
    );
  if (!slideFiles.length) throw new Error("No valid PowerPoint slides were found in this file.");

  const slideSize = first(presentation, "sldSz");
  const points = (value: string | null | undefined) => Number(value) / 12700;
  const width = points(slideSize?.getAttribute("cx")) || 720;
  const height = points(slideSize?.getAttribute("cy")) || 405;
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The browser could not create a slide canvas.");

  const color = (element: Element | undefined) => {
    const value = element?.getAttribute("val") ?? "";
    return /^[0-9a-f]{6}$/i.test(value)
      ? rgb(...[0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16) / 255) as [number, number, number])
      : undefined;
  };

  for (const part of slideFiles) {
    const slide = await readXml(part);
    const relationships = await relTargets(part);
    const page = pdf.addPage([width, height]);
    const background = color(first(first(slide, "bgPr"), "srgbClr"));
    if (background) page.drawRectangle({ width, height, color: background });
    let fallbackTop = 30;
    const shapes = first(slide, "spTree");
    for (const shape of Array.from(shapes?.children ?? [])) {
      if (shape.localName !== "sp" && shape.localName !== "pic") continue;
      const properties = first(shape, "spPr");
      const transform = first(properties, "xfrm");
      const offset = first(transform, "off");
      const extents = first(transform, "ext");
      const x = offset ? points(offset.getAttribute("x")) : 36;
      const top = offset ? points(offset.getAttribute("y")) : fallbackTop;
      const w = points(extents?.getAttribute("cx")) || width - x - 36;
      const h = points(extents?.getAttribute("cy")) || height - top - 20;
      if (w <= 0 || h <= 0) continue;

      if (shape.localName === "pic") {
        const blip = first(shape, "blip");
        const imagePart = blip && relationships.get(relId(blip, "embed") ?? "");
        const imageFile = imagePart && zip.file(imagePart);
        if (!imagePart || !imageFile) continue;
        const extension = imagePart.split(".").pop()?.toLowerCase() ?? "";
        const mime = extension === "jpg" || extension === "jpeg" ? "image/jpeg"
          : extension === "svg" ? "image/svg+xml" : "image/" + extension;
        try {
          const image = await embedOfficeImage(pdf, "data:" + mime + ";base64," + await imageFile.async("base64"));
          page.drawImage(image, { x, y: height - top - h, width: w, height: h });
        } catch {
          page.drawText("[Embedded image could not be rendered]", { x, y: height - top - 12, size: 10, font });
        }
        continue;
      }

      const fill = color(first(first(properties, "solidFill"), "srgbClr"));
      if (fill) page.drawRectangle({ x, y: height - top - h, width: w, height: h, color: fill });
      let textY = top + 4;
      for (const paragraph of elements(first(shape, "txBody"), "p")) {
        const text = elements(paragraph, "t").map((run) => run.textContent).join("");
        if (!text.trim()) continue;
        const style = first(paragraph, "rPr") ?? first(paragraph, "endParaRPr");
        const size = Math.max(5, Number(style?.getAttribute("sz")) / 100 || 16);
        const isBold = style?.getAttribute("b") === "1";
        const selectedFont = isBold ? bold : font;
        const textColor = color(first(style, "srgbClr")) ?? rgb(0.1, 0.12, 0.16);
        const lineHeight = size * 1.25;
        const bodyWidth = Math.max(1, w - 8);
        if (hasNonWinAnsiCharacters(text)) {
          canvas.width = Math.max(1, Math.ceil(bodyWidth * 2));
          canvas.height = Math.ceil(lineHeight * 2);
          context.font = (isBold ? "bold " : "") + size * 2 + "px Arial, sans-serif";
          context.textBaseline = "top";
          context.fillStyle = "rgb(" + [textColor.red, textColor.green, textColor.blue].map((v) => Math.round(v * 255)).join(",") + ")";
          context.fillText(text, 0, 0, canvas.width);
          const image = await pdf.embedPng(canvas.toDataURL("image/png"));
          page.drawImage(image, { x: x + 4, y: height - textY - lineHeight, width: bodyWidth, height: lineHeight });
          textY += lineHeight;
        } else {
          const safe = sanitizeWinAnsiText(text);
          const words = safe.match(/\S+\s*/g) ?? [];
          let line = "";
          for (const word of words) {
            if (line && selectedFont.widthOfTextAtSize((line + word).trimEnd(), size) > bodyWidth) {
              page.drawText(line.trimEnd(), { x: x + 4, y: height - textY - size, size, font: selectedFont, color: textColor });
              textY += lineHeight;
              line = "";
            }
            line += word;
          }
          if (line.trim()) {
            const trimmed = line.trimEnd();
            const fit = Math.min(size, size * bodyWidth / Math.max(1, selectedFont.widthOfTextAtSize(trimmed, size)));
            page.drawText(trimmed, { x: x + 4, y: height - textY - fit, size: fit, font: selectedFont, color: textColor });
            textY += lineHeight;
          }
        }
      }
      if (!offset) fallbackTop = Math.max(fallbackTop, textY + 10);
    }
  }
  canvas.width = canvas.height = 0;
  return pdf.save({ useObjectStreams: true });
}

export async function excelToPDF(file: File): Promise<Uint8Array> {
  let xlsxLib = window.XLSX;
  if (!xlsxLib) {
    try {
      const mod = await import("xlsx");
      xlsxLib = (mod as any).default || mod;
    } catch {
      xlsxLib = await ensureLibrary(
        "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js",
        "XLSX"
      );
    }
  }

  const arrayBuffer = await file.arrayBuffer();
  // cellDates + raw:false below give dates and numbers the way the spreadsheet shows them,
  // instead of raw serial numbers such as 46338.99.
  const workbook = xlsxLib.read(arrayBuffer, { type: "array", cellDates: true });

  let containsUnicode = false;
  for (const sheetName of workbook.SheetNames) {
    if (hasNonWinAnsiCharacters(sheetName)) containsUnicode = true;
    const rows: any[][] = xlsxLib.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, raw: false });
    for (const row of rows) {
      if (Array.isArray(row) && row.some((c) => c !== undefined && hasNonWinAnsiCharacters(String(c)))) {
        containsUnicode = true;
        break;
      }
    }
  }

  if (containsUnicode) {
    let textDump = "";
    for (const sheetName of workbook.SheetNames) {
      textDump += `# Sheet: ${sheetName}\n`;
      const rows: any[][] = xlsxLib.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, raw: false });
      for (const row of rows) {
        if (Array.isArray(row) && row.length > 0) {
          textDump += row.map((c) => (c !== undefined ? String(c) : "")).join("  |  ") + "\n";
        }
      }
      textDump += "\n";
    }
    return await unicodeTextToPDFViaCanvas(file.name.replace(/\.[^/.]+$/, ""), textDump);
  }

  const { PDFDocument, rgb, StandardFonts } = await loadPdfLib();
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 841.89;
  const pageHeight = 595.28;
  const margin = 35;

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const data: any[][] = xlsxLib.utils.sheet_to_json(sheet, { header: 1, raw: false });
    if (!data || data.length === 0) continue;

    let maxRowLen = 0;
    for (let i = 0; i < data.length; i++) {
      if (Array.isArray(data[i]) && data[i].length > maxRowLen) {
        maxRowLen = data[i].length;
      }
    }
    if (maxRowLen === 0) continue;

    // Wide sheets continue on further pages, 8 columns at a time, so no column is dropped.
    const COLS_PER_PAGE = 8;
    const rowHeight = 18;
    const colWidth = (pageWidth - margin * 2) / Math.min(maxRowLen, COLS_PER_PAGE);

    for (let colStart = 0; colStart < maxRowLen; colStart += COLS_PER_PAGE) {
      const cols = Math.min(COLS_PER_PAGE, maxRowLen - colStart);
      let page = pdfDoc.addPage([pageWidth, pageHeight]);
      let y = pageHeight - margin;

      const range = maxRowLen > COLS_PER_PAGE ? ` (columns ${colStart + 1}-${colStart + cols})` : "";
      page.drawText(`Sheet: ${sanitizeWinAnsiText(sheetName)}${range}`, {
        x: margin,
        y,
        size: 14,
        font: boldFont,
        color: rgb(0.1, 0.1, 0.1),
      });
      y -= 25;

      for (let rIdx = 0; rIdx < data.length; rIdx++) {
        const row = data[rIdx];
        if (!row) continue;

        if (y < margin + rowHeight) {
          page = pdfDoc.addPage([pageWidth, pageHeight]);
          y = pageHeight - margin;
        }

        if (rIdx === 0) {
          page.drawRectangle({
            x: margin,
            y: y - rowHeight + 12,
            width: colWidth * cols,
            height: rowHeight,
            color: rgb(0.9, 0.95, 0.92),
          });
        }

        for (let cIdx = 0; cIdx < cols; cIdx++) {
          const raw = row[colStart + cIdx];
          const cellFont = rIdx === 0 ? boldFont : font;
          const cellValue =
            raw !== undefined && raw !== null
              ? fitTextToWidth(cellFont, sanitizeWinAnsiText(String(raw)).trim(), 8.5, colWidth - 8)
              : "";
          if (cellValue) {
            page.drawText(cellValue, {
              x: margin + cIdx * colWidth + 4,
              y: y - 2,
              size: 8.5,
              font: cellFont,
              color: rIdx === 0 ? rgb(0.05, 0.3, 0.15) : rgb(0.2, 0.2, 0.2),
            });
          }
        }

        y -= rowHeight;
      }
    }
  }

  if (pdfDoc.getPageCount() === 0) {
    const emptyPage = pdfDoc.addPage([pageWidth, pageHeight]);
    emptyPage.drawText(sanitizeWinAnsiText(file.name), {
      x: margin,
      y: pageHeight - margin,
      size: 14,
      font: boldFont,
      color: rgb(0.1, 0.1, 0.1),
    });
  }

  return await pdfDoc.save({ useObjectStreams: true });
}

// ==========================================
// 2. CONVERT FROM PDF
// ==========================================

export interface PdfReadOptions {
  /** Languages for pages that need OCR (scans, broken fonts). Empty = guess. */
  ocrLanguages?: OcrLanguage[];
  onProgress?: (p: ReadPdfProgress) => void;
}

export interface PdfConversion<T> {
  result: T;
  /** Pages read with OCR, and the languages used. */
  ocrPages: number[];
  ocrLanguages: OcrLanguage[];
}

export async function pdfToText(file: File, opts: PdfReadOptions = {}): Promise<PdfConversion<string>> {
  const { pages, ocrPages, ocrLanguages } = await readPdfText(file, opts);
  const bodySize = documentBodySize(pages);
  const parts: string[] = [];
  for (const page of pages) {
    const paras = buildParagraphs(page, bodySize).map((p) => p.text);
    parts.push(`--- Page ${page.pageNumber} ---\n` + paras.join("\n\n"));
  }
  return { result: parts.join("\n\n") + "\n", ocrPages, ocrLanguages };
}

export async function pdfToWord(file: File, opts: PdfReadOptions = {}): Promise<PdfConversion<Blob>> {
  let docxLib = window.docx;
  if (!docxLib) {
    try {
      const mod = await import("docx");
      docxLib = (mod as any).default || mod;
    } catch {
      docxLib = await ensureLibrary(
        "https://cdn.jsdelivr.net/npm/docx@8.5.0/build/index.umd.js",
        "docx"
      );
    }
  }
  const { pages, ocrPages, ocrLanguages } = await readPdfText(file, { ...opts, wordLayout: true });
  const doc = createWordDocument(docxLib, pages);
  return { result: await docxLib.Packer.toBlob(doc), ocrPages, ocrLanguages };
}

export async function pdfToExcel(file: File, opts: PdfReadOptions = {}): Promise<PdfConversion<Blob>> {
  let xlsxLib = window.XLSX;
  if (!xlsxLib) {
    try {
      const mod = await import("xlsx");
      xlsxLib = (mod as any).default || mod;
    } catch {
      xlsxLib = await ensureLibrary(
        "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js",
        "XLSX"
      );
    }
  }

  const { pages, ocrPages, ocrLanguages } = await readPdfText(file, { ...opts, tableLayout: true });
  const workbook = xlsxLib.utils.book_new();

  for (const page of pages) {
    const tables = findTables(page.rules ?? [], page.lines);
    const tableLines = new Set(tables.flatMap((table) => table.cells.flat(2)));
    const sections = tables.map((table) => ({
      y: table.y[0],
      rows: table.cells.map((row) => row.map((cell) => cell.map((line) => line.text).join("\n"))),
      table: true,
    }));
    for (const line of page.lines) {
      if (tableLines.has(line)) continue;
      const previous = sections[sections.length - 1];
      if (previous && !previous.table && Math.abs(previous.y - line.baseline) < line.size * 0.4) {
        previous.rows[0].push(...line.cells);
      } else {
        sections.push({ y: line.baseline, rows: [[...line.cells]], table: false });
      }
    }
    const rows = sections.sort((a, b) => a.y - b.y).flatMap((section) => section.rows);
    const worksheet = xlsxLib.utils.aoa_to_sheet(
      rows.length > 0 ? rows : [["No tabular text detected"]]
    );
    let rowIndex = 0;
    for (const section of sections) {
      for (const row of section.rows) {
        if (section.table) row.forEach((value, column) => {
          // Keep IDs with leading zeros and values beyond Excel's numerical precision as strings.
          if (!/^-?(0|[1-9]\d*)(\.\d+)?$/.test(value) || value.replace(/\D/g, "").length > 15) return;
          const decimals = value.split(".")[1]?.length ?? 0;
          worksheet[xlsxLib.utils.encode_cell({ r: rowIndex, c: column })] = {
            t: "n", v: Number(value), z: decimals ? "0." + "0".repeat(decimals) : "0",
          };
        });
        rowIndex++;
      }
    }
    if (page.lines.some((l) => l.rtl) && page.lines.filter((l) => l.rtl).length > page.lines.length / 2) {
      worksheet["!views"] = [{ RTL: true }];
    }
    xlsxLib.utils.book_append_sheet(workbook, worksheet, `Page ${page.pageNumber}`);
  }

  const excelBuffer = xlsxLib.write(workbook, { bookType: "xlsx", type: "array" });
  return {
    result: new Blob([excelBuffer], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
    ocrPages,
    ocrLanguages,
  };
}

export async function pdfToPowerPoint(file: File): Promise<Blob> {
  let PptxGen = window.PptxGenJS;
  if (!PptxGen) {
    try {
      PptxGen = (await import("pptxgenjs")).default;
    } catch {
      PptxGen = await ensureLibrary(
        "https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js",
        "PptxGenJS"
      );
    }
  }

  const pdfjs = await loadPdfJs();
  const pptx = new PptxGen();
  pptx.layout = "LAYOUT_WIDE"; // 13.33 x 7.5 inches

  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data: arrayBuffer, isEvalSupported: false }).promise;
  const canvas = document.createElement("canvas");

  try {
    const SLIDE_W = 13.33;
    const SLIDE_H = 7.5;
    const MAX_W = 12.5;
    const MAX_H = 6.9;

    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale: 1.5 });

      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext("2d");

      if (ctx) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;
        const dataUrl = canvas.toDataURL("image/jpeg", 0.88);

        // Preserve page aspect ratio centered on slide
        const pageAspect = viewport.width / Math.max(1, viewport.height);
        let drawW = MAX_W;
        let drawH = drawW / pageAspect;
        if (drawH > MAX_H) {
          drawH = MAX_H;
          drawW = drawH * pageAspect;
        }
        const drawX = (SLIDE_W - drawW) / 2;
        const drawY = (SLIDE_H - drawH) / 2;

        const slide = pptx.addSlide();
        slide.addImage({
          data: dataUrl,
          x: drawX,
          y: drawY,
          w: drawW,
          h: drawH,
        });
      }
    }
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    if (typeof pdf.destroy === "function") {
      pdf.destroy().catch(() => {});
    }
  }

  const out = await pptx.write({ outputType: "blob" });
  return out as Blob;
}
