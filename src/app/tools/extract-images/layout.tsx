import { toolMetadata } from "@/lib/seo/tool-metadata";

export const metadata = toolMetadata({
  path: "/tools/extract-images",
  title: "Extract Images from PDF – Original Quality, Free",
  description: "Save the pictures inside a PDF as JPG or PNG in their original quality. Pick the ones you want or get them all as a ZIP. Nothing is uploaded.",
});

export default function ExtractImagesLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
