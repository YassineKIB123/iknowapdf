import { toolMetadata } from "@/lib/seo/tool-metadata";

export const metadata = toolMetadata({
  path: "/tools/flatten-pdf",
  title: "Flatten PDF – Lock Form Fields & Comments, Free",
  description: "Flatten a PDF so form fields, comments, stamps and drawings become part of the page. Free, no sign-up, and the file stays on your device.",
});

export default function FlattenPdfLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
