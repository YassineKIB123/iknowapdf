import { toolMetadata } from "@/lib/seo/tool-metadata";

export const metadata = toolMetadata({
  path: "/tools/repair-pdf",
  title: "Repair PDF – Fix a Damaged PDF That Won't Open, Free",
  description: "Fix a PDF that won't open or shows an error. The file is rebuilt, lost pages are searched for, and you see what was wrong. Free, no upload.",
});

export default function RepairPdfLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
