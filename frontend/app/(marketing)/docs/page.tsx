import type { Metadata } from "next";

import { DocPage, docMetadata } from "./doc-page";

/** The docs landing page — `content/docs/index.mdx`, slug `""`. */
export const dynamic = "force-static";

export function generateMetadata(): Metadata {
  return docMetadata("");
}

export default function DocsIndexPage() {
  return <DocPage slug="" />;
}
