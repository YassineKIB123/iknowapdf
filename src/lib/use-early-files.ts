import { useEffect, useRef, type RefObject } from "react";

/**
 * File boxes are labels, so a tap opens the file window even before the page's code has loaded
 * (slow phones). Files chosen that early reach no handler: hand them over once the page is ready.
 */
export function useEarlyFiles(inputRef: RefObject<HTMLInputElement | null>, onFiles: (files: File[]) => void) {
  const latest = useRef(onFiles);
  useEffect(() => {
    latest.current = onFiles;
  });
  useEffect(() => {
    const early = Array.from(inputRef.current?.files ?? []);
    if (!inputRef.current || early.length === 0) return;
    inputRef.current.value = "";
    setTimeout(() => latest.current(early), 0);
  }, [inputRef]);
}
