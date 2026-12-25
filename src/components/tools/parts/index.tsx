"use client";

import React, { useState } from "react";
import { AlertCircle, Download, FileText, Info, Loader2, X, type LucideIcon } from "lucide-react";
import { ToolSuccessAlert } from "@/components/common/ToolSuccessAlert";

/** The pieces the tool pages are made of. */

export const inputClass =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-rose-500 focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-white";
export const labelClass = "block text-xs font-semibold text-slate-700 dark:text-slate-300";
const quietButton =
  "inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800";

export function fileSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export const pages = (count: number) => `${count} ${count === 1 ? "page" : "pages"}`;

/** "report.pdf" + "_cropped" → "report_cropped.pdf" */
export const namedAfter = (name: string, suffix: string, extension = "pdf") => `${name.replace(/\.[^.]+$/, "")}${suffix}.${extension}`;

export const messageOf = (reason: unknown, fallback: string) => (reason instanceof Error && reason.message ? reason.message : fallback);

export function Workspace({ children }: { children: React.ReactNode }) {
  return <div className="space-y-5 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 sm:p-6 dark:border-slate-800 dark:bg-slate-900/60">{children}</div>;
}

export function FileHeader({ name, detail, onClose, disabled }: { name: string; detail: string; onClose: () => void; disabled?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-rose-100 bg-rose-50 text-rose-600 dark:border-rose-900/40 dark:bg-rose-950/40 dark:text-rose-400">
          <FileText className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-bold text-slate-900 dark:text-white">{name}</p>
          <p className="font-mono text-xs text-slate-500 dark:text-slate-400">{detail}</p>
        </div>
      </div>
      <button type="button" onClick={onClose} disabled={disabled} className={`${quietButton} shrink-0 px-3 py-2`}>
        <X className="h-4 w-4" aria-hidden="true" />
        <span>Change file</span>
      </button>
    </div>
  );
}

export function Panel({ title, icon: Icon, children, className = "" }: { title?: string; icon?: LucideIcon; children: React.ReactNode; className?: string }) {
  return (
    <div className={`space-y-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 ${className}`}>
      {title && (
        <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
          {Icon && <Icon className="h-4 w-4 text-rose-600" aria-hidden="true" />}
          {title}
        </h2>
      )}
      {children}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className={`${labelClass} space-y-1.5`}>
      <span className="block">{label}</span>
      {children}
      {hint && <span className="block text-[11px] font-normal text-slate-500 dark:text-slate-400">{hint}</span>}
    </label>
  );
}

interface NumberInputProps {
  value: number;
  min: number;
  max: number;
  /** Digits after the point. */
  decimals?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
  className?: string;
  label?: string;
}

/** A number that can be typed in peace: it only counts while it is possible, and is put right on leaving. */
export function NumberInput({ value, min, max, decimals = 0, disabled, onChange, className = "", label }: NumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const factor = 10 ** decimals;
  const round = (n: number) => Math.round(n * factor) / factor;
  const read = (text: string) => (text.trim() ? Number(text.replace(",", ".")) : NaN);
  return (
    <input
      type="text"
      inputMode={decimals ? "decimal" : "numeric"}
      value={draft ?? String(round(value))}
      disabled={disabled}
      aria-label={label}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        setDraft(e.target.value);
        const next = read(e.target.value);
        if (next >= min && next <= max) onChange(round(next));
      }}
      onKeyDown={(e) => {
        const step = { ArrowUp: 1, ArrowDown: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        setDraft(null);
        onChange(round(Math.max(min, Math.min(max, value + step * (e.shiftKey ? 10 : 1)))));
      }}
      onBlur={() => {
        const next = draft === null ? NaN : read(draft);
        if (Number.isFinite(next)) onChange(round(Math.max(min, Math.min(max, next))));
        setDraft(null);
      }}
      className={`${inputClass} ${className}`}
    />
  );
}

interface ChoiceProps<T extends string | number> {
  label: string;
  value: T;
  options: { value: T; label: string; hint?: string }[];
  onChange: (value: T) => void;
  disabled?: boolean;
  /** Hides the label from the eye, not from screen readers. */
  quiet?: boolean;
}

/** A row of buttons of which one is on. */
export function Choice<T extends string | number>({ label, value, options, onChange, disabled, quiet }: ChoiceProps<T>) {
  return (
    <div role="radiogroup" aria-label={label} className="space-y-1.5">
      {!quiet && <p className={labelClass}>{label}</p>}
      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={option.value === value}
            title={option.hint}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${
              option.value === value
                ? "border-rose-500 bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
                : "border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-slate-600"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Check({ checked, onChange, disabled, label, hint }: { checked: boolean; onChange: (on: boolean) => void; disabled?: boolean; label: string; hint?: string }) {
  return (
    <label className={`flex items-start gap-2.5 text-xs ${disabled ? "opacity-50" : "cursor-pointer"}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-px h-4 w-4 shrink-0 accent-rose-600" />
      <span>
        <span className="font-semibold text-slate-800 dark:text-slate-200">{label}</span>
        {hint && <span className="mt-0.5 block text-[11px] text-slate-500 dark:text-slate-400">{hint}</span>}
      </span>
    </label>
  );
}

export function ErrorNote({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-400">
      <AlertCircle className="mt-px h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
      <div className="min-w-0 break-words">{children}</div>
    </div>
  );
}

export function Note({ tone = "plain", children }: { tone?: "plain" | "warning"; children: React.ReactNode }) {
  const colors =
    tone === "warning"
      ? "border-amber-200 bg-amber-50/70 text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200"
      : "border-slate-200 bg-white text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300";
  return (
    <div className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-xs leading-relaxed ${colors}`}>
      <Info className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 space-y-1 break-words">{children}</div>
    </div>
  );
}

export function Waiting({ text, share }: { text: string; share?: number }) {
  return (
    <div role="status" className="space-y-2">
      <p className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-rose-600" aria-hidden="true" />
        {text}
      </p>
      {share !== undefined && (
        <div className="h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
          <div className="h-full rounded-full bg-rose-600 transition-[width]" style={{ width: `${Math.round(Math.min(1, share) * 100)}%` }} />
        </div>
      )}
    </div>
  );
}

interface MainButtonProps {
  icon?: LucideIcon;
  label: string;
  busy?: boolean;
  busyLabel?: string;
  disabled?: boolean;
  submit?: boolean;
  onClick?: () => void;
}

export function MainButton({ icon: Icon = Download, label, busy, busyLabel, disabled, submit, onClick }: MainButtonProps) {
  return (
    <button
      type={submit ? "submit" : "button"}
      onClick={onClick}
      disabled={disabled || busy}
      className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-6 py-2.5 text-sm font-semibold text-white shadow-md shadow-rose-600/20 hover:bg-rose-500 disabled:opacity-40 sm:w-auto"
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Icon className="h-4 w-4" aria-hidden="true" />}
      <span>{busy ? (busyLabel ?? label) : label}</span>
    </button>
  );
}

export function QuietButton({ icon: Icon, label, onClick, disabled, className = "" }: { icon?: LucideIcon; label: string; onClick: () => void; disabled?: boolean; className?: string }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={`${quietButton} ${className}`}>
      {Icon && <Icon className="h-4 w-4" aria-hidden="true" />}
      <span>{label}</span>
    </button>
  );
}

export function Finished({ message, children, onDownload, onReset, resetLabel }: { message: string; children?: React.ReactNode; onDownload?: () => void; onReset: () => void; resetLabel: string }) {
  return (
    <div className="space-y-3">
      <ToolSuccessAlert message={message} />
      {children}
      <div className="flex flex-col gap-2 sm:flex-row">
        {onDownload && <QuietButton icon={Download} label="Download again" onClick={onDownload} />}
        <QuietButton label={resetLabel} onClick={onReset} />
      </div>
    </div>
  );
}
