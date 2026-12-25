/** What each tool can open. The home page and the guides use it to send a file to a tool that reads it. */

const PICTURES = ["jpg", "jpeg", "jfif", "png", "webp", "heic", "heif", "avif", "gif", "bmp"];

/** Older formats the converter recognises and answers with how to save them in the newer one. */
export const NEWER_FORMAT: Record<string, string> = {
  doc: "docx", dot: "docx", rtf: "docx", odt: "docx", pages: "docx",
  ppt: "pptx", pps: "pptx", pot: "pptx", odp: "pptx", key: "pptx",
  xlsb: "xlsx", ods: "xlsx", numbers: "xlsx",
};

const CONVERTIBLE = [
  "pdf", "docx", "docm", "dotx", "dotm", "xlsx", "xlsm", "xltx", "xltm", "xls", "csv", "tsv",
  "pptx", "pptm", "ppsx", "potx", "txt", "md", "markdown", "json", "xml", "log",
  ...PICTURES,
  ...Object.keys(NEWER_FORMAT),
];

const list = (extensions: string[]) => extensions.map((extension) => `.${extension}`).join(",");

/** "image/*" keeps the photo library in the file picker of phones. */
export const PICTURE_ACCEPT = `image/*,${list(PICTURES)}`;
export const CONVERT_ACCEPT = list(CONVERTIBLE);

const OFFICE = "application/vnd.openxmlformats-officedocument.";
const MACRO = ".macroEnabled.12";
const TYPES: Record<string, string[]> = {
  pdf: ["application/pdf"],
  docx: [`${OFFICE}wordprocessingml.document`],
  docm: [`application/vnd.ms-word.document${MACRO}`],
  dotx: [`${OFFICE}wordprocessingml.template`],
  dotm: [`application/vnd.ms-word.template${MACRO}`],
  doc: ["application/msword"],
  dot: ["application/msword"],
  rtf: ["application/rtf", "text/rtf"],
  odt: ["application/vnd.oasis.opendocument.text"],
  pages: ["application/vnd.apple.pages"],
  xlsx: [`${OFFICE}spreadsheetml.sheet`],
  xlsm: [`application/vnd.ms-excel.sheet${MACRO}`],
  xltx: [`${OFFICE}spreadsheetml.template`],
  xltm: [`application/vnd.ms-excel.template${MACRO}`],
  xls: ["application/vnd.ms-excel"],
  xlsb: [`application/vnd.ms-excel.sheet.binary${MACRO}`],
  ods: ["application/vnd.oasis.opendocument.spreadsheet"],
  numbers: ["application/vnd.apple.numbers"],
  csv: ["text/csv", "text/comma-separated-values"],
  tsv: ["text/tab-separated-values"],
  pptx: [`${OFFICE}presentationml.presentation`],
  pptm: [`application/vnd.ms-powerpoint.presentation${MACRO}`],
  ppsx: [`${OFFICE}presentationml.slideshow`],
  potx: [`${OFFICE}presentationml.template`],
  ppt: ["application/vnd.ms-powerpoint"],
  pps: ["application/vnd.ms-powerpoint"],
  pot: ["application/vnd.ms-powerpoint"],
  odp: ["application/vnd.oasis.opendocument.presentation"],
  key: ["application/vnd.apple.keynote"],
  txt: ["text/plain"],
  log: ["text/plain"],
  md: ["text/markdown"],
  markdown: ["text/markdown"],
  json: ["application/json"],
  xml: ["text/xml", "application/xml"],
  jpg: ["image/jpeg"],
  jpeg: ["image/jpeg"],
  jfif: ["image/jpeg"],
  ...Object.fromEntries(["png", "webp", "heic", "heif", "avif", "gif", "bmp"].map((kind) => [kind, [`image/${kind}`]])),
};

/** Android gives up and lists every file when an accept list has an extension it doesn't know (or, for .key, knows as something else). */
const UNKNOWN_TO_ANDROID = [".jfif", ".avif", ".pages", ".numbers", ".key", ".log"];

/**
 * An accept list for `<input type="file">` that also works on phones: file types first, then the
 * extensions every phone knows. With it a PDF tool lists the PDFs and a picture tool opens the photos.
 */
export function pickerTypes(accept: string): string {
  const tokens = accept.split(",");
  const pictures = tokens.includes("image/*");
  const types = tokens.flatMap((token) => (token.startsWith(".") ? (TYPES[token.slice(1)] ?? []) : [token]));
  const extensions = tokens.filter((token) => token.startsWith(".") && !UNKNOWN_TO_ANDROID.includes(token));
  return [...new Set([...types, ...extensions])]
    // "image/*" says it all. Only HEIC needs its extension as well, for Windows.
    .filter((token) => !pictures || token === "image/*" || !(token.startsWith("image/") || (PICTURES.includes(token.slice(1)) && !/^\.hei[cf]$/.test(token))))
    .join(",");
}

const family = (newer: string, own: string[]) => list([...own, ...Object.keys(NEWER_FORMAT).filter((kind) => NEWER_FORMAT[kind] === newer)]);

/** The files a visitor of a page such as /word-to-pdf is looking for. */
export function convertPicker(toolType?: string): string {
  if (toolType?.startsWith("pdf-to-")) return ".pdf";
  if (toolType === "word-to-pdf") return family("docx", ["docx", "docm", "dotx", "dotm"]);
  if (toolType === "excel-to-pdf") return family("xlsx", ["xlsx", "xlsm", "xltx", "xltm", "xls", "csv", "tsv"]);
  if (toolType === "powerpoint-to-pdf") return family("pptx", ["pptx", "pptm", "ppsx", "potx"]);
  if (toolType === "text-to-pdf") return ".txt,.md,.markdown,.json,.xml,.log";
  return CONVERT_ACCEPT;
}

const TOOL_FILES: Record<string, { opens: string[]; several?: boolean }> = {
  "/tools/scan": { opens: PICTURES, several: true },
  "/tools/images-to-pdf": { opens: PICTURES, several: true },
  "/tools/compress-image": { opens: PICTURES, several: true },
  "/tools/heic-to-jpg": { opens: ["heic", "heif"], several: true },
  "/tools/image-to-text": { opens: [...PICTURES, "pdf"], several: true },
  "/tools/convert": { opens: CONVERTIBLE, several: true },
  "/tools/merge-pdf": { opens: ["pdf", ...PICTURES], several: true },
  "/tools/compress-pdf": { opens: ["pdf"], several: true },
  "/tools/pdf-to-images": { opens: ["pdf"], several: true },
  "/tools/watermark-pdf": { opens: ["pdf"], several: true },
  "/tools/compare-pdf": { opens: ["pdf"], several: true },
  "/tools/resize-image": { opens: [...PICTURES, "svg"], several: true },
  "/tools/crop-image": { opens: [...PICTURES, "svg"] },
  "/tools/convert-image": { opens: [...PICTURES, "svg"], several: true },
};
const PDF_ONLY = { opens: ["pdf"], several: false };

/** The file's extension, or the one that goes with its type when the name has none. */
function kindOf(file: File): string {
  const extension = /\.([^.]+)$/.exec(file.name)?.[1].toLowerCase() ?? "";
  if (CONVERTIBLE.includes(extension)) return extension;
  return /^(?:image|application)\/([a-z]+)$/.exec(file.type)?.[1] ?? extension;
}

/** True when the tool can work with all of these files at once. */
export function toolOpens(path: string, files: File[]): boolean {
  const { opens, several } = TOOL_FILES[path] ?? PDF_ONLY;
  return (files.length === 1 || Boolean(several)) && files.every((file) => opens.includes(kindOf(file)));
}

/** The accept list for a file picker that leads to this tool. */
export function acceptFor(path: string): string {
  const { opens } = TOOL_FILES[path] ?? PDF_ONLY;
  return opens.includes("png") ? `image/*,${list(opens)}` : list(opens);
}
