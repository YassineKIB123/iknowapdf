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

const TOOL_FILES: Record<string, { opens: string[]; several?: boolean }> = {
  "/tools/scan": { opens: PICTURES, several: true },
  "/tools/images-to-pdf": { opens: PICTURES, several: true },
  "/tools/compress-image": { opens: PICTURES, several: true },
  "/tools/heic-to-jpg": { opens: ["heic", "heif"], several: true },
  "/tools/image-to-text": { opens: [...PICTURES, "pdf"], several: true },
  "/tools/convert": { opens: CONVERTIBLE },
  "/tools/merge-pdf": { opens: ["pdf"], several: true },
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
