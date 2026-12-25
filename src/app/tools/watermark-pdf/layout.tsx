import type { Metadata } from "next";
import { toolMetadata } from "@/lib/seo/tool-metadata";

export const metadata: Metadata = toolMetadata({
  path: "/tools/watermark-pdf",
  localeSlug: "watermark-pdf",
  title: "Add Watermark & Page Numbers to PDF – Free Online",
  description:
    "Put a text such as CONFIDENTIAL or your logo on a PDF, choose the place and pages, and add page numbers. Free, in your browser, no upload.",
});

export default function WatermarkPdfLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
