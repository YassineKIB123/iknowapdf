import { toolMetadata } from "@/lib/seo/tool-metadata";

export const metadata = toolMetadata({
  path: "/tools/redact-pdf",
  title: "Redact PDF Free – Black Out Text for Good, No Upload",
  description: "Black out names, numbers and pictures in a PDF. The text under the boxes is removed from the file, not just covered. Free, in your browser.",
});

export default function RedactPdfLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
