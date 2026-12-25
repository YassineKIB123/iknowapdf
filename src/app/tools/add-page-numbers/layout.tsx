import { toolMetadata } from "@/lib/seo/tool-metadata";

export const metadata = toolMetadata({
  path: "/tools/add-page-numbers",
  title: "Add Page Numbers to PDF Free – No Upload, No Sign-up",
  description: "Number the pages of a PDF: choose the position, style, font and first number, skip the cover, or add Bates numbers. Runs in your browser.",
});

export default function AddPageNumbersLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
