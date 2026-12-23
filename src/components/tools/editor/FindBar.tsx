"use client";

import React, { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { textOf, type EditRun } from "@/lib/pdf/editor/lines";
import { replaceText } from "@/lib/pdf/editor/runs";
import { isUnchanged, type EditorDoc, type EditorSession } from "@/lib/pdf/editor/session";
import type { Translations } from "@/lib/i18n/translations";
import type { FoundSpot } from "./PageStage";
import type { Editor } from "./useEditor";

export interface Match {
  page: number;
  id: string;
  from: number;
  to: number;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every place where `query` appears in the document as it is now. */
function findAll(session: EditorSession, doc: EditorDoc, query: string, matchCase: boolean): Match[] {
  if (!query) return [];
  const pattern = new RegExp(escape(query).replace(/\s+/g, "[\\s\u00a0]+"), matchCase ? "gu" : "giu");
  const found: Match[] = [];
  const search = (page: number, id: string, text: string) => {
    for (const m of text.matchAll(pattern)) found.push({ page, id, from: m.index, to: m.index + m[0].length });
  };
  for (let page = 1; page <= session.count; page++) {
    for (const line of session.knownText(page) ?? []) {
      const change = doc.changes[line.id];
      if (!change?.deleted) search(page, line.id, change ? textOf(change.runs) : line.text);
    }
    for (const object of doc.objects) if (object.page === page && object.kind === "text") search(page, object.id, textOf(object.runs));
  }
  return found;
}

export function useFind(session: EditorSession, editor: Editor, open: boolean) {
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [index, setIndex] = useState(0);
  const [read, setRead] = useState(0);
  const { doc } = editor;

  useEffect(() => {
    if (!open) return;
    let live = true;
    void (async () => {
      let shown = 0;
      for (let page = 1; page <= session.count && live; page++) {
        await session.readText(page).catch(() => undefined);
        if (live && (page === session.count || Date.now() - shown > 400)) {
          shown = Date.now();
          setRead(page);
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [session, open]);

  // eslint-disable-next-line react-hooks/exhaustive-deps -- `read` tells that the session knows more text now
  const matches = useMemo(() => (open ? findAll(session, doc, query, matchCase) : []), [open, session, doc, query, matchCase, read]);
  const at = matches.length ? Math.min(index, matches.length - 1) : -1;
  return { query, setQuery, replacement, setReplacement, matchCase, setMatchCase, matches, at, setIndex, read, reading: open && read < session.count };
}

export type Find = ReturnType<typeof useFind>;

/** Where the matches of a page are. Changed text has no known letter positions: the whole text is marked. */
export function spotsOn(page: number, find: Find, session: EditorSession, doc: EditorDoc): FoundSpot[] {
  const lines = session.knownText(page) ?? [];
  return find.matches.flatMap((m, i): FoundSpot[] => {
    if (m.page !== page) return [];
    const line = lines.find((l) => l.id === m.id);
    if (!line) {
      const object = doc.objects.find((o) => o.id === m.id);
      if (object?.kind !== "text") return [];
      const size = Math.max(...object.runs.map((r) => r.style.size));
      const width = textOf(object.runs).length * size * 0.45;
      return [{ x: object.rtl ? object.x - width : object.x, y: object.y - size * 0.85, width, height: size * 1.1, angle: 0, current: i === find.at }];
    }
    const now = doc.changes[m.id];
    const place = { height: line.size * 1.15, angle: line.angle, current: i === find.at };
    if (now) return [{ ...place, x: now.x, y: now.y - line.size * 0.88, width: line.width }];
    const ends = [...line.spots.subarray(m.from * 2, m.to * 2)];
    if (!ends.length) return [];
    const x = Math.min(...ends);
    return [{ ...place, x, y: line.y - line.size * 0.88, width: Math.max(...ends) - x }];
  });
}

export function FindBar({ find, editor, session, labels, page, onShow, onClose }: { find: Find; editor: Editor; session: EditorSession; labels: Translations["toolUi"]["edit"]; page: number; onShow: (page: number) => void; onClose: () => void }) {
  const { matches, at } = find;
  const go = (step: number) => {
    if (!matches.length) return;
    const next = (at + step + matches.length) % matches.length;
    find.setIndex(next);
    onShow(matches[next].page);
  };

  const replace = (list: Match[]) => {
    const byText = new Map<string, Match[]>();
    for (const m of list) byText.set(m.id, [...(byText.get(m.id) ?? []), m]);
    editor.select(null);
    editor.change((d) => {
      const swap = (runs: EditRun[], own: Match[]) => own.reduceRight((all, m) => replaceText(all, m.from, m.to, find.replacement), runs);
      const changes = { ...d.changes };
      for (const [id, own] of byText) {
        const line = editor.lineById(id);
        if (!line) continue;
        const now = changes[id] ?? { runs: line.runs, x: line.x, y: line.y };
        const next = { ...now, runs: swap(now.runs, own) };
        if (isUnchanged(line, next)) delete changes[id];
        else changes[id] = next;
      }
      return { ...d, changes, objects: d.objects.map((o) => (o.kind === "text" && byText.has(o.id) ? { ...o, runs: swap(o.runs, byText.get(o.id)!) } : o)) };
    });
  };

  const field = "h-8 min-w-0 flex-1 basis-32 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 outline-none focus:border-sky-500 dark:border-slate-600 dark:bg-slate-800 dark:text-white";
  const button = "h-8 rounded-md border border-sky-300 bg-white px-2.5 font-semibold text-sky-800 hover:bg-sky-50 disabled:opacity-40 dark:border-slate-600 dark:bg-slate-800 dark:text-sky-200";
  return (
    <div className="flex w-full max-w-3xl flex-wrap items-center justify-center gap-1.5 border-t border-slate-200 px-2 py-2 text-xs dark:border-slate-700">
      <input
        type="text" autoFocus value={find.query} placeholder={labels.find} aria-label={labels.find} className={field}
        onChange={(e) => {
          find.setQuery(e.target.value);
          find.setIndex(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") go(e.shiftKey ? -1 : matches[at]?.page === page ? 1 : 0);
          if (e.key === "Escape") onClose();
        }}
      />
      <span className="min-w-12 text-center tabular-nums text-slate-600 dark:text-slate-300" aria-live="polite">
        {find.query ? (matches.length ? `${at + 1} / ${matches.length}` : find.reading ? "..." : labels.noMatches) : ""}
      </span>
      <button type="button" aria-label={labels.previous} title={labels.previous} disabled={!matches.length} onClick={() => go(-1)} className={button}><ChevronUp className="h-3.5 w-3.5" /></button>
      <button type="button" aria-label={labels.next} title={labels.next} disabled={!matches.length} onClick={() => go(1)} className={button}><ChevronDown className="h-3.5 w-3.5" /></button>
      <input type="text" value={find.replacement} placeholder={labels.replaceWith} aria-label={labels.replaceWith} onChange={(e) => find.setReplacement(e.target.value)} className={field} />
      <button
        type="button" disabled={!matches.length} className={button}
        onClick={() => {
          onShow(matches[at].page);
          replace([matches[at]]);
        }}
      >
        {labels.replaceOne}
      </button>
      <button type="button" disabled={!matches.length || find.reading} onClick={() => replace(matches)} className={button}>{labels.replaceAll}</button>
      <label className="inline-flex cursor-pointer items-center gap-1 text-slate-600 dark:text-slate-300">
        <input type="checkbox" checked={find.matchCase} onChange={(e) => find.setMatchCase(e.target.checked)} />
        {labels.matchCase}
      </label>
      <button type="button" aria-label={labels.closePdf} onClick={onClose} className="p-1.5 text-slate-500 hover:text-slate-800 dark:hover:text-white"><X className="h-3.5 w-3.5" /></button>
      {find.reading && <span className="basis-full text-center text-slate-500">{labels.reading.replace("{n}", String(Math.min(session.count, find.read + 1))).replace("{total}", String(session.count))}</span>}
    </div>
  );
}
