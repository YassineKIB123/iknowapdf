import { toolMetadata } from "@/lib/seo/tool-metadata";

export const metadata = toolMetadata({
  path: "/tools/protect-pdf",
  title: "Protect PDF – Add a Password to a PDF Free, No Upload",
  description: "Password protect a PDF with AES-256 encryption, or block printing, copying and editing. Free, and the file never leaves your device.",
});

export default function ProtectPdfLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
