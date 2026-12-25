import { toolMetadata } from "@/lib/seo/tool-metadata";

export const metadata = toolMetadata({
  path: "/tools/organize-pdf",
  title: "Organize PDF Pages – Reorder, Delete, Extract Free",
  description:
    "Drag PDF pages into order, rotate, duplicate or delete them, add pages from other files, or extract some into a new PDF. Free, in your browser.",
});

export default function OrganizePdfLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
