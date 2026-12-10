import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { CodeBlock } from "./code-block";
import { CodeTab, CodeTabs } from "./code-tabs";

/**
 * Pre-rendered strings in the shape `lib/content/highlight` emits (dual-theme
 * `--shiki-dark`/`--shiki-light` token spans) rather than calls to the async
 * highlighter. Where real Shiki output inlines hex, these point both halves at
 * the source tokens the palette derives from — see code-block.stories.tsx.
 */
const span = (color: string, text: string) =>
  `<span style="--shiki-dark:var(--${color});--shiki-light:var(--${color})">${text}</span>`;
const line = (...spans: string[]) => `<span data-line>${spans.join("")}</span>`;
const shiki = (...lines: string[]) => `<pre class="shiki"><code>${lines.join("\n")}</code></pre>`;

const PYTHON_RAW = 'forge.deliver("order.created", payload=order)';
const PYTHON_HTML = shiki(
  line(
    span("text", "forge"),
    span("muted", "."),
    span("status-pending-text", "deliver"),
    span("muted", "("),
    span("status-success-text", '"order.created"'),
    span("muted", ", "),
    span("text", "payload"),
    span("muted", "="),
    span("text", "order"),
    span("muted", ")"),
  ),
);

const JS_RAW = 'await forge.deliver("order.created", { payload: order });';
const JS_HTML = shiki(
  line(
    span("accent-text", "await"),
    span("text", " forge"),
    span("muted", "."),
    span("status-pending-text", "deliver"),
    span("muted", "("),
    span("status-success-text", '"order.created"'),
    span("muted", ", { "),
    span("text", "payload"),
    span("muted", ": "),
    span("text", "order"),
    span("muted", " });"),
  ),
);

const CURL_RAW = "curl -X POST https://api.hookforge.dev/v1/events";
const CURL_HTML = shiki(
  line(
    span("status-pending-text", "curl"),
    span("muted", " -X "),
    span("status-success-text", "POST"),
    span("text", " https://api.hookforge.dev/v1/events"),
  ),
);

function SnippetTabs() {
  return (
    <CodeTabs>
      <CodeTab label="Python">
        <CodeBlock language="python" raw={PYTHON_RAW} html={PYTHON_HTML} />
      </CodeTab>
      <CodeTab label="JavaScript">
        <CodeBlock language="javascript" raw={JS_RAW} html={JS_HTML} />
      </CodeTab>
    </CodeTabs>
  );
}

const meta = {
  title: "UI/CodeTabs",
  component: CodeTabs,
  render: () => <SnippetTabs />,
} satisfies Meta<typeof CodeTabs>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Two languages, one group — the MDX replacement for `=== "Python"` fences. */
export const Playground: Story = {};

/**
 * The selection is shared through `hf.codetab`: pick JavaScript in either
 * group and both flip, the way MkDocs' `content.tabs.link` behaved.
 */
export const TwoGroupsInSync: Story = {
  render: () => (
    <div className="flex flex-col">
      <SnippetTabs />
      <SnippetTabs />
    </div>
  ),
};

/**
 * A group that does not carry the stored label (curl-only) falls back to its
 * first tab instead of showing nothing — switch the top group to JavaScript
 * and the bottom one stays on curl.
 */
export const FallbackWhenLabelMissing: Story = {
  render: () => (
    <div className="flex flex-col">
      <SnippetTabs />
      <CodeTabs>
        <CodeTab label="curl">
          <CodeBlock language="bash" raw={CURL_RAW} html={CURL_HTML} />
        </CodeTab>
      </CodeTabs>
    </div>
  ),
};
