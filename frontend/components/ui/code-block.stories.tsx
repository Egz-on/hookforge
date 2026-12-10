import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import type { CSSProperties } from "react";

import { CodeBlock } from "./code-block";

/**
 * In the app the HTML arrives from build-time Shiki (`lib/content/highlight`)
 * with a concrete colour inlined per token as `--shiki-dark`/`--shiki-light`
 * custom properties; `globals.css` picks one per `[data-theme]`. Stories
 * hardcode small strings in that exact span shape rather than calling the
 * async highlighter — the component under review is the frame, not the
 * tokenizer. Where Shiki inlines hex, the stories point both halves at the
 * *source* tokens the palette was derived from (see `lib/content/highlight.ts`),
 * which the no-raw-hex rule requires and which resolves per theme anyway.
 */
const TOKEN_VARS = {
  text: "var(--text)",
  keyword: "var(--accent-text)",
  string: "var(--status-success-text)",
  fn: "var(--status-pending-text)",
  type: "var(--secondary)",
  punctuation: "var(--muted)",
} as const;

type TokenKind = keyof typeof TOKEN_VARS;

function t(kind: TokenKind, text: string): string {
  const color = TOKEN_VARS[kind];
  return `<span style="--shiki-dark:${color};--shiki-light:${color}">${text}</span>`;
}

const line = (...tokens: string[]) => `<span data-line>${tokens.join("")}</span>`;
const shiki = (...lines: string[]) => `<pre class="shiki"><code>${lines.join("\n")}</code></pre>`;

const PYTHON_RAW = [
  "from hookforge import Hookforge",
  "",
  'forge = Hookforge(api_key="hf_live_42")',
  'forge.deliver("order.created", payload={"id": "ord_9"})',
].join("\n");

const PYTHON_HTML = shiki(
  line(
    t("keyword", "from"),
    t("text", " hookforge "),
    t("keyword", "import"),
    t("text", " Hookforge"),
  ),
  line(),
  line(
    t("text", "forge "),
    t("punctuation", "= "),
    t("type", "Hookforge"),
    t("punctuation", "("),
    t("text", "api_key"),
    t("punctuation", "="),
    t("string", '"hf_live_42"'),
    t("punctuation", ")"),
  ),
  line(
    t("text", "forge"),
    t("punctuation", "."),
    t("fn", "deliver"),
    t("punctuation", "("),
    t("string", '"order.created"'),
    t("punctuation", ", "),
    t("text", "payload"),
    t("punctuation", "={"),
    t("string", '"id"'),
    t("punctuation", ": "),
    t("string", '"ord_9"'),
    t("punctuation", "})"),
  ),
);

const DIAGRAM_HTML = shiki(
  line(t("text", "┌──────────┐    deliver()    ┌───────────┐")),
  line(t("text", "│ your app │ ──────────────► │ hookforge │")),
  line(t("text", "└──────────┘                 └───────────┘")),
);

const meta = {
  title: "UI/CodeBlock",
  component: CodeBlock,
} satisfies Meta<typeof CodeBlock>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {
  args: { language: "python", raw: PYTHON_RAW, html: PYTHON_HTML },
};

/** `raw` present → the header carries a copy button holding the un-highlighted source. */
export const WithCopyButton: Story = {
  args: {
    language: "bash",
    raw: "pip install hookforge",
    html: shiki(line(t("fn", "pip"), t("text", " install hookforge"))),
  },
};

/**
 * No `raw`, no language — a block nobody should paste (an ASCII diagram)
 * renders no copy button, and the header falls back to the generic label.
 */
export const WithoutRaw: Story = {
  args: { html: DIAGRAM_HTML },
};

const shikiVars = (kind: TokenKind) =>
  ({ "--shiki-dark": TOKEN_VARS[kind], "--shiki-light": TOKEN_VARS[kind] }) as CSSProperties;

/**
 * The MDX path: token spans arrive as *children* (via the `pre` map in
 * `mdx-components.tsx`) and Shiki's own classes ride in on `preClassName`.
 */
export const MdxChildren: Story = {
  args: {
    language: "bash",
    raw: "hookforge listen --forward localhost:8000",
    preClassName: "shiki",
  },
  render: (args) => (
    <CodeBlock {...args}>
      <code>
        <span data-line>
          <span style={shikiVars("fn")}>hookforge</span>
          <span style={shikiVars("text")}> listen </span>
          <span style={shikiVars("punctuation")}>--forward</span>
          <span style={shikiVars("text")}> localhost:8000</span>
        </span>
      </code>
    </CodeBlock>
  ),
};
