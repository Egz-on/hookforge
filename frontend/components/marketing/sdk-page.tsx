import { CodeBlock } from "@/components/ui/code-block";
import { CommandStrip } from "@/components/ui/command-strip";
import { LinkButton } from "@/components/ui/link-button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui/table";
import { GITHUB_URL } from "@/lib/marketing/content";
import type { SdkContent } from "@/lib/marketing/sdk-content";

import { enter } from "./motion";
import { SectionHeading } from "./section-heading";

/**
 * The SDK page pieces (Phase 5): hero with the install strip, the pre-
 * highlighted three-line snippets, and the resource map. All presentational —
 * the page highlights the code (build time, Shiki) and passes HTML in.
 */

export function SdkHero({ sdk }: { sdk: SdkContent }) {
  return (
    <section className="relative mx-auto max-w-[1200px] px-6 pt-[72px] pb-4">
      <div className="flex flex-col items-center gap-[22px] text-center">
        <span
          data-enter
          style={enter(0)}
          className="text-accent-text font-mono text-xs tracking-[0.16em]"
        >
          {sdk.eyebrow}
        </span>
        <h1
          data-enter
          style={enter(60)}
          className="font-display max-w-[18ch] text-[clamp(34px,5.2vw,62px)] leading-[1.05] font-semibold tracking-[-0.025em]"
        >
          {sdk.headline}
        </h1>
        <p
          data-enter
          style={enter(120)}
          className="text-muted max-w-[58ch] text-[clamp(16px,1.6vw,19px)] leading-[1.55] text-pretty"
        >
          {sdk.sub}
        </p>

        <div data-enter style={enter(180)} className="mt-2 w-full max-w-[640px]">
          <CommandStrip recipe={sdk.install} title={`hookforge — ${sdk.lang}`} />
        </div>

        <div data-enter style={enter(240)} className="flex flex-wrap justify-center gap-3">
          <LinkButton href={sdk.docsHref}>Full {sdk.name} reference →</LinkButton>
          <LinkButton
            href={GITHUB_URL}
            variant="secondary"
            rel="noreferrer noopener"
            target="_blank"
          >
            View on GitHub
          </LinkButton>
        </div>
      </div>
    </section>
  );
}

export interface SnippetHtml {
  readonly title: string;
  readonly html: string;
  readonly raw: string;
}

export function ThreeLineSnippet({
  sdk,
  send,
  verify,
}: {
  sdk: SdkContent;
  send: SnippetHtml;
  verify: SnippetHtml;
}) {
  return (
    <section className="mx-auto max-w-[860px] px-6 py-12">
      <div className="grid gap-8">
        {[send, verify].map((snippet) => (
          <div key={snippet.title}>
            <h2 className="font-display mb-3 text-[21px] font-semibold tracking-[-0.01em]">
              {snippet.title}
            </h2>
            <CodeBlock
              language={sdk.fence}
              raw={snippet.raw}
              html={snippet.html}
              className="my-0"
            />
          </div>
        ))}
      </div>
    </section>
  );
}

export function ResourceTable({ sdk }: { sdk: SdkContent }) {
  return (
    <section className="mx-auto max-w-[860px] px-6 pt-2 pb-16">
      <SectionHeading eyebrow="RESOURCES">The whole surface, one client.</SectionHeading>
      <Table caption={`${sdk.name} SDK resources`} captionVisible={false}>
        <TableHead>
          <TableRow>
            <TableHeaderCell>Resource</TableHeaderCell>
            <TableHeaderCell>Calls</TableHeaderCell>
            <TableHeaderCell>Notes</TableHeaderCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {sdk.resources.map((row) => (
            <TableRow key={row.resource}>
              <TableCell>
                <code className="text-accent-text font-mono text-[13px]">{row.resource}</code>
              </TableCell>
              <TableCell className="font-mono text-[12.5px]">{row.calls}</TableCell>
              <TableCell className="text-muted">{row.note}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="text-muted mt-5 text-[14px]">
        Switching stacks? The{" "}
        <LinkButton
          href={`/sdks/${sdk.otherLang}`}
          variant="secondary"
          size="sm"
          filled={false}
          className="align-baseline"
        >
          {sdk.otherLang === "python" ? "Python" : "JavaScript"} SDK page
        </LinkButton>{" "}
        mirrors this one, call for call.
      </p>
    </section>
  );
}
