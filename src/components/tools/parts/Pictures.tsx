"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { drawSmooth, encodePicture, freeCanvas, newCanvas, openPicture } from "@/lib/image/picture";
import { PICTURE_ACCEPT, pickerTypes } from "@/lib/file-types";
import { ErrorNote, messageOf } from ".";

export const ANY_PICTURE = `${PICTURE_ACCEPT},.svg`;

/** A picture that was added. Only a small version stays in memory. */
export interface Picture {
  id: number;
  file: File;
  thumbnail: string;
  width: number;
  height: number;
  kind: string;
  vector: boolean;
  /** Has see-through parts. */
  clear: boolean;
  animated: boolean;
}

/** GIF, WebP and PNG files with more than one frame. Canvases only see the first. */
async function isAnimated(file: File, kind: string): Promise<boolean> {
  if (kind === "gif") {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let frames = 0;
    for (let i = 0; i + 3 < bytes.length && frames < 2; i++) if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 4) frames++;
    return frames > 1;
  }
  if (kind !== "webp" && kind !== "png") return false;
  const head = new TextDecoder("latin1").decode(await file.slice(0, 200).arrayBuffer());
  return head.includes(kind === "webp" ? "ANIM" : "acTL");
}

let last = 0;

async function read(file: File): Promise<Picture> {
  const picture = await openPicture(file);
  const scale = Math.min(1, 480 / Math.max(picture.width, picture.height));
  const [canvas, context] = newCanvas(picture.width * scale, picture.height * scale);
  try {
    drawSmooth(context, picture.source, { x: 0, y: 0, width: picture.width, height: picture.height }, { x: 0, y: 0, width: canvas.width, height: canvas.height });
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let clear = false;
    if (picture.kind !== "jpg") for (let i = 3; i < data.length && !clear; i += 4) clear = data[i] < 250;
    const { width, height, kind, vector } = picture;
    return { id: ++last, file, width, height, kind, vector, clear, animated: await isAnimated(file, kind), thumbnail: URL.createObjectURL(await encodePicture(canvas, "png")) };
  } finally {
    picture.release();
    freeCanvas(canvas);
  }
}

export function usePictures() {
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [adding, setAdding] = useState<{ done: number; total: number } | null>(null);
  const urls = useRef(new Set<string>());

  useEffect(() => {
    const made = urls.current;
    return () => made.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const add = useCallback(async (files: File[]): Promise<Picture[]> => {
    setProblems([]);
    const added: Picture[] = [];
    for (const [i, file] of files.entries()) {
      setAdding({ done: i, total: files.length });
      try {
        const picture = await read(file);
        urls.current.add(picture.thumbnail);
        added.push(picture);
        setPictures((list) => [...list, picture]);
      } catch (reason) {
        setProblems((list) => [...list, `${file.name}: ${messageOf(reason, "This picture couldn't be opened.")}`]);
      }
    }
    setAdding(null);
    return added;
  }, []);

  const drop = (list: Picture[]) =>
    list.forEach(({ thumbnail }) => {
      URL.revokeObjectURL(thumbnail);
      urls.current.delete(thumbnail);
    });
  const remove = (id: number) => {
    drop(pictures.filter((picture) => picture.id === id));
    setPictures(pictures.filter((picture) => picture.id !== id));
  };
  const clear = () => {
    drop(pictures);
    setPictures([]);
    setProblems([]);
  };
  return { pictures, problems, adding, add, remove, clear };
}

export function Problems({ list }: { list: string[] }) {
  if (!list.length) return null;
  return (
    <ErrorNote>
      <ul className="space-y-1">
        {list.map((problem) => (
          <li key={problem}>{problem}</li>
        ))}
      </ul>
    </ErrorNote>
  );
}

interface GridProps {
  pictures: Picture[];
  disabled: boolean;
  onAdd: (files: File[]) => void;
  onRemove: (id: number) => void;
  /** The lines below each picture. */
  detail: (picture: Picture) => React.ReactNode;
  /** How the picture will look: its shape and what happens to the edges. */
  frame?: (picture: Picture) => { width: number; height: number; fit: "cover" | "contain" | "fill"; background?: string };
}

/** The added pictures, with a tile to add more. */
export function PictureGrid({ pictures, disabled, onAdd, onRemove, detail, frame }: GridProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {pictures.map((picture) => {
        const shape = frame?.(picture) ?? { width: picture.width, height: picture.height, fit: "fill" as const };
        const wide = shape.width >= shape.height;
        return (
          <li key={picture.id} className="relative rounded-xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex aspect-square items-center justify-center overflow-hidden rounded-lg bg-slate-100 dark:bg-slate-950">
              {/* eslint-disable-next-line @next/next/no-img-element -- a picture made on this device */}
              <img
                src={picture.thumbnail}
                alt={picture.file.name}
                data-testid="picture"
                style={{ aspectRatio: `${shape.width} / ${shape.height}`, objectFit: shape.fit, background: shape.background, width: wide ? "100%" : "auto", height: wide ? "auto" : "100%" }}
                className="min-h-0 min-w-0 shadow-sm"
              />
            </div>
            <p className="mt-2 truncate text-xs font-semibold text-slate-800 dark:text-slate-200" title={picture.file.name}>
              {picture.file.name}
            </p>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{detail(picture)}</div>
            <button
              type="button"
              aria-label={`Remove ${picture.file.name}`}
              disabled={disabled}
              onClick={() => onRemove(picture.id)}
              className="absolute end-1 top-1 flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-sm hover:text-rose-600 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </li>
        );
      })}
      <li>
        <button
          type="button"
          disabled={disabled}
          onClick={() => input.current?.click()}
          className="flex h-full min-h-32 w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 p-3 text-xs font-semibold text-slate-600 hover:border-rose-400 hover:text-rose-600 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300"
        >
          <Plus className="h-5 w-5" aria-hidden="true" />
          Add pictures
        </button>
        <input
          ref={input}
          type="file"
          multiple
          accept={pickerTypes(ANY_PICTURE)}
          aria-label="Add pictures"
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length) onAdd(files);
          }}
        />
      </li>
    </ul>
  );
}
