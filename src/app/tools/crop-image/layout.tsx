import { toolMetadata } from "@/lib/seo/tool-metadata";

export const metadata = toolMetadata({
  path: "/tools/crop-image",
  title: "Crop Image Online – Free, Circle Crop and Exact Pixels",
  description: "Cut a JPG, PNG, WebP or HEIC photo to any shape: free, 1:1, 16:9, ID photo or a circle. Rotate, flip and type exact pixels. No upload.",
});

export default function CropImageLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
