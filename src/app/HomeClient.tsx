"use client";

import React, { useState, useMemo, useEffect, useRef } from "react";
import Link from "next/link";
import {
  Camera,
  PenLine,
  Files,
  RefreshCw,
  Split,
  RotateCw,
  Image as ImageIcon,
  LockOpen,
  ScanText,
  FileImage,
  Search,
  Zap,
  ShieldCheck,
  Globe,
  Layers,
  Sparkles,
  ArrowRight,
  Sun,
  Moon,
  ChevronDown,
  Minimize2,
  HelpCircle,
  LayoutGrid,
  Download,
  X,
  Laptop,
  Stamp,
  ShieldAlert,
  FileEdit,
  UploadCloud,
  FileText,
  CheckCircle2,
  ArrowDownUp,
} from "lucide-react";
import { BuyCoffeeButton } from "@/components/common/BuyCoffeeModal";
import { DICTIONARY } from "@/lib/i18n/translations";
import { MORE_TOOLS, type MoreTool } from "@/components/tools/more-tools";
import { useLanguage } from "@/context/LanguageContext";
import { CONVERT_ACCEPT, pickerTypes, toolOpens } from "@/lib/file-types";
import { useEarlyFiles } from "@/lib/use-early-files";
import { getLanguageHref, toolHref, LOCALE_NATIVE_NAMES, type AnyLocale } from "@/lib/seo/site-index";

type CategoryFilter = "all" | "popular" | "scan_edit" | "organize" | "convert";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

declare global {
  interface Window {
    __pdfStudioPendingFiles?: File[] | null;
  }
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

const HOMEPAGE_FAQS = [
  {
    question: "How do your PDF tools work 100% client-side?",
    answer:
      "Our tools run open-source PDF engines (pdf-lib, PDF.js) and HTML5 Canvas directly inside your browser tab. Your files are processed entirely in your computer's local memory and never transmitted over the internet to a remote server.",
  },
  {
    question: "Are my documents uploaded, tracked, or stored anywhere?",
    answer:
      "Zero bytes are uploaded. We do not operate document storage servers, and there is zero cloud logging. When you close or refresh your browser tab, the document buffer is immediately purged from RAM.",
  },
  {
    question: "Is there any limit on file size or number of pages?",
    answer:
      "Unlike traditional online converters that cap free users at 10 MB or 20 pages, our client-side architecture has no artificial paywalls or limits. As long as your computer or smartphone has sufficient memory, you can process files of any size.",
  },
  {
    question: "Can I use iKnowAPDF without an internet connection?",
    answer:
      "Yes. Once this web app finishes loading in your browser, our offline Service Worker caches the core scripts and assets. You can disconnect your Wi-Fi and continue scanning, compressing, merging, and signing documents offline.",
  },
  {
    question: "Do you add any watermark to my exported PDF documents?",
    answer:
      "Never. All tools generate clean, professional, watermark-free documents in standard ISO 32000-1 PDF format.",
  },
];

const POPULAR_PSEO_LINKS = [
  { href: "/pdf-tools", label: "All PDF tools & guides" },
  { href: "/compress-pdf-under-100kb", label: "Compress PDF to 100KB" },
  { href: "/compress-pdf-under-200kb", label: "Compress PDF to 200KB" },
  { href: "/compress-pdf-under-500kb", label: "Compress PDF to 500KB" },
  { href: "/compress-pdf-under-1mb", label: "Compress PDF to 1MB" },
  { href: "/compress-pdf-under-50kb", label: "Compress PDF to 50KB" },
  { href: "/compress-pdf-under-20kb", label: "Compress PDF to 20KB" },
  { href: "/tools/compress-image", label: "Compress image to a target size" },
  { href: "/tools/unlock-pdf", label: "Remove password from PDF" },
  { href: "/tools/heic-to-jpg", label: "HEIC to JPG" },
  { href: "/tools/image-to-text", label: "Image to text (OCR)" },
  { href: "/tools/organize-pdf", label: "Reorder, delete or extract PDF pages" },
  { href: "/tools/protect-pdf", label: "Password protect a PDF" },
  { href: "/tools/add-page-numbers", label: "Add page numbers to a PDF" },
  { href: "/tools/redact-pdf", label: "Redact a PDF" },
  { href: "/tools/ocr-pdf", label: "Make a scanned PDF searchable" },
  { href: "/compress-image-to-20kb", label: "Compress image to 20KB" },
  { href: "/compress-image-to-50kb", label: "Compress image to 50KB" },
  { href: "/compress-image-to-100kb", label: "Compress image to 100KB" },
  { href: "/compress-pdf-lossless-quality", label: "Compress PDF without losing quality" },
  { href: "/compress-pdf-for-email", label: "Compress PDF for email" },
  { href: "/pdf-to-word", label: "PDF to Word" },
  { href: "/word-to-pdf", label: "Word to PDF" },
  { href: "/jpg-to-pdf", label: "JPG to PDF" },
  { href: "/pdf-to-jpg", label: "PDF to JPG" },
  { href: "/edit-pdf-without-watermark", label: "Edit PDF without watermark" },
  { href: "/sign-pdf-on-iphone", label: "Sign PDF on iPhone" },
  { href: "/scan-pdf-on-android", label: "Scan to PDF on Android" },
];

const IN_MENU = ["compress-pdf", "merge-pdf", "split-pdf", "rotate-pdf", "convert", "images-to-pdf", "pdf-to-images", "edit-pdf", "scan", "sign-pdf"].map((name) => `/tools/${name}`);

const HOME_LANGS: AnyLocale[] = ["en", "fr", "es", "ru", "ar"];

export default function HomeClient() {
  const [searchQuery, setSearchQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState<CategoryFilter>("all");
  const {
    language: selectedLanguage,
    theme,
    toggleTheme,
  } = useLanguage();
  const [isLangOpen, setIsLangOpen] = useState(false);
  const [isMegaMenuOpen, setIsMegaMenuOpen] = useState(false);
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(null);

  // Hero Dropzone States & Ref to the Main Tools Section below
  const [droppedFiles, setDroppedFiles] = useState<File[]>([]);
  const [isDraggingHero, setIsDraggingHero] = useState(false);
  const heroFileInputRef = useRef<HTMLInputElement>(null);
  const toolsSectionRef = useRef<HTMLDivElement>(null);

  // PWA Install Prompt States
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showInstallHelp, setShowInstallHelp] = useState(false);

  const langDropdownRef = useRef<HTMLDivElement>(null);
  const megaMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    return () => window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
  }, []);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (langDropdownRef.current && !langDropdownRef.current.contains(e.target as Node)) {
        setIsLangOpen(false);
      }
      if (megaMenuRef.current && !megaMenuRef.current.contains(e.target as Node)) {
        setIsMegaMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const toggleFaq = (idx: number) => {
    setOpenFaqIndex(openFaqIndex === idx ? null : idx);
  };

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === "accepted") {
        setDeferredPrompt(null);
      }
    } else {
      setShowInstallHelp(true);
    }
  };

  // When a PDF or Image is dropped/selected, save it and smoothly scroll right down to the Tools Grid below!
  const handleHeroFilesPicked = (fileList: FileList | File[]) => {
    const arr = Array.from(fileList);
    if (arr.length === 0) return;
    setDroppedFiles(arr);
    setActiveCategory("all");
    setSearchQuery("");
    window.__pdfStudioPendingFiles = arr;
    setTimeout(() => {
      toolsSectionRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }, 80);
  };
  useEarlyFiles(heroFileInputRef, handleHeroFilesPicked);

  const t = DICTIONARY[selectedLanguage] || DICTIONARY.EN;
  const isRTL = selectedLanguage === "AR";
  const toolUrl = (path: string) => toolHref(path, selectedLanguage.toLowerCase() as AnyLocale);

  const toolsDirectory = useMemo(
    () => [
      {
        id: "edit",
        title: t.tools.editTitle,
        description: t.tools.editDesc,
        href: "/tools/edit-pdf",
        formats: [".PDF"],
        category: "scan_edit" as const,
        popular: true,
        icon: FileEdit,
        iconBg: "bg-rose-50 border-rose-100 dark:bg-rose-950/40 dark:border-rose-900/50",
        iconColor: "text-rose-600 dark:text-rose-400",
      },
      {
        id: "scan",
        title: t.tools.scanTitle,
        description: t.tools.scanDesc,
        href: "/tools/scan",
        formats: [".PDF", ".JPG"],
        category: "scan_edit" as const,
        popular: true,
        icon: Camera,
        iconBg: "bg-rose-50 border-rose-100 dark:bg-rose-950/40 dark:border-rose-900/50",
        iconColor: "text-rose-600 dark:text-rose-400",
      },
      {
        id: "compress",
        title: t.tools.compressTitle,
        description: t.tools.compressDesc,
        href: "/tools/compress-pdf",
        formats: [".PDF"],
        category: "organize" as const,
        popular: true,
        icon: Minimize2,
        iconBg: "bg-orange-50 border-orange-100 dark:bg-orange-950/40 dark:border-orange-900/50",
        iconColor: "text-orange-600 dark:text-orange-400",
      },
      {
        id: "sign",
        title: t.tools.signTitle,
        description: t.tools.signDesc,
        href: "/tools/sign-pdf",
        formats: [".PDF"],
        category: "scan_edit" as const,
        popular: true,
        icon: PenLine,
        iconBg: "bg-emerald-50 border-emerald-100 dark:bg-emerald-950/40 dark:border-emerald-900/50",
        iconColor: "text-emerald-600 dark:text-emerald-400",
      },
      {
        id: "merge",
        title: t.tools.mergeTitle,
        description: t.tools.mergeDesc,
        href: "/tools/merge-pdf",
        formats: [".PDF"],
        category: "organize" as const,
        popular: true,
        icon: Files,
        iconBg: "bg-red-50 border-red-100 dark:bg-red-950/40 dark:border-red-900/50",
        iconColor: "text-red-600 dark:text-red-400",
      },
      {
        id: "convert",
        title: t.tools.convertTitle,
        description: t.tools.convertDesc,
        href: "/tools/convert",
        formats: [".DOCX", ".XLSX", ".PPTX"],
        category: "convert" as const,
        popular: true,
        icon: RefreshCw,
        iconBg: "bg-indigo-50 border-indigo-100 dark:bg-indigo-950/40 dark:border-indigo-900/50",
        iconColor: "text-indigo-600 dark:text-indigo-400",
      },
      {
        id: "split",
        title: t.tools.splitTitle,
        description: t.tools.splitDesc,
        href: "/tools/split-pdf",
        formats: [".PDF"],
        category: "organize" as const,
        icon: Split,
        iconBg: "bg-blue-50 border-blue-100 dark:bg-blue-950/40 dark:border-blue-900/50",
        iconColor: "text-blue-600 dark:text-blue-400",
      },
      {
        id: "rotate",
        title: t.tools.rotateTitle,
        description: t.tools.rotateDesc,
        href: "/tools/rotate-pdf",
        formats: [".PDF"],
        category: "organize" as const,
        icon: RotateCw,
        iconBg: "bg-amber-50 border-amber-100 dark:bg-amber-950/40 dark:border-amber-900/50",
        iconColor: "text-amber-600 dark:text-amber-400",
      },
      {
        id: "organize-pdf",
        title: t.site.organizePdf,
        description: t.site.organizePdfDesc,
        href: "/tools/organize-pdf",
        formats: [".PDF"],
        category: "organize" as const,
        popular: false,
        icon: ArrowDownUp,
        iconBg: "bg-blue-50 border-blue-100 dark:bg-blue-950/40 dark:border-blue-900/50",
        iconColor: "text-blue-600 dark:text-blue-400",
      },
      {
        id: "images-to-pdf",
        title: t.tools.imagesToPdfTitle,
        description: t.tools.imagesToPdfDesc,
        href: "/tools/images-to-pdf",
        formats: [".JPG", ".PNG", ".WEBP"],
        category: "convert" as const,
        icon: ImageIcon,
        iconBg: "bg-violet-50 border-violet-100 dark:bg-violet-950/40 dark:border-violet-900/50",
        iconColor: "text-violet-600 dark:text-violet-400",
      },
      {
        id: "watermark",
        title: t.tools.watermarkTitle,
        description: t.tools.watermarkDesc,
        href: "/tools/watermark-pdf",
        formats: [".PDF"],
        category: "scan_edit" as const,
        popular: false,
        icon: Stamp,
        iconBg: "bg-pink-50 border-pink-100 dark:bg-pink-950/40 dark:border-pink-900/50",
        iconColor: "text-pink-600 dark:text-pink-400",
      },
      {
        id: "sanitize",
        title: t.tools.sanitizeTitle,
        description: t.tools.sanitizeDesc,
        href: "/tools/sanitize-pdf",
        formats: [".PDF"],
        category: "scan_edit" as const,
        popular: false,
        icon: ShieldAlert,
        iconBg: "bg-teal-50 border-teal-100 dark:bg-teal-950/40 dark:border-teal-900/50",
        iconColor: "text-teal-600 dark:text-teal-400",
      },
      {
        id: "unlock-pdf",
        title: t.site.unlockPdf,
        description: t.site.unlockPdfDesc,
        href: "/tools/unlock-pdf",
        formats: [".PDF"],
        category: "organize" as const,
        popular: false,
        icon: LockOpen,
        iconBg: "bg-amber-50 border-amber-100 dark:bg-amber-950/40 dark:border-amber-900/50",
        iconColor: "text-amber-600 dark:text-amber-400",
      },
      {
        id: "image-to-text",
        title: t.site.imageToText,
        description: t.site.imageToTextDesc,
        href: "/tools/image-to-text",
        formats: [".JPG", ".PNG", ".PDF", ".TXT"],
        category: "scan_edit" as const,
        popular: false,
        icon: ScanText,
        iconBg: "bg-violet-50 border-violet-100 dark:bg-violet-950/40 dark:border-violet-900/50",
        iconColor: "text-violet-600 dark:text-violet-400",
      },
      {
        id: "heic-to-jpg",
        title: t.site.heicToJpg,
        description: t.site.heicToJpgDesc,
        href: "/tools/heic-to-jpg",
        formats: [".HEIC", ".JPG", ".PDF"],
        category: "convert" as const,
        icon: ImageIcon,
        iconBg: "bg-sky-50 border-sky-100 dark:bg-sky-950/40 dark:border-sky-900/50",
        iconColor: "text-sky-600 dark:text-sky-400",
      },
      {
        id: "compress-image",
        title: t.site.compressImage,
        description: t.site.compressImageDesc,
        href: "/tools/compress-image",
        formats: [".JPG", ".PNG", ".WEBP"],
        category: "convert" as const,
        icon: ImageIcon,
        iconBg: "bg-emerald-50 border-emerald-100 dark:bg-emerald-950/40 dark:border-emerald-900/50",
        iconColor: "text-emerald-600 dark:text-emerald-400",
      },
      {
        id: "pdf-to-images",
        title: t.tools.pdfToImagesTitle,
        description: t.tools.pdfToImagesDesc,
        href: "/tools/pdf-to-images",
        formats: [".PDF", ".ZIP"],
        category: "convert" as const,
        icon: FileImage,
        iconBg: "bg-cyan-50 border-cyan-100 dark:bg-cyan-950/40 dark:border-cyan-900/50",
        iconColor: "text-cyan-600 dark:text-cyan-400",
      },
      ...MORE_TOOLS.map(({ id, href, category, formats, icon, color }) => ({
        id,
        title: t.moreTools[id].title,
        description: t.moreTools[id].desc,
        href,
        formats,
        category,
        popular: false,
        icon,
        iconBg: color.box,
        iconColor: color.icon,
      })),
    ],
    [t]
  );

  /** Tools the menu doesn't name itself. */
  const moreInMenu = (category: MoreTool["category"]) =>
    toolsDirectory
      .filter((tool) => tool.category === category && !IN_MENU.includes(tool.href))
      .map(({ id, href, title, icon: Icon, iconColor }) => (
        <Link
          key={id}
          href={toolUrl(href)}
          onClick={() => setIsMegaMenuOpen(false)}
          className="flex items-center gap-2.5 rounded-lg p-2 text-slate-700 hover:bg-slate-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
        >
          <Icon className={`h-4 w-4 shrink-0 ${iconColor}`} />
          <span className="font-semibold text-xs">{title}</span>
        </Link>
      ));
  const moreInFooter = (category: MoreTool["category"]) =>
    MORE_TOOLS.filter((tool) => tool.category === category).map(({ id, href }) => (
      <li key={id}><Link href={toolUrl(href)} className="hover:text-rose-600">{t.moreTools[id].title}</Link></li>
    ));

  /** With a file dropped, only the tools that can open it are shown. */
  const usableTools = useMemo(
    () => (droppedFiles.length > 0 ? toolsDirectory.filter((tool) => toolOpens(tool.href, droppedFiles)) : toolsDirectory),
    [droppedFiles, toolsDirectory]
  );
  const filesFit = droppedFiles.length > 0 && usableTools.length > 0;
  const countIn = (category: CategoryFilter) =>
    (filesFit ? usableTools : toolsDirectory).filter((tool) => category === "all" || (category === "popular" ? tool.popular : tool.category === category)).length;

  const filteredTools = useMemo(() => {
    return (usableTools.length > 0 ? usableTools : toolsDirectory).filter((tool) => {
      const matchesSearch =
        tool.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
        tool.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
        tool.formats.some((fmt) => fmt.toLowerCase().includes(searchQuery.toLowerCase()));

      if (!matchesSearch) return false;
      if (activeCategory === "all") return true;
      if (activeCategory === "popular") return tool.popular;
      return tool.category === activeCategory;
    });
  }, [searchQuery, activeCategory, toolsDirectory, usableTools]);

  return (
    <div
      dir={isRTL ? "rtl" : "ltr"}
      className="min-h-screen bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100 selection:bg-rose-100 selection:text-rose-900 transition-colors duration-200"
    >
      {/* Top Navbar */}
      <header className="sticky top-0 z-50 border-b border-slate-200/80 bg-white/95 dark:border-slate-800 dark:bg-slate-950/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link href="/" className="flex items-center gap-2.5 shrink-0 mr-4 xl:mr-6">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-600 text-white shadow-xs shadow-rose-600/30">
              <Layers className="h-5 w-5" />
            </div>
            <div className="flex flex-col">
              <span className="text-lg font-black tracking-tight text-slate-900 dark:text-white leading-tight">
                iKnowA<span className="text-rose-600">PDF</span>
              </span>
              <span className="text-[9px] font-bold tracking-widest uppercase text-slate-400 dark:text-slate-500">
                All-in-One Suite
              </span>
            </div>
          </Link>

          <nav className="ms-auto hidden md:flex lg:ms-0 min-w-0 items-center gap-4 xl:gap-5 text-xs font-semibold text-slate-600 dark:text-slate-300">
            {/* One line high: links that don't fit wrap out of sight. All of them are in the menu or the footer. */}
            <div className="hidden h-5 min-w-0 flex-wrap gap-x-4 gap-y-4 overflow-hidden leading-5 *:whitespace-nowrap lg:flex xl:gap-x-5">
              <Link href={toolUrl("/tools/edit-pdf")} className="hover:text-rose-600 transition-colors">
                {t.nav.edit}
              </Link>
              <Link href={toolUrl("/tools/compress-pdf")} className="hover:text-rose-600 transition-colors">
                {t.tools.compressTitle}
              </Link>
              <Link href={toolUrl("/tools/sign-pdf")} className="hover:text-rose-600 transition-colors">
                {t.nav.sign}
              </Link>
              <Link href={toolUrl("/tools/scan")} className="hover:text-rose-600 transition-colors">
                {t.nav.scan}
              </Link>
              <a
                href="https://github.com/YassineKIB123/iknowapdf"
                target="_blank"
                rel="noopener"
                className="hover:text-rose-600 transition-colors font-semibold"
              >
                GitHub
              </a>
              <Link
                href="/blog"
                className="hover:text-rose-600 transition-colors font-semibold"
              >
                {t.site.guides}
              </Link>
            </div>

            <div className="relative shrink-0" ref={megaMenuRef}>
              <button
                type="button"
                onClick={() => setIsMegaMenuOpen(!isMegaMenuOpen)}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 transition-colors font-bold ${
                  isMegaMenuOpen
                    ? "text-rose-600 bg-rose-50 dark:bg-rose-950/40"
                    : "hover:text-rose-600 hover:bg-slate-50 dark:hover:bg-slate-900"
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5 text-rose-600" />
                <span className="whitespace-nowrap">{t.filters.all}</span>
                <ChevronDown
                  className={`h-3 w-3 text-slate-400 transition-transform duration-200 ${
                    isMegaMenuOpen ? "rotate-180 text-rose-600" : ""
                  }`}
                />
              </button>

              {isMegaMenuOpen && (
                <div className="absolute left-1/2 -translate-x-1/2 mt-3 w-[660px] rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900 z-50">
                  <div className="grid grid-cols-3 gap-6">
                    <div className="space-y-3">
                      <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                        {t.footer.organize}
                      </p>
                      <div className="space-y-1">
                        <Link
                          href={toolUrl("/tools/compress-pdf")}
                          onClick={() => setIsMegaMenuOpen(false)}
                          className="flex items-center gap-2.5 rounded-lg p-2 text-slate-700 hover:bg-slate-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
                        >
                          <Minimize2 className="h-4 w-4 text-orange-500" />
                          <span className="font-semibold text-xs">{t.tools.compressTitle}</span>
                        </Link>
                        <Link
                          href={toolUrl("/tools/merge-pdf")}
                          onClick={() => setIsMegaMenuOpen(false)}
                          className="flex items-center gap-2.5 rounded-lg p-2 text-slate-700 hover:bg-slate-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
                        >
                          <Files className="h-4 w-4 text-red-500" />
                          <span className="font-semibold text-xs">{t.tools.mergeTitle}</span>
                        </Link>
                        <Link
                          href={toolUrl("/tools/split-pdf")}
                          onClick={() => setIsMegaMenuOpen(false)}
                          className="flex items-center gap-2.5 rounded-lg p-2 text-slate-700 hover:bg-slate-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
                        >
                          <Split className="h-4 w-4 text-blue-500" />
                          <span className="font-semibold text-xs">{t.tools.splitTitle}</span>
                        </Link>
                        <Link
                          href={toolUrl("/tools/rotate-pdf")}
                          onClick={() => setIsMegaMenuOpen(false)}
                          className="flex items-center gap-2.5 rounded-lg p-2 text-slate-700 hover:bg-slate-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
                        >
                          <RotateCw className="h-4 w-4 text-amber-500" />
                          <span className="font-semibold text-xs">{t.tools.rotateTitle}</span>
                        </Link>
                        {moreInMenu("organize")}
                      </div>
                    </div>

                    <div className="space-y-3">
                      <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                        {t.footer.convert}
                      </p>
                      <div className="space-y-1">
                        <Link
                          href={toolUrl("/tools/convert")}
                          onClick={() => setIsMegaMenuOpen(false)}
                          className="flex items-center gap-2.5 rounded-lg p-2 text-slate-700 hover:bg-slate-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
                        >
                          <RefreshCw className="h-4 w-4 text-indigo-500" />
                          <span className="font-semibold text-xs">{t.tools.convertTitle}</span>
                        </Link>
                        <Link
                          href={toolUrl("/tools/images-to-pdf")}
                          onClick={() => setIsMegaMenuOpen(false)}
                          className="flex items-center gap-2.5 rounded-lg p-2 text-slate-700 hover:bg-slate-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
                        >
                          <ImageIcon className="h-4 w-4 text-violet-500" />
                          <span className="font-semibold text-xs">{t.tools.imagesToPdfTitle}</span>
                        </Link>
                        <Link
                          href={toolUrl("/tools/pdf-to-images")}
                          onClick={() => setIsMegaMenuOpen(false)}
                          className="flex items-center gap-2.5 rounded-lg p-2 text-slate-700 hover:bg-slate-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
                        >
                          <FileImage className="h-4 w-4 text-cyan-500" />
                          <span className="font-semibold text-xs">{t.tools.pdfToImagesTitle}</span>
                        </Link>
                        {moreInMenu("convert")}
                      </div>
                    </div>

                    <div className="space-y-3">
                      <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                        {t.footer.editScan}
                      </p>
                      <div className="space-y-1">
                        <Link
                          href={toolUrl("/tools/edit-pdf")}
                          onClick={() => setIsMegaMenuOpen(false)}
                          className="flex items-center gap-2.5 rounded-lg p-2 text-slate-700 hover:bg-slate-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
                        >
                          <FileEdit className="h-4 w-4 text-rose-500" />
                          <span className="font-semibold text-xs">{t.nav.edit}</span>
                        </Link>
                        <Link
                          href={toolUrl("/tools/scan")}
                          onClick={() => setIsMegaMenuOpen(false)}
                          className="flex items-center gap-2.5 rounded-lg p-2 text-slate-700 hover:bg-slate-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
                        >
                          <Camera className="h-4 w-4 text-rose-500" />
                          <span className="font-semibold text-xs">{t.tools.scanTitle}</span>
                        </Link>
                        <Link
                          href={toolUrl("/tools/sign-pdf")}
                          onClick={() => setIsMegaMenuOpen(false)}
                          className="flex items-center gap-2.5 rounded-lg p-2 text-slate-700 hover:bg-slate-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
                        >
                          <PenLine className="h-4 w-4 text-emerald-500" />
                          <span className="font-semibold text-xs">{t.tools.signTitle}</span>
                        </Link>
                        {moreInMenu("scan_edit")}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </nav>

          {/* Right Controls */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0 ml-2">
            <button
              type="button"
              onClick={handleInstallClick}
              title={t.nav.installApp}
              aria-label={t.nav.installApp}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 text-white hover:bg-slate-800 dark:bg-rose-600 dark:hover:bg-rose-500 px-3.5 py-1.5 text-xs font-bold transition-all shadow-xs"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">{t.nav.installApp}</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle theme"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white transition-colors"
            >
              {theme === "light" ? (
                <Moon className="h-4 w-4" />
              ) : (
                <Sun className="h-4 w-4 text-amber-400" />
              )}
            </button>

            <div className="relative hidden xl:block w-40">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                placeholder={t.nav.searchPlaceholder}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:border-rose-500 focus:bg-white focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-white dark:placeholder-slate-500"
              />
            </div>

            <div className="relative" ref={langDropdownRef}>
              <button
                type="button"
                onClick={() => setIsLangOpen(!isLangOpen)}
                className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
              >
                <Globe className="h-3.5 w-3.5 text-slate-500" />
                <span>{selectedLanguage}</span>
                <ChevronDown className="h-3 w-3 text-slate-400" />
              </button>

              {isLangOpen && (
                <div className="absolute right-0 mt-1.5 w-32 rounded-xl border border-slate-200 bg-white py-1.5 shadow-lg dark:border-slate-800 dark:bg-slate-900 z-50">
                  {HOME_LANGS.map((code) => (
                    <Link
                      key={code}
                      href={getLanguageHref("/", code)}
                      hrefLang={code}
                      onClick={() => setIsLangOpen(false)}
                      className={`flex w-full items-center justify-between px-3 py-1.5 text-xs font-medium transition-colors ${
                        selectedLanguage === code.toUpperCase()
                          ? "bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400 font-bold"
                          : "text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800"
                      }`}
                    >
                      <span>{LOCALE_NATIVE_NAMES[code]}</span>
                      <span className="font-mono text-[10px] text-slate-400">{code.toUpperCase()}</span>
                    </Link>
                  ))}
                </div>
              )}
            </div>

            <BuyCoffeeButton variant="navbar" />
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="mx-auto max-w-7xl px-4 pt-10 pb-20 sm:px-6 lg:px-8">
        {/* Hero Section */}
        <div className="mx-auto max-w-4xl text-center space-y-5">
          <h1 className="text-4xl font-extrabold tracking-tight sm:text-5xl lg:text-6xl text-slate-900 dark:text-white">
            {t.hero.titleStart}{" "}
            <span className="text-rose-600">{t.hero.titleHighlight}</span>
          </h1>

          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 max-w-2xl mx-auto leading-relaxed">
            {t.hero.subtitle}
          </p>

          {/* ================================================================ */}
          {/* HERO "DROP PDF" DROPZONE (SCROLLS TO MAIN TOOLS BELOW)    */}
          {/* ================================================================ */}
          <div className="pt-2 max-w-2xl mx-auto">
            <input
              ref={heroFileInputRef}
              id="hero-file"
              type="file"
              accept={pickerTypes(CONVERT_ACCEPT)}
              multiple
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  handleHeroFilesPicked(e.target.files);
                  e.target.value = "";
                }
              }}
              className="hidden"
            />

            <label
              htmlFor="hero-file"
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDraggingHero(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDraggingHero(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDraggingHero(false);
                if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                  handleHeroFilesPicked(e.dataTransfer.files);
                }
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  heroFileInputRef.current?.click();
                }
              }}
              className={`group relative block overflow-hidden rounded-3xl border-2 border-dashed p-7 sm:p-9 transition-all duration-300 cursor-pointer shadow-lg ${
                isDraggingHero
                  ? "border-rose-500 bg-rose-50/90 scale-[1.01] shadow-rose-500/20 dark:border-rose-500 dark:bg-rose-950/30"
                  : "border-rose-300/90 bg-gradient-to-br from-rose-50/70 via-white to-orange-50/50 hover:border-rose-500 hover:shadow-xl hover:shadow-rose-500/10 dark:border-rose-900/60 dark:from-slate-900 dark:via-slate-900 dark:to-rose-950/20"
              }`}
            >
              {/* Subtle decorative background glow */}
              <div className="pointer-events-none absolute -right-12 -top-12 h-36 w-36 rounded-full bg-rose-500/10 blur-2xl transition-transform group-hover:scale-125" />
              <div className="pointer-events-none absolute -bottom-12 -left-12 h-36 w-36 rounded-full bg-orange-500/10 blur-2xl transition-transform group-hover:scale-125" />

              <div className="relative flex flex-col items-center justify-center space-y-3.5">
                <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-rose-600 to-orange-500 text-white shadow-md shadow-rose-600/25 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3">
                  <UploadCloud className="h-8 w-8" />
                </div>

                <div className="space-y-1">
                  <h2 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white">{t.drop.title}</h2>
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">{t.drop.hint}</p>
                </div>

                <div className="pt-1 flex flex-wrap items-center justify-center gap-3">
                  <span className="inline-flex items-center gap-2 rounded-xl bg-rose-600 group-hover:bg-rose-500 px-5 py-2.5 text-xs sm:text-sm font-bold text-white shadow-sm shadow-rose-600/20 transition-all">
                    <FileText className="h-4 w-4" />
                    <span>{t.drop.button}</span>
                    <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 rtl:rotate-180" />
                  </span>
                </div>
              </div>
            </label>
          </div>

          {/* ================================================================ */}
          {/* MAIN TOOLS SECTION ANCHOR (AUTO-SCROLL TARGET WHEN FILE DROPPED) */}
          {/* ================================================================ */}
          <div ref={toolsSectionRef} className="pt-4 scroll-mt-20 space-y-4">
            {/* Compact Active File Pill right above the main tools when a file is dropped */}
            {droppedFiles.length > 0 && (
              <div className={`mx-auto flex max-w-2xl flex-wrap items-center justify-between gap-3 rounded-2xl border-2 px-4 py-3 text-start shadow-md ${filesFit ? "border-emerald-500/80 bg-emerald-50/90 dark:bg-emerald-950/40" : "border-amber-500/80 bg-amber-50/90 dark:bg-amber-950/40"}`}>
                <div className="flex items-center gap-2.5 min-w-0">
                  {filesFit ? <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" /> : <HelpCircle className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />}
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white truncate">
                      {droppedFiles[0].name}
                      {droppedFiles.length > 1 && ` (+${droppedFiles.length - 1})`}
                      <span className="ms-2 font-mono text-[11px] font-normal text-slate-500">
                        ({formatFileSize(droppedFiles.reduce((a, f) => a + f.size, 0))})
                      </span>
                    </p>
                    <p role="status" className={`text-[11px] font-semibold ${filesFit ? "text-emerald-700 dark:text-emerald-300" : "text-amber-800 dark:text-amber-300"}`}>
                      {filesFit ? t.drop.ready : t.drop.noTool}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => heroFileInputRef.current?.click()}
                    className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                  >
                    {t.drop.change}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDroppedFiles([]);
                      window.__pdfStudioPendingFiles = null;
                    }}
                    className="rounded-lg border border-emerald-200 bg-white p-1 text-slate-500 hover:text-red-600"
                    title={t.common.clear}
                    aria-label={t.common.clear}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setActiveCategory("all")}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all ${
                  activeCategory === "all"
                    ? "bg-rose-600 text-white shadow-xs"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                }`}
              >
                {t.filters.all} ({countIn("all")})
              </button>

              <button
                type="button"
                onClick={() => setActiveCategory("popular")}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all ${
                  activeCategory === "popular"
                    ? "bg-rose-600 text-white shadow-xs"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                }`}
              >
                {t.filters.popular} ({countIn("popular")})
              </button>

              <button
                type="button"
                onClick={() => setActiveCategory("scan_edit")}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all ${
                  activeCategory === "scan_edit"
                    ? "bg-rose-600 text-white shadow-xs"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                }`}
              >
                {t.filters.scan_edit} ({countIn("scan_edit")})
              </button>

              <button
                type="button"
                onClick={() => setActiveCategory("organize")}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all ${
                  activeCategory === "organize"
                    ? "bg-rose-600 text-white shadow-xs"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                }`}
              >
                {t.filters.organize} ({countIn("organize")})
              </button>

              <button
                type="button"
                onClick={() => setActiveCategory("convert")}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all ${
                  activeCategory === "convert"
                    ? "bg-rose-600 text-white shadow-xs"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                }`}
              >
                {t.filters.convert} ({countIn("convert")})
              </button>
            </div>
          </div>
        </div>

        {/* Tool Cards Responsive Grid */}
        <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
          {filteredTools.map((tool) => {
            const Icon = tool.icon;
            return (
              <Link
                key={tool.id}
                href={toolUrl(tool.href)}
                onClick={() => {
                  if (typeof window !== "undefined" && filesFit) {
                    window.__pdfStudioPendingFiles = droppedFiles;
                  }
                }}
                className={`group relative flex flex-col justify-between rounded-2xl border bg-white p-5 shadow-xs transition-all duration-200 hover:-translate-y-1 hover:shadow-md dark:bg-slate-900/60 ${
                  filesFit
                    ? "border-rose-300 ring-2 ring-rose-500/15 hover:border-rose-500 dark:border-rose-800"
                    : "border-slate-200/90 hover:border-slate-300 dark:border-slate-800/80 dark:hover:border-slate-700"
                }`}
              >
                <div>
                  <div className="flex items-start justify-between mb-3.5">
                    <div
                      className={`flex h-11 w-11 items-center justify-center rounded-xl border ${tool.iconBg} ${tool.iconColor} transition-transform group-hover:scale-105`}
                    >
                      <Icon className="h-5 w-5" />
                    </div>

                    {tool.popular && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white shadow-xs shadow-orange-500/20">
                        <Sparkles className="h-2.5 w-2.5" />
                        <span>{t.drop.popular}</span>
                      </span>
                    )}
                  </div>

                  <h2 className="text-base font-bold text-slate-900 dark:text-white group-hover:text-rose-600 transition-colors">
                    {tool.title}
                  </h2>
                  <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {tool.description}
                  </p>
                </div>

                <div className="mt-5 flex items-center justify-between border-t border-slate-100 dark:border-slate-800 pt-3">
                  <div className="flex items-center gap-1.5">
                    {tool.formats.map((fmt) => (
                      <span
                        key={fmt}
                        className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-slate-500 dark:text-slate-400 uppercase"
                      >
                        {fmt}
                      </span>
                    ))}
                  </div>

                  <ArrowRight
                    className={`h-3.5 w-3.5 text-slate-300 dark:text-slate-600 transition-transform group-hover:text-rose-600 ${
                      isRTL ? "group-hover:-translate-x-1 rotate-180" : "group-hover:translate-x-1"
                    }`}
                  />
                </div>
              </Link>
            );
          })}
        </div>

        {/* TRUST SECTION */}
        <section className="mt-20 border-t border-slate-200/80 dark:border-slate-800 pt-16">
          <div className="text-center max-w-2xl mx-auto mb-10">
            <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white">
              {t.trust.title}
            </h2>
            <p className="mt-2 text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              {t.trust.subtitle}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-100 dark:bg-emerald-950/40 dark:border-emerald-900/50 mb-3">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">{t.trust.zeroUploads}</h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {t.trust.zeroUploadsDesc}
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-600 border border-amber-100 dark:bg-amber-950/40 dark:border-amber-900/50 mb-3">
                <Zap className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">{t.trust.speed}</h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {t.trust.speedDesc}
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-50 text-rose-600 border border-rose-100 dark:bg-rose-950/40 dark:border-rose-900/50 mb-3">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">{t.trust.privacy}</h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {t.trust.privacyDesc}
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 border border-blue-100 dark:bg-blue-950/40 dark:border-blue-900/50 mb-3">
                <Globe className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">{t.trust.portability}</h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {t.trust.portabilityDesc}
              </p>
            </div>
          </div>
        </section>

        {/* HOMEPAGE FAQ SECTION */}
        <section className="mt-16 rounded-2xl border border-slate-200 bg-white p-6 sm:p-10 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2.5 mb-2">
            <HelpCircle className="h-6 w-6 text-rose-600" />
            <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white">{t.faq?.homepageHeading || "Frequently Asked Questions"}</h2>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mb-8">
            Everything you need to know about our privacy-first, client-side PDF tools.
          </p>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {(t.faq?.homepageFaqs || HOMEPAGE_FAQS).map((faq, idx) => {
              const isOpen = openFaqIndex === idx;
              return (
                <div key={idx} className="py-4">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => toggleFaq(idx)}
                    className="flex w-full items-center justify-between text-left text-sm sm:text-base font-bold text-slate-900 dark:text-white hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                  >
                    <span>{faq.question}</span>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 ${
                        isOpen ? "rotate-180 text-rose-600 dark:text-rose-400" : ""
                      }`}
                    />
                  </button>
                  <p
                    hidden={!isOpen}
                    className="mt-3 text-xs sm:text-sm leading-relaxed text-slate-600 dark:text-slate-400"
                  >
                    {faq.answer}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {/* FORMATS BADGE BAR */}
        <section className="mt-12 rounded-2xl border border-slate-200 bg-slate-50/70 p-6 dark:border-slate-800 dark:bg-slate-900/40">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4 mb-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {t.formats.title}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.formats.subtitle}
              </p>
            </div>
            <span className="rounded-full bg-white dark:bg-slate-800 px-3 py-1 font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
              {t.formats.badge}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-center">
            <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-850 dark:bg-slate-900">
              <span className="font-mono text-xs font-bold text-rose-600">PDF</span>
              <p className="text-[10px] text-slate-400 mt-0.5">Read & Compile</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-850 dark:bg-slate-900">
              <span className="font-mono text-xs font-bold text-blue-600">DOCX</span>
              <p className="text-[10px] text-slate-400 mt-0.5">Word Parser</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-850 dark:bg-slate-900">
              <span className="font-mono text-xs font-bold text-emerald-600">XLSX</span>
              <p className="text-[10px] text-slate-400 mt-0.5">Spreadsheets</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-850 dark:bg-slate-900">
              <span className="font-mono text-xs font-bold text-amber-600">PPTX</span>
              <p className="text-[10px] text-slate-400 mt-0.5">Presentations</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-850 dark:bg-slate-900">
              <span className="font-mono text-xs font-bold text-purple-600">JPG / PNG</span>
              <p className="text-[10px] text-slate-400 mt-0.5">Lossless Raster</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-850 dark:bg-slate-900">
              <span className="font-mono text-xs font-bold text-slate-600 dark:text-slate-300">TXT / MD</span>
              <p className="text-[10px] text-slate-400 mt-0.5">Clean Text</p>
            </div>
          </div>
        </section>

        {/* PSEO INTERNAL LINKING HUB ON HOMEPAGE */}
        <section className="mt-12 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2 mb-4">
            <Sparkles className="h-4 w-4 text-rose-600" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Popular Document Workflows & Presets
            </h3>
          </div>
          <div className="flex flex-wrap gap-2">
            {POPULAR_PSEO_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-rose-400 hover:bg-white hover:text-rose-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300 transition-colors"
              >
                <span>{item.label}</span>
                <ArrowRight className="h-3 w-3 text-slate-400" />
              </Link>
            ))}
          </div>
        </section>
      </main>

      {/* FOOTER */}
      <footer className="border-t border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 py-12 text-xs text-slate-600 dark:text-slate-400">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 gap-8 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-5">
            <div className="lg:col-span-2 space-y-3">
              <div className="flex items-center gap-2">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-600 text-white">
                  <Layers className="h-4 w-4" />
                </div>
                <span className="text-base font-black tracking-tight text-slate-900 dark:text-white">
                  iKnowA<span className="text-rose-600">PDF</span>
                </span>
              </div>
              <p className="text-slate-500 dark:text-slate-400 max-w-sm leading-relaxed">
                {t.footer.desc}
              </p>
            </div>

            <div className="space-y-2.5">
              <p className="font-bold uppercase tracking-wider text-slate-900 dark:text-white text-[11px]">
                {t.footer.organize}
              </p>
              <ul className="space-y-2">
                <li><Link href={toolUrl("/tools/compress-pdf")} className="hover:text-rose-600">{t.tools.compressTitle}</Link></li>
                <li><Link href={toolUrl("/tools/merge-pdf")} className="hover:text-rose-600">{t.nav.merge}</Link></li>
                <li><Link href={toolUrl("/tools/split-pdf")} className="hover:text-rose-600">{t.nav.split}</Link></li>
                <li><Link href={toolUrl("/tools/rotate-pdf")} className="hover:text-rose-600">{t.tools.rotateTitle}</Link></li>
                <li><Link href={toolUrl("/tools/organize-pdf")} className="hover:text-rose-600">{t.site.organizePdf}</Link></li>
                <li><Link href="/jpg-to-pdf" className="hover:text-rose-600">{t.tools.imagesToPdfTitle}</Link></li>
                {moreInFooter("organize")}
              </ul>
            </div>

            <div className="space-y-2.5">
              <p className="font-bold uppercase tracking-wider text-slate-900 dark:text-white text-[11px]">
                {t.footer.convert}
              </p>
              <ul className="space-y-2">
                <li><Link href="/pdf-to-word" className="hover:text-rose-600">PDF to Word</Link></li>
                <li><Link href="/word-to-pdf" className="hover:text-rose-600">Word to PDF</Link></li>
                <li><Link href="/pdf-to-excel" className="hover:text-rose-600">PDF to Excel</Link></li>
                <li><Link href="/excel-to-pdf" className="hover:text-rose-600">Excel to PDF</Link></li>
                <li><Link href="/pdf-to-powerpoint" className="hover:text-rose-600">PDF to PowerPoint</Link></li>
                {moreInFooter("convert")}
              </ul>
            </div>

            <div className="space-y-2.5">
              <p className="font-bold uppercase tracking-wider text-slate-900 dark:text-white text-[11px]">
                {t.footer.editScan}
              </p>
              <ul className="space-y-2">
                <li><Link href={toolUrl("/tools/edit-pdf")} className="hover:text-rose-600 font-semibold">Edit PDF Text</Link></li>
                <li><Link href={toolUrl("/tools/scan")} className="hover:text-rose-600">{t.nav.scan}</Link></li>
                <li><Link href={toolUrl("/tools/sign-pdf")} className="hover:text-rose-600">{t.tools.signTitle}</Link></li>
                <li><Link href="/pdf-to-text" className="hover:text-rose-600">PDF to Text</Link></li>
                <li><Link href="/pdf-to-jpg" className="hover:text-rose-600">PDF to JPG</Link></li>
                <li><Link href={toolUrl("/tools/compress-image")} className="hover:text-rose-600">{t.site.compressImage}</Link></li>
                <li><Link href={toolUrl("/tools/unlock-pdf")} className="hover:text-rose-600">{t.site.unlockPdf}</Link></li>
                <li><Link href={toolUrl("/tools/heic-to-jpg")} className="hover:text-rose-600">{t.site.heicToJpg}</Link></li>
                <li><Link href={toolUrl("/tools/image-to-text")} className="hover:text-rose-600">{t.site.imageToText}</Link></li>
                {moreInFooter("scan_edit")}
                <li><Link href="/pdf-tools" className="hover:text-rose-600 font-semibold">{t.site.allTools}</Link></li>
              </ul>
            </div>
          </div>

          <div className="mt-10 flex flex-col sm:flex-row items-center justify-between border-t border-slate-200 dark:border-slate-800 pt-6 gap-4 text-slate-500">
            <div className="flex flex-wrap items-center gap-4">
              <p>iKnowAPDF &copy; 2026. {t.footer.rights}</p>
              <Link href="/blog" className="hover:text-rose-600 underline-offset-4 hover:underline font-semibold text-rose-600 dark:text-rose-400">{t.site.guides}</Link>
              <a href="https://github.com/YassineKIB123/iknowapdf" target="_blank" rel="noopener" className="hover:text-rose-600 underline-offset-4 hover:underline font-semibold text-rose-600 dark:text-rose-400">Open source (MIT)</a>
              <Link href="/about" className="hover:text-rose-600 underline-offset-4 hover:underline">{t.common.about}</Link>
              <Link href="/privacy" className="hover:text-rose-600 underline-offset-4 hover:underline">{t.common.privacy}</Link>
              <Link href="/terms" className="hover:text-rose-600 underline-offset-4 hover:underline">{t.common.terms}</Link>
              <Link href="/contact" className="hover:text-rose-600 underline-offset-4 hover:underline">{t.common.contact}</Link>
            </div>

            <div className="flex items-center gap-3 flex-wrap sm:flex-nowrap justify-center sm:justify-end">
              <div className="flex items-center gap-1.5 font-medium">
              {HOME_LANGS.map((code) => (
                <Link
                  key={code}
                  href={getLanguageHref("/", code)}
                  hrefLang={code}
                  className={`rounded px-2.5 py-1 text-xs transition-colors ${
                    selectedLanguage === code.toUpperCase()
                      ? "bg-rose-600 text-white font-bold"
                      : "hover:bg-slate-200 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {code.toUpperCase()}
                </Link>
              ))}
            </div>

            <BuyCoffeeButton variant="footer" />
          </div>
        </div>
        </div>
      </footer>

      {/* PWA Installation Help Modal */}
      {showInstallHelp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="relative w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white text-base">
                <Laptop className="h-5 w-5 text-rose-600" />
                <span>{t.common.installModalTitle}</span>
              </div>
              <button
                type="button"
                onClick={() => setShowInstallHelp(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{t.common.installModalDesc}</p>

            <div className="space-y-2.5 text-xs">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-850">
                <p className="font-bold text-slate-900 dark:text-white mb-0.5">{t.common.installDesktop}</p><p className="text-slate-500 dark:text-slate-400">{t.common.installDesktopDesc}</p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-850">
                <p className="font-bold text-slate-900 dark:text-white mb-0.5">Mobile (Safari / Chrome iOS & Android):</p>
                <p className="text-slate-500 dark:text-slate-400">
                  Tap the <span className="font-semibold text-rose-600">Share</span> button, then tap{" "}
                  <span className="font-semibold text-rose-600">&ldquo;Add to Home Screen&rdquo;</span>.
                </p>
              </div>
            </div>

            <button type="button" onClick={() => setShowInstallHelp(false)} className="w-full rounded-xl bg-rose-600 hover:bg-rose-500 py-2.5 text-xs font-bold text-white transition-colors">{t.common.gotIt}</button>
          </div>
        </div>
      )}
    </div>
  );
}
