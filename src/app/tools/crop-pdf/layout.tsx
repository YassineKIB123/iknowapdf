import { toolMetadata } from "@/lib/seo/tool-metadata";

export const metadata = toolMetadata({
  path: "/tools/crop-pdf",
  title: "Crop PDF Pages Free – Trim Margins Online, No Upload",
  description: "Crop PDF pages by dragging a box, or trim white margins in one click. Crop all pages the same way or each one on its own, in your browser.",
});

export default function CropPdfLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
