import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ResourceTable, SdkHero, ThreeLineSnippet } from "@/components/marketing/sdk-page";
import { highlight } from "@/lib/content/highlight";
import { isSdkLang, SDK_CONTENT, SDK_LANGS } from "@/lib/marketing/sdk-content";
import { buildMetadata } from "@/lib/seo/metadata";

/**
 * The two SDK pages — static, pre-highlighted at build, consistent with
 * `sdks/python` and `sdks/javascript` (the snippets are quoted from those
 * READMEs via `lib/marketing/sdk-content`).
 */
export const dynamic = "force-static";
export const dynamicParams = false;

interface SdkParams {
  lang: string;
}

export function generateStaticParams(): SdkParams[] {
  return SDK_LANGS.map((lang) => ({ lang }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<SdkParams>;
}): Promise<Metadata> {
  const { lang } = await params;
  if (!isSdkLang(lang)) return {};
  const sdk = SDK_CONTENT[lang];
  return buildMetadata({
    title: `${sdk.name} SDK`,
    description: sdk.sub,
    path: `/sdks/${lang}`,
  });
}

export default async function SdkPage({ params }: { params: Promise<SdkParams> }) {
  const { lang } = await params;
  if (!isSdkLang(lang)) notFound();

  const sdk = SDK_CONTENT[lang];
  const [sendHtml, verifyHtml] = await Promise.all([
    highlight(sdk.send.code, sdk.fence),
    highlight(sdk.verify.code, sdk.fence),
  ]);

  return (
    <main id="top">
      <SdkHero sdk={sdk} />
      <ThreeLineSnippet
        sdk={sdk}
        send={{ title: sdk.send.title, html: sendHtml, raw: sdk.send.code }}
        verify={{ title: sdk.verify.title, html: verifyHtml, raw: sdk.verify.code }}
      />
      <ResourceTable sdk={sdk} />
    </main>
  );
}
