"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ChevronRight,
  ShieldCheck,
  ChevronDown,
  Upload,
  Cpu,
  Download,
  HelpCircle,
  Layers,
  Globe,
  Sun,
  Moon,
  LayoutGrid,
  Minimize2,
  Files,
  Split,
  RotateCw,
  RefreshCw,
  Image as ImageIcon,
  FileImage,
  Camera,
  PenLine,
  X,
  Laptop,
  CheckCircle2,
  Lock,
  Zap,
  Check,
  Heart,
  BookOpen,
  LockOpen,
  ScanText,
  ArrowDownUp,
} from "lucide-react";
import React, { useState, useEffect, useRef, createContext, useContext } from "react";
import { BuyCoffeeButton } from "@/components/common/BuyCoffeeModal";
import { useLanguage } from "@/context/LanguageContext";
import type { MoreToolId, Translations } from "@/lib/i18n/translations";
import { MORE_TOOLS, type MoreTool } from "@/components/tools/more-tools";
import { getArticlesForTool } from "@/lib/blog/articles-lite";
import { getLanguageHref, toolHref, POPULAR_BY_TOOL_PATH, LOCALE_NATIVE_NAMES, type AnyLocale } from "@/lib/seo/site-index";

const EmbeddedToolContext = createContext<boolean>(false);

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function EmbeddedToolProvider({ children }: { children: React.ReactNode }) {
  return (
    <EmbeddedToolContext.Provider value={true}>
      {children}
    </EmbeddedToolContext.Provider>
  );
}

interface FAQItem {
  question: string;
  answer: string;
}

export type SupportedToolId =
  | "compress"
  | "merge"
  | "split"
  | "rotate"
  | "edit"
  | "sign"
  | "scan"
  | "convert"
  | "imagesToPdf"
  | "pdfToImages"
  | "watermark"
  | "sanitize"
  | "compressImage"
  | "unlockPdf"
  | "heicToJpg"
  | "imageToText"
  | "organizePdf"
  | MoreToolId;

export interface HowTo {
  heading: string;
  steps: { title: string; text: string }[];
}

/** Their files have nothing to do with the PDF engines the trust block talks about. */
const PICTURE_TOOLS: SupportedToolId[] = ["resizeImage", "cropImage", "convertImage"];

interface ToolLayoutProps {
  toolId?: SupportedToolId;
  title: string;
  description: string;
  children: React.ReactNode;
  faqs?: FAQItem[];
  hideSeoMeta?: boolean;
  /** The page's own steps, shown instead of the generic ones. */
  howTo?: HowTo;
  /** Hide the generic 3-step "How it works" block (pages that render their own steps). */
  hideHowItWorks?: boolean;
  /** Hide how-it-works, trust and FAQ blocks (hub / directory pages). */
  hideToolSections?: boolean;
  /** Server-rendered content placed right after the tool workspace. */
  afterTool?: React.ReactNode;
}

const LANG_CODES: { code: AnyLocale; label: string }[] = (["en", "fr", "es", "ru", "ar"] as AnyLocale[]).map((code) => ({
  code,
  label: code.toUpperCase(),
}));

function getToolMeta(
  toolKey: SupportedToolId | undefined,
  t: Translations,
  fallbackTitle: string,
  fallbackDesc: string
): { title: string; description: string } {
  if (!toolKey) return { title: fallbackTitle, description: fallbackDesc };
  if (toolKey in t.moreTools) return { title: t.moreTools[toolKey as MoreToolId].title, description: t.moreTools[toolKey as MoreToolId].desc };
  switch (toolKey) {
    case "compress":
      return { title: t.tools.compressTitle, description: t.tools.compressDesc };
    case "merge":
      return { title: t.tools.mergeTitle, description: t.tools.mergeDesc };
    case "split":
      return { title: t.tools.splitTitle, description: t.tools.splitDesc };
    case "rotate":
      return { title: t.tools.rotateTitle, description: t.tools.rotateDesc };
    case "edit":
      return { title: t.tools.editTitle, description: t.tools.editDesc };
    case "sign":
      return { title: t.tools.signTitle, description: t.tools.signDesc };
    case "scan":
      return { title: t.tools.scanTitle, description: t.tools.scanDesc };
    case "convert":
      return { title: t.tools.convertTitle, description: t.tools.convertDesc };
    case "imagesToPdf":
      return { title: t.tools.imagesToPdfTitle, description: t.tools.imagesToPdfDesc };
    case "pdfToImages":
      return { title: t.tools.pdfToImagesTitle, description: t.tools.pdfToImagesDesc };
    case "watermark":
      return { title: t.tools.watermarkTitle, description: t.tools.watermarkDesc };
    case "sanitize":
      return { title: t.tools.sanitizeTitle, description: t.tools.sanitizeDesc };
    case "compressImage":
      return { title: t.site.compressImage, description: fallbackDesc };
    case "unlockPdf":
      return { title: t.site.unlockPdf, description: fallbackDesc };
    case "heicToJpg":
      return { title: t.site.heicToJpg, description: fallbackDesc };
    case "imageToText":
      return { title: t.site.imageToText, description: fallbackDesc };
    case "organizePdf":
      return { title: t.site.organizePdf, description: t.site.organizePdfDesc };
    default:
      return { title: fallbackTitle, description: fallbackDesc };
  }
}

function inferToolIdFromPathname(pathname: string): SupportedToolId | undefined {
  const clean = pathname.replace(/^\/(?:fr|es|ru|ar)\//, "/").toLowerCase();
  if (clean.includes("compress-image")) return "compressImage";
  if (clean.includes("unlock-pdf")) return "unlockPdf";
  if (clean.includes("heic")) return "heicToJpg";
  if (clean.includes("image-to-text")) return "imageToText";
  if (clean.includes("organize-pdf")) return "organizePdf";
  if (clean.includes("compress")) return "compress";
  if (clean.includes("merge")) return "merge";
  if (clean.includes("split")) return "split";
  if (clean.includes("rotate")) return "rotate";
  if (clean.includes("sign")) return "sign";
  if (clean.includes("scan")) return "scan";
  if (clean.includes("sanitize")) return "sanitize";
  if (clean.includes("watermark")) return "watermark";
  if (clean.includes("images-to-pdf") || clean.includes("jpg-to-pdf") || clean.includes("png-to-pdf")) return "imagesToPdf";
  if (clean.includes("pdf-to-images") || clean.includes("pdf-to-jpg") || clean.includes("pdf-to-png")) return "pdfToImages";
  if (clean.includes("convert") || clean.includes("-to-")) return "convert";
  if (clean.includes("edit")) return "edit";
  return undefined;
}

export function ToolLayout({
  toolId,
  title,
  description,
  children,
  faqs,
  hideSeoMeta = false,
  howTo,
  hideHowItWorks = false,
  hideToolSections = false,
  afterTool,
}: ToolLayoutProps) {
  const isEmbedded = useContext(EmbeddedToolContext);
  const pathname = usePathname() || "";
  const { language, t, isRTL, theme, toggleTheme } = useLanguage();
  const toolUrl = (path: string) => toolHref(path, language.toLowerCase() as AnyLocale);
  const popularUses = POPULAR_BY_TOOL_PATH[pathname.replace(/\/+$/, "")] ?? [];

  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [isLangOpen, setIsLangOpen] = useState(false);
  const [isMegaMenuOpen, setIsMegaMenuOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const [tipThankYou, setTipThankYou] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get("tip") === "thankyou") {
        const timer = setTimeout(() => setTipThankYou(true), 0);
        window.history.replaceState({}, document.title, window.location.pathname);
        return () => clearTimeout(timer);
      }
    } catch {}
  }, []);

  const langDropdownRef = useRef<HTMLDivElement>(null);
  const megaMenuRef = useRef<HTMLDivElement>(null);

  const { title: localizedTitle, description: localizedDesc } =
    toolId && language !== "EN"
      ? getToolMeta(toolId, t, title, description)
      : { title, description };

  const shortTitle = toolId && toolId in t.moreTools ? t.moreTools[toolId as MoreToolId].title : localizedTitle;
  const showSpeed = toolId !== "ocrPdf"; // Text recognition takes minutes, not seconds.
  const showFidelity = !toolId || !PICTURE_TOOLS.includes(toolId);

  const effectiveToolId = toolId || inferToolIdFromPathname(pathname);
  const relatedGuides = getArticlesForTool(effectiveToolId, 3);

  useEffect(() => {
    if (isEmbedded) return;
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    return () => window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
  }, [isEmbedded]);

  useEffect(() => {
    if (isEmbedded) return;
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
  }, [isEmbedded]);

  if (isEmbedded) {
    return <div className="w-full">{children}</div>;
  }

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === "accepted") setDeferredPrompt(null);
    } else {
      setShowInstallHelp(true);
    }
  };

  const handleShareClick = () => {
    if (typeof navigator !== "undefined" && navigator.share) {
      navigator
        .share({
          title: `${localizedTitle} - iKnowAPDF`,
          text: localizedDesc,
          url: window.location.href,
        })
        .catch(() => {});
    } else if (typeof navigator !== "undefined") {
      navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  const moreInMenu = (category: MoreTool["category"]) =>
    MORE_TOOLS.filter((tool) => tool.category === category).map(({ id, href, icon: Icon, color }) => (
      <Link
        key={id}
        href={toolUrl(href)}
        onClick={() => setIsMegaMenuOpen(false)}
        className="flex items-center gap-2.5 rounded-lg p-2 text-slate-700 hover:bg-slate-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
      >
        <Icon className={`h-4 w-4 shrink-0 ${color.menu}`} />
        <span className="font-semibold text-xs">{t.moreTools[id].title}</span>
      </Link>
    ));
  const moreInFooter = (category: MoreTool["category"]) =>
    MORE_TOOLS.filter((tool) => tool.category === category).map(({ id, href }) => (
      <li key={id}><Link href={toolUrl(href)} className="hover:text-rose-600">{t.moreTools[id].title}</Link></li>
    ));

  const canonicalUrl = `https://iknowapdf.lol${pathname === "/" ? "" : pathname}`;

  const defaultLocalizedFaqs: FAQItem[] = [
    {
      question: t.faq.toolFaqs.qLocalProcess.replace("{tool}", localizedTitle),
      answer: t.faq.toolFaqs.aLocalProcess.replace("{tool}", localizedTitle),
    },
    {
      question: t.faq.toolFaqs.qFreeNoWatermark.replace("{tool}", localizedTitle),
      answer: t.faq.toolFaqs.aFreeNoWatermark.replace("{tool}", localizedTitle),
    },
    {
      question: t.faq.toolFaqs.qConfidential,
      answer: t.faq.toolFaqs.aConfidential,
    },
    {
      question: t.faq.toolFaqs.qLimits,
      answer: t.faq.toolFaqs.aLimits,
    },
    {
      question: t.faq.toolFaqs.qDevices,
      answer: t.faq.toolFaqs.aDevices,
    },
  ];

  const activeFaqs =
    faqs && faqs.length > 0 && (hideSeoMeta || language === "EN")
      ? faqs.length >= 5
        ? faqs
        : [...faqs, ...defaultLocalizedFaqs].slice(0, 5)
      : defaultLocalizedFaqs;

  return (
    <div
      dir={isRTL ? "rtl" : "ltr"}
      className="min-h-screen bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100 selection:bg-rose-100 selection:text-rose-900 flex flex-col justify-between transition-colors duration-200"
    >
      {!hideSeoMeta && (
        <>
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{
              __html: JSON.stringify({
                "@context": "https://schema.org",
                "@type": "SoftwareApplication",
                name: `${localizedTitle} — iKnowAPDF`,
                applicationCategory: "UtilitiesApplication",
                operatingSystem: "Any (web browser)",
                url: canonicalUrl,
                description: localizedDesc,
                offers: {
                  "@type": "Offer",
                  price: "0",
                  priceCurrency: "USD",
                },
              }),
            }}
          />
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{
              __html: JSON.stringify({
                "@context": "https://schema.org",
                "@type": "FAQPage",
                mainEntity: activeFaqs.map((f) => ({
                  "@type": "Question",
                  name: f.question,
                  acceptedAnswer: {
                    "@type": "Answer",
                    text: f.answer,
                  },
                })),
              }),
            }}
          />
        </>
      )}

      <div>
        {/* Top Navbar */}
        <header className="sticky top-0 z-50 border-b border-slate-200/80 bg-white/95 dark:border-slate-800 dark:bg-slate-950/95 backdrop-blur-md">
          <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
            <Link href="/" className="flex items-center gap-2.5 shrink-0 mr-1 sm:mr-4 xl:mr-6">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-600 text-white shadow-xs shadow-rose-600/30">
                <Layers className="h-5 w-5" />
              </div>
              <div className="flex flex-col">
                <span className="text-lg font-black tracking-tight text-slate-900 dark:text-white leading-tight">
                  iKnowA<span className="text-rose-600">PDF</span>
                </span>
                <span className="text-[9px] font-bold tracking-widest uppercase text-slate-400 dark:text-slate-500">
                  {t.site.suite}
                </span>
              </div>
            </Link>

            <nav className="ms-auto hidden md:flex lg:ms-0 min-w-0 items-center gap-4 xl:gap-5 text-xs font-semibold text-slate-600 dark:text-slate-300">
              {/* One line high: links that don't fit wrap out of sight. All of them are in the menu or the footer. */}
              <div className="hidden h-5 min-w-0 flex-wrap gap-x-4 gap-y-4 overflow-hidden leading-5 *:whitespace-nowrap lg:flex xl:gap-x-5">
                <Link
                  href={toolUrl("/tools/edit-pdf")}
                  className="hover:text-rose-600 transition-colors"
                >
                  {t.tools.editTitle}
                </Link>
                <Link href={toolUrl("/tools/compress-pdf")} className="hover:text-rose-600 transition-colors">
                  {t.tools.compressTitle}
                </Link>
                <Link href={toolUrl("/tools/sign-pdf")} className="hover:text-rose-600 transition-colors">
                  {t.tools.signTitle}
                </Link>
                <Link href={toolUrl("/tools/scan")} className="hover:text-rose-600 transition-colors">
                  {t.tools.scanTitle}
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
                          <Link
                            href={toolUrl("/tools/compress-image")}
                            onClick={() => setIsMegaMenuOpen(false)}
                            className="flex items-center gap-2.5 rounded-lg p-2 text-slate-700 hover:bg-slate-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
                          >
                            <ImageIcon className="h-4 w-4 text-emerald-500" />
                            <span className="font-semibold text-xs">{t.site.compressImage}</span>
                          </Link>
                          <Link
                            href={toolUrl("/tools/heic-to-jpg")}
                            onClick={() => setIsMegaMenuOpen(false)}
                            className="flex items-center gap-2.5 rounded-lg p-2 text-slate-700 hover:bg-slate-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
                          >
                            <FileImage className="h-4 w-4 text-sky-500" />
                            <span className="font-semibold text-xs">{t.site.heicToJpg}</span>
                          </Link>
                          {moreInMenu("convert")}
                          <Link
                            href="/pdf-tools"
                            onClick={() => setIsMegaMenuOpen(false)}
                            className="flex items-center gap-2.5 rounded-lg p-2 text-slate-700 hover:bg-slate-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
                          >
                            <LayoutGrid className="h-4 w-4 text-rose-500" />
                            <span className="font-semibold text-xs">{t.site.allTools}</span>
                          </Link>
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
                            <PenLine className="h-4 w-4 text-rose-500" />
                            <span className="font-semibold text-xs">{t.tools.editTitle}</span>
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
                          <Link
                            href={toolUrl("/tools/watermark-pdf")}
                            onClick={() => setIsMegaMenuOpen(false)}
                            className="flex items-center gap-2.5 rounded-lg p-2 text-slate-700 hover:bg-slate-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
                          >
                            <Layers className="h-4 w-4 text-pink-500" />
                            <span className="font-semibold text-xs">{t.tools.watermarkTitle}</span>
                          </Link>
                          <Link
                            href={toolUrl("/tools/sanitize-pdf")}
                            onClick={() => setIsMegaMenuOpen(false)}
                            className="flex items-center gap-2.5 rounded-lg p-2 text-slate-700 hover:bg-slate-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
                          >
                            <ShieldCheck className="h-4 w-4 text-teal-500" />
                            <span className="font-semibold text-xs">{t.tools.sanitizeTitle}</span>
                          </Link>
                          <Link
                            href={toolUrl("/tools/unlock-pdf")}
                            onClick={() => setIsMegaMenuOpen(false)}
                            className="flex items-center gap-2.5 rounded-lg p-2 text-slate-700 hover:bg-slate-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
                          >
                            <LockOpen className="h-4 w-4 text-amber-500" />
                            <span className="font-semibold text-xs">{t.site.unlockPdf}</span>
                          </Link>
                          <Link
                            href={toolUrl("/tools/image-to-text")}
                            onClick={() => setIsMegaMenuOpen(false)}
                            className="flex items-center gap-2.5 rounded-lg p-2 text-slate-700 hover:bg-slate-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
                          >
                            <ScanText className="h-4 w-4 text-violet-500" />
                            <span className="font-semibold text-xs">{t.site.imageToText}</span>
                          </Link>
                          <Link
                            href={toolUrl("/tools/organize-pdf")}
                            onClick={() => setIsMegaMenuOpen(false)}
                            className="flex items-center gap-2.5 rounded-lg p-2 text-slate-700 hover:bg-slate-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
                          >
                            <ArrowDownUp className="h-4 w-4 text-blue-500" />
                            <span className="font-semibold text-xs">{t.site.organizePdf}</span>
                          </Link>
                          {moreInMenu("scan_edit")}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </nav>

            <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0 ml-1 sm:ml-2">
              <Link
                href="/pdf-tools"
                aria-label={t.site.allTools}
                title={t.site.allTools}
                className="md:hidden rounded-xl border border-slate-200 bg-white p-2 text-rose-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800 transition-colors shadow-2xs"
              >
                <LayoutGrid className="h-4 w-4" />
              </Link>
              <button
                type="button"
                onClick={handleInstallClick}
                title={t.nav.installApp}
                aria-label={t.nav.installApp}
                className="hidden min-[400px]:inline-flex items-center gap-1.5 rounded-xl bg-slate-900 text-white hover:bg-slate-800 dark:bg-rose-600 dark:hover:bg-rose-500 px-3 py-1.5 text-xs font-bold transition-all shadow-xs"
              >
                <Laptop className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">{t.nav.installApp}</span>
              </button>

              <button
                type="button"
                onClick={toggleTheme}
                className="rounded-xl border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors shadow-2xs"
                title="Toggle Theme"
              >
                {theme === "dark" ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
              </button>

              {/* Language Switcher Dropdown */}
              <div className="relative" ref={langDropdownRef}>
                <button
                  type="button"
                  onClick={() => setIsLangOpen(!isLangOpen)}
                  className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 transition-colors shadow-2xs"
                >
                  <Globe className="h-3.5 w-3.5 text-rose-600" />
                  <span>{language}</span>
                  <ChevronDown className="h-3 w-3 text-slate-400" />
                </button>

                {isLangOpen && (
                  <div className="absolute right-0 mt-1.5 w-36 rounded-xl border border-slate-200 bg-white py-1.5 shadow-lg dark:border-slate-800 dark:bg-slate-900 z-50">
                    {LANG_CODES.map(({ code, label }) => (
                      <Link
                        key={code}
                        href={getLanguageHref(pathname, code)}
                        hrefLang={code}
                        onClick={() => setIsLangOpen(false)}
                        className={`flex w-full items-center justify-between px-3 py-1.5 text-xs font-medium transition-colors ${
                          language === label
                            ? "bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400 font-bold"
                            : "text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800"
                        }`}
                      >
                        <span>{LOCALE_NATIVE_NAMES[code]}</span>
                        <span className="font-mono text-[10px] text-slate-400">{label}</span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>

            <BuyCoffeeButton variant="navbar" />
            </div>
          </div>
        </header>

        {/* Main Content Workspace */}
        <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
          <nav className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400 mb-6">
            <Link href="/" className="hover:text-rose-600 transition-colors">
              {t.common.home}
            </Link>
            <ChevronRight className={`h-3 w-3 text-slate-400 ${isRTL ? "rotate-180" : ""}`} />
            <span className="text-slate-900 dark:text-white font-semibold">{localizedTitle}</span>
          </nav>

          <section className="mb-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-100 dark:border-slate-850 pb-6">
            <div>
              <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                {localizedTitle}
              </h1>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
                {localizedDesc}
              </p>
            </div>

            <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
              <button
                type="button"
                onClick={handleShareClick}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors shadow-2xs"
              >
                {copiedLink ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    <span>{t.common.copied}</span>
                  </>
                ) : (
                  <span>{t.common.shareTool}</span>
                )}
              </button>

              <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 dark:border-emerald-900/50 dark:bg-emerald-950/40 px-3.5 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 shadow-2xs">
                <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <span>{t.trust.zeroUploads}</span>
              </div>
            </div>
          </section>

          {/* Interactive Tool Container */}
          <div className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-7 shadow-xs dark:border-slate-800 dark:bg-slate-900/60">
            {tipThankYou && (
              <div className="mb-5 flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300 shadow-xs">
                <span className="flex items-center gap-2 font-bold text-sm">
                  <Heart className="h-4 w-4 text-rose-600 fill-rose-600 shrink-0" />
                  Thank you so much for buying me a coffee and supporting iKnowAPDF!
                </span>
                <button
                  type="button"
                  onClick={() => setTipThankYou(false)}
                  className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}
            {children}
          </div>

          {popularUses.length > 0 && (
            <nav
              aria-label={t.site.popularUses}
              className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900/50 space-y-3"
            >
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">{t.site.popularUses}</h2>
              <div className="flex flex-wrap gap-2">
                {popularUses.map((l) => (
                  <Link
                    key={l.href}
                    href={l.href}
                    className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-rose-400 hover:bg-white hover:text-rose-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-rose-500 transition-colors"
                  >
                    {l.label}
                  </Link>
                ))}
              </div>
            </nav>
          )}

          {afterTool && <div className="mt-8">{afterTool}</div>}

          {/* 3-Step How It Works Guide */}
          {!hideHowItWorks && !hideToolSections && (
          <section className="mt-12 rounded-2xl border border-slate-200 bg-slate-50/60 p-6 sm:p-8 dark:border-slate-800 dark:bg-slate-900/40">
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white mb-6">
              {howTo ? howTo.heading : t.howItWorks.titleTemplate.replace("{tool}", localizedTitle)}
            </h2>

            <div className="grid grid-cols-1 gap-6 sm:grid-cols-3">
              <div className="flex flex-col items-start gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-50 text-rose-600 border border-rose-100 dark:bg-rose-950/40 dark:border-rose-900/50 dark:text-rose-400 font-bold">
                  <Upload className="h-5 w-5" />
                </div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {howTo ? `1. ${howTo.steps[0].title}` : t.howItWorks.step1Title}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {howTo ? howTo.steps[0].text : t.howItWorks.step1Desc}
                </p>
              </div>

              <div className="flex flex-col items-start gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 border border-blue-100 dark:bg-blue-950/40 dark:border-blue-900/50 dark:text-blue-400 font-bold">
                  <Cpu className="h-5 w-5" />
                </div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {howTo ? `2. ${howTo.steps[1].title}` : t.howItWorks.step2Title}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {howTo ? howTo.steps[1].text : t.howItWorks.step2Desc}
                </p>
              </div>

              <div className="flex flex-col items-start gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-100 dark:bg-emerald-950/40 dark:border-emerald-900/50 dark:text-emerald-400 font-bold">
                  <Download className="h-5 w-5" />
                </div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {howTo ? `3. ${howTo.steps[2].title}` : t.howItWorks.step3Title}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {howTo ? howTo.steps[2].text : t.howItWorks.step3Desc}
                </p>
              </div>
            </div>
          </section>
          )}

          {/* Key Features & Client-Side Security Overview */}
          {!hideToolSections && (
          <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-2xs dark:border-slate-800 dark:bg-slate-900/50 space-y-6">
            <div className="space-y-2">
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
                {t.toolTrust.whyChooseTemplate.replace("{tool}", shortTitle)}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {t.toolTrust.whyChooseDesc}
              </p>
            </div>

            <div className={`grid grid-cols-1 gap-4 pt-2 ${showSpeed && showFidelity ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
              <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950 space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                  <Lock className="h-4 w-4 text-rose-600" />
                  <span>{t.toolTrust.ramTitle}</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {t.toolTrust.ramDesc}
                </p>
              </div>

              {showSpeed && (
              <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950 space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                  <Zap className="h-4 w-4 text-amber-500" />
                  <span>{t.toolTrust.zeroWaitTitle}</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {t.toolTrust.zeroWaitDesc}
                </p>
              </div>
              )}

              {showFidelity && (
              <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950 space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  <span>{t.toolTrust.fidelityTitle}</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {t.toolTrust.fidelityDesc}
                </p>
              </div>
              )}
            </div>
          </section>
          )}

          {/* FAQ Accordion */}
          {!hideToolSections && (
          <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-2xs dark:border-slate-800 dark:bg-slate-900/50">
            <div className="flex items-center gap-2 mb-6">
              <HelpCircle className="h-5 w-5 text-rose-600" />
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
                {t.faq.headingTemplate.replace("{tool}", shortTitle)}
              </h2>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {activeFaqs.map((faq, index) => {
                const isOpen = openFaqIndex === index;
                return (
                  <div key={faq.question} className="py-3.5">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenFaqIndex(isOpen ? null : index)}
                      className="flex w-full items-center justify-between text-left text-sm font-semibold text-slate-900 dark:text-white hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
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
                      className="mt-2.5 text-xs sm:text-sm leading-relaxed text-slate-600 dark:text-slate-400"
                    >
                      {faq.answer}
                    </p>
                  </div>
                );
              })}
            </div>
          </section>
          )}

          {/* Related guides */}
          {relatedGuides.length > 0 && (
            <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-2xs dark:border-slate-800 dark:bg-slate-900/50">
              <div className="flex items-center gap-2 mb-6">
                <BookOpen className="h-5 w-5 text-rose-600" />
                <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
                  {t.site.relatedGuides}
                </h2>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {relatedGuides.map((guide) => (
                  <Link
                    key={guide.slug}
                    href={`/blog/${guide.slug}`}
                    className="group flex flex-col justify-between rounded-xl border border-slate-100 bg-slate-50/70 p-4 hover:border-rose-300 hover:bg-white dark:border-slate-800 dark:bg-slate-950 dark:hover:border-rose-900 transition-all shadow-2xs"
                  >
                    <div className="space-y-2">
                      <span className="inline-flex items-center rounded-md bg-rose-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-rose-600 dark:bg-rose-950/60 dark:text-rose-400">
                        {guide.category}
                      </span>
                      <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white group-hover:text-rose-600 transition-colors line-clamp-2">
                        {guide.title}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                        {guide.description}
                      </p>
                    </div>

                    <div className="mt-4 flex items-center justify-between text-[11px] text-slate-400 font-medium pt-3 border-t border-slate-100 dark:border-slate-850">
                      <span>{guide.publishedAt}</span>
                      <span className="flex items-center gap-1 text-rose-600 font-semibold group-hover:translate-x-0.5 transition-transform">
                        {t.site.readGuide} <ChevronRight className={`h-3 w-3 ${isRTL ? "rotate-180" : ""}`} />
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          )}
        </main>
      </div>

      {/* Consistent 4-Column Footer */}
      <footer className="mt-16 border-t border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 py-12 text-xs text-slate-600 dark:text-slate-400">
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
                <li><Link href={toolUrl("/tools/merge-pdf")} className="hover:text-rose-600">{t.tools.mergeTitle}</Link></li>
                <li><Link href={toolUrl("/tools/split-pdf")} className="hover:text-rose-600">{t.tools.splitTitle}</Link></li>
                <li><Link href={toolUrl("/tools/rotate-pdf")} className="hover:text-rose-600">{t.tools.rotateTitle}</Link></li>
                <li><Link href={toolUrl("/tools/organize-pdf")} className="hover:text-rose-600">{t.site.organizePdf}</Link></li>
                <li><Link href={toolUrl("/tools/watermark-pdf")} className="hover:text-rose-600">{t.tools.watermarkTitle}</Link></li>
                {moreInFooter("organize")}
              </ul>
            </div>

            <div className="space-y-2.5">
              <p className="font-bold uppercase tracking-wider text-slate-900 dark:text-white text-[11px]">
                {t.footer.convert}
              </p>
              <ul className="space-y-2">
                <li><Link href={toolUrl("/tools/convert")} className="hover:text-rose-600">{t.tools.convertTitle}</Link></li>
                <li><Link href={toolUrl("/tools/images-to-pdf")} className="hover:text-rose-600">{t.tools.imagesToPdfTitle}</Link></li>
                <li><Link href={toolUrl("/tools/pdf-to-images")} className="hover:text-rose-600">{t.tools.pdfToImagesTitle}</Link></li>
                <li><Link href={toolUrl("/tools/compress-image")} className="hover:text-rose-600">{t.site.compressImage}</Link></li>
                <li><Link href={toolUrl("/tools/heic-to-jpg")} className="hover:text-rose-600">{t.site.heicToJpg}</Link></li>
                {moreInFooter("convert")}
                <li><Link href="/pdf-tools" className="hover:text-rose-600 font-semibold">{t.site.allTools}</Link></li>
              </ul>
            </div>

            <div className="space-y-2.5">
              <p className="font-bold uppercase tracking-wider text-slate-900 dark:text-white text-[11px]">
                {t.footer.editScan}
              </p>
              <ul className="space-y-2">
                <li><Link href={toolUrl("/tools/edit-pdf")} className="hover:text-rose-600 font-semibold">{t.tools.editTitle}</Link></li>
                <li><Link href={toolUrl("/tools/scan")} className="hover:text-rose-600">{t.tools.scanTitle}</Link></li>
                <li><Link href={toolUrl("/tools/sign-pdf")} className="hover:text-rose-600">{t.tools.signTitle}</Link></li>
                <li><Link href={toolUrl("/tools/sanitize-pdf")} className="hover:text-rose-600">{t.tools.sanitizeTitle}</Link></li>
                <li><Link href={toolUrl("/tools/unlock-pdf")} className="hover:text-rose-600">{t.site.unlockPdf}</Link></li>
                <li><Link href={toolUrl("/tools/image-to-text")} className="hover:text-rose-600">{t.site.imageToText}</Link></li>
                {moreInFooter("scan_edit")}
              </ul>
            </div>
          </div>

          <div className="mt-10 flex flex-col sm:flex-row items-center justify-between border-t border-slate-200 dark:border-slate-800 pt-6 gap-4 text-slate-500">
            <div className="flex flex-wrap items-center gap-4">
              <p>iKnowAPDF &copy; 2026. {t.footer.rights}</p>
              <Link href="/blog" className="hover:text-rose-600 underline-offset-4 hover:underline font-semibold text-rose-600 dark:text-rose-400">{t.site.guides}</Link>
              <a href="https://github.com/YassineKIB123/iknowapdf" target="_blank" rel="noopener" className="hover:text-rose-600 underline-offset-4 hover:underline font-semibold text-rose-600 dark:text-rose-400">Open source (MIT)</a>
              <Link href="/about" className="hover:text-rose-600 underline-offset-4 hover:underline">{t.common.about}</Link>
              <Link href="/contact" className="hover:text-rose-600 underline-offset-4 hover:underline">{t.common.contact}</Link>
              <Link href="/privacy" className="hover:text-rose-600 underline-offset-4 hover:underline">{t.common.privacy}</Link>
              <Link href="/terms" className="hover:text-rose-600 underline-offset-4 hover:underline">{t.common.terms}</Link>
            </div>

            <div className="flex items-center gap-3 flex-wrap sm:flex-nowrap justify-center sm:justify-end">
              <div className="flex items-center gap-1.5 font-medium">
              {LANG_CODES.map(({ code, label }) => (
                <Link
                  key={code}
                  href={getLanguageHref(pathname, code)}
                  hrefLang={code}
                  className={`rounded px-2.5 py-1 text-xs transition-colors ${
                    language === label
                      ? "bg-rose-600 text-white font-bold"
                      : "hover:bg-slate-200 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {label}
                </Link>
              ))}
            </div>

              <BuyCoffeeButton variant="footer" />
          </div>
        </div>
        </div>
      </footer>

      {/* Install App Modal */}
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

            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {t.common.installModalDesc}
            </p>

            <div className="space-y-2.5 text-xs">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-850">
                <p className="font-bold text-slate-900 dark:text-white mb-0.5">{t.common.installDesktop}</p>
                <p className="text-slate-500 dark:text-slate-400">
                  {t.common.installDesktopDesc}
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-850">
                <p className="font-bold text-slate-900 dark:text-white mb-0.5">{t.common.installMobile}</p>
                <p className="text-slate-500 dark:text-slate-400">
                  {t.common.installMobileDesc}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowInstallHelp(false)}
              className="w-full rounded-xl bg-rose-600 hover:bg-rose-500 py-2.5 text-xs font-bold text-white transition-colors"
            >
              {t.common.gotIt}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
