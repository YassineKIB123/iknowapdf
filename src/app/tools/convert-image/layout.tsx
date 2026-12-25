import { toolMetadata } from "@/lib/seo/tool-metadata";

export const metadata = toolMetadata({
  path: "/tools/convert-image",
  title: "Convert Images to JPG, PNG, WebP or ICO – Free",
  description: "Turn HEIC, WebP, AVIF, PNG, SVG, GIF and BMP pictures into JPG, PNG, WebP or a favicon. Many at once, with nothing uploaded.",
});

export default function ConvertImageLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
