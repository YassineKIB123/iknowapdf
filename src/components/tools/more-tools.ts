import { Contrast, Crop, EyeOff, FileDiff, FileSearch, Hash, ImageDown, Images, Layers2, LockKeyhole, RefreshCw, Scaling, Wrench, type LucideIcon } from "lucide-react";
import type { MoreToolId } from "@/lib/i18n/translations";

const COLORS = {
  emerald: { menu: "text-emerald-500", icon: "text-emerald-600 dark:text-emerald-400", box: "bg-emerald-50 border-emerald-100 dark:bg-emerald-950/40 dark:border-emerald-900/50" },
  blue: { menu: "text-blue-500", icon: "text-blue-600 dark:text-blue-400", box: "bg-blue-50 border-blue-100 dark:bg-blue-950/40 dark:border-blue-900/50" },
  amber: { menu: "text-amber-500", icon: "text-amber-600 dark:text-amber-400", box: "bg-amber-50 border-amber-100 dark:bg-amber-950/40 dark:border-amber-900/50" },
  slate: { menu: "text-slate-500", icon: "text-slate-600 dark:text-slate-300", box: "bg-slate-100 border-slate-200 dark:bg-slate-800/60 dark:border-slate-700" },
  violet: { menu: "text-violet-500", icon: "text-violet-600 dark:text-violet-400", box: "bg-violet-50 border-violet-100 dark:bg-violet-950/40 dark:border-violet-900/50" },
  indigo: { menu: "text-indigo-500", icon: "text-indigo-600 dark:text-indigo-400", box: "bg-indigo-50 border-indigo-100 dark:bg-indigo-950/40 dark:border-indigo-900/50" },
  orange: { menu: "text-orange-500", icon: "text-orange-600 dark:text-orange-400", box: "bg-orange-50 border-orange-100 dark:bg-orange-950/40 dark:border-orange-900/50" },
  teal: { menu: "text-teal-500", icon: "text-teal-600 dark:text-teal-400", box: "bg-teal-50 border-teal-100 dark:bg-teal-950/40 dark:border-teal-900/50" },
  cyan: { menu: "text-cyan-500", icon: "text-cyan-600 dark:text-cyan-400", box: "bg-cyan-50 border-cyan-100 dark:bg-cyan-950/40 dark:border-cyan-900/50" },
  pink: { menu: "text-pink-500", icon: "text-pink-600 dark:text-pink-400", box: "bg-pink-50 border-pink-100 dark:bg-pink-950/40 dark:border-pink-900/50" },
};

export interface MoreTool {
  id: MoreToolId;
  href: string;
  category: "organize" | "convert" | "scan_edit";
  formats: string[];
  icon: LucideIcon;
  color: (typeof COLORS)[keyof typeof COLORS];
}

/** Tools listed in the menu, the home page and the footer after the first ones. Names are in `t.moreTools`. */
export const MORE_TOOLS: MoreTool[] = [
  { id: "protectPdf", href: "/tools/protect-pdf", category: "scan_edit", formats: [".PDF"], icon: LockKeyhole, color: COLORS.emerald },
  { id: "redactPdf", href: "/tools/redact-pdf", category: "scan_edit", formats: [".PDF"], icon: EyeOff, color: COLORS.slate },
  { id: "ocrPdf", href: "/tools/ocr-pdf", category: "scan_edit", formats: [".PDF"], icon: FileSearch, color: COLORS.violet },
  { id: "comparePdf", href: "/tools/compare-pdf", category: "scan_edit", formats: [".PDF"], icon: FileDiff, color: COLORS.indigo },
  { id: "pageNumbers", href: "/tools/add-page-numbers", category: "organize", formats: [".PDF"], icon: Hash, color: COLORS.blue },
  { id: "cropPdf", href: "/tools/crop-pdf", category: "organize", formats: [".PDF"], icon: Crop, color: COLORS.orange },
  { id: "repairPdf", href: "/tools/repair-pdf", category: "organize", formats: [".PDF"], icon: Wrench, color: COLORS.amber },
  { id: "flattenPdf", href: "/tools/flatten-pdf", category: "organize", formats: [".PDF"], icon: Layers2, color: COLORS.teal },
  { id: "grayscalePdf", href: "/tools/grayscale-pdf", category: "organize", formats: [".PDF"], icon: Contrast, color: COLORS.slate },
  { id: "extractImages", href: "/tools/extract-images", category: "convert", formats: [".PDF", ".JPG", ".PNG"], icon: Images, color: COLORS.cyan },
  { id: "resizeImage", href: "/tools/resize-image", category: "convert", formats: [".JPG", ".PNG", ".WEBP"], icon: Scaling, color: COLORS.pink },
  { id: "cropImage", href: "/tools/crop-image", category: "convert", formats: [".JPG", ".PNG", ".WEBP"], icon: ImageDown, color: COLORS.orange },
  { id: "convertImage", href: "/tools/convert-image", category: "convert", formats: [".JPG", ".PNG", ".WEBP", ".HEIC"], icon: RefreshCw, color: COLORS.emerald },
];
