import { toolMetadata } from "@/lib/seo/tool-metadata";

export const metadata = toolMetadata({
  path: "/tools/compare-pdf",
  title: "Compare PDF – Find Changes Between Two PDFs, Free",
  description: "Compare two versions of a PDF side by side. See every word that was added, removed or changed. Free, and neither file is uploaded.",
});

export default function ComparePdfLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
