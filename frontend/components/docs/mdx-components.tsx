import type { ComponentProps } from "react";

import { CodeBlock } from "@/components/ui/code-block";
import { CodeTab, CodeTabs } from "@/components/ui/code-tabs";
import { RAW_CODE_PROP } from "@/lib/content/mdx";

import { Callout } from "./callout";
import { DocCard, DocCards } from "./doc-cards";
import { SmartLink } from "./smart-link";

/**
 * The element→DS map — where the design system meets authored content
 * (decision #6). Deliberately small: headings, lists, and tables are styled by
 * the `.doc-prose` CSS in `globals.css` rather than remapped, so the map holds
 * only elements that need *components* (links, code frames) plus the custom
 * MDX components the allowlist admits.
 */

type PreProps = ComponentProps<"pre"> & {
  "data-language"?: string;
  [RAW_CODE_PROP]?: string;
};

function Pre({ className, children, "data-language": language, [RAW_CODE_PROP]: raw }: PreProps) {
  return (
    <CodeBlock language={language} raw={raw} preClassName={className}>
      {children}
    </CodeBlock>
  );
}

function ScrollTable(props: ComponentProps<"table">) {
  return (
    <div className="doc-table-scroll">
      <table {...props} />
    </div>
  );
}

export const docsMdxComponents = {
  a: SmartLink,
  pre: Pre,
  table: ScrollTable,
  Callout,
  CodeTabs,
  CodeTab,
  DocCards,
  DocCard,
};
