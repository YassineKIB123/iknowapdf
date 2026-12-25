import { toolMetadata } from "@/lib/seo/tool-metadata";

export const metadata = toolMetadata({
  path: "/tools/grayscale-pdf",
  title: "Convert PDF to Grayscale – Black and White, Free",
  description: "Turn a color PDF into black, white and gray. Text stays sharp and selectable, and pictures keep their size. Free, and nothing is uploaded.",
});

export default function GrayscalePdfLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
