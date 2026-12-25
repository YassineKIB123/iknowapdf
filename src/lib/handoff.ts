import { toolOpens } from "./file-types";

/** The files a tool finished last, so that "Need another step?" can take them along. They never leave this tab. */
let finished: File[] = [];

type Waiting = Window & { __pdfStudioPendingFiles?: File[] | null };

export function rememberResult(data: Blob | Uint8Array, name: string, type: string) {
  finished = [new File([data as BlobPart], name, { type: data instanceof Blob && data.type ? data.type : type })];
}

export const canTakeAlong = (path: string) => finished.length > 0 && toolOpens(path, finished);

/** The next tool's drop area picks the files up when it opens. */
export function takeAlong(path: string) {
  if (canTakeAlong(path)) (window as Waiting).__pdfStudioPendingFiles = finished;
}
