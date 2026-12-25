import { toolMetadata } from "@/lib/seo/tool-metadata";

export const metadata = toolMetadata({
  path: "/tools/ocr-pdf",
  title: "OCR PDF – Make a Scanned PDF Searchable, Free",
  description: "Turn a scanned PDF into one you can search, select and copy from. The pages look the same. Free, no sign-up, and your file is never uploaded.",
});

export default function OcrPdfLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
