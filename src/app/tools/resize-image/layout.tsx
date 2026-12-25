import { toolMetadata } from "@/lib/seo/tool-metadata";

export const metadata = toolMetadata({
  path: "/tools/resize-image",
  title: "Resize Image – Pixels, cm, Inches or Percent, Free",
  description: "Change the size of JPG, PNG, WebP and HEIC pictures in pixels, percent, cm or inches. Many at once, with sizes for social media and ID photos.",
});

export default function ResizeImageLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
