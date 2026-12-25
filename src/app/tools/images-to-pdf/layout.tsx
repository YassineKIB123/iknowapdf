import type { Metadata } from "next";
import { toolMetadata } from "@/lib/seo/tool-metadata";

export const metadata: Metadata = toolMetadata({
  path: "/tools/images-to-pdf",
  title: "JPG & PNG to PDF Online Free – Images to PDF, No Upload",
  description:
    "Combine JPG, PNG, WebP and HEIC images into one PDF. Reorder and rotate them, pick A4 or Letter. Free, in your browser, no upload, no watermark.",
});

export default function ImagesToPdfLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
