"use client";

import React from "react";
import type { FormField } from "@/lib/pdf/editor/fields";

interface FieldBoxProps {
  field: FormField;
  value: string;
  unit: number;
  /** Other tools draw over the fields. */
  active: boolean;
  onChange: (value: string, typed: boolean) => void;
}

/** A form field of the PDF, ready to be filled in. */
export function FieldBox({ field, value, unit, active, onChange }: FieldBoxProps) {
  const { x, y, width, height, kind, name, locked } = field;
  const box: React.CSSProperties = { left: x * unit, top: y * unit, width: width * unit, height: height * unit };
  const look = `absolute ${locked ? "" : "bg-sky-500/10 hover:bg-sky-500/20 focus:bg-sky-500/20"} ${active && !locked ? "" : "pointer-events-none"} rounded-none border-0 outline-none focus:ring-1 focus:ring-sky-500`;
  const shared = { "data-field": true, "aria-label": name, disabled: locked, title: locked ? undefined : name };

  if (kind === "check" || kind === "radio") {
    const on = value === field.on;
    return (
      <button type="button" role={kind === "radio" ? "radio" : "checkbox"} aria-checked={on} {...shared} style={box} onClick={() => onChange(on && kind === "check" ? "" : field.on, false)} className={`${look} flex cursor-pointer items-center justify-center`}>
        {on && (
          <svg viewBox="0 0 10 10" className="h-[80%] w-[80%]" aria-hidden="true">
            {kind === "radio" ? <circle cx="5" cy="5" r="2.8" fill="#000" /> : <path d="M1.8 5.4 4.1 7.8 8.4 2.2" fill="none" stroke="#000" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />}
          </svg>
        )}
      </button>
    );
  }
  const text: React.CSSProperties = { ...box, fontSize: field.size * unit, color: field.color, textAlign: field.align, padding: `0 ${2 * unit}px`, lineHeight: field.multiline ? 1.2 : "normal" };
  if (kind === "choice" && field.options.length) {
    const known = field.options.some((o) => o.value === value);
    return (
      <select {...shared} value={value} onChange={(e) => onChange(e.target.value, false)} style={text} className={`${look} appearance-none font-sans`}>
        {!field.options.some((o) => o.value === "") && <option value="" />}
        {!known && value && <option value={value}>{value}</option>}
        {field.options.map((o, i) => (
          <option key={i} value={o.value}>{o.label}</option>
        ))}
      </select>
    );
  }
  if (field.multiline) return <textarea {...shared} value={value} maxLength={field.maxLength || undefined} onChange={(e) => onChange(e.target.value, true)} style={{ ...text, padding: 2 * unit }} className={`${look} resize-none font-sans`} />;
  if (field.comb) {
    const cell = (width * unit) / field.maxLength;
    Object.assign(text, { fontFamily: "monospace", letterSpacing: `calc(${cell}px - 1ch)`, padding: 0, paddingLeft: `calc((${cell}px - 1ch) / 2)`, textAlign: "left", overflow: "hidden" });
  }
  return <input type="text" autoComplete="off" {...shared} value={value} maxLength={field.maxLength || undefined} onChange={(e) => onChange(e.target.value, true)} style={text} className={`${look} font-sans`} />;
}
