import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { CodeBlock } from "./code-block";

const RAW = 'forge.deliver("order.created")';

/**
 * `userEvent.setup()` installs its own clipboard stub, so ours is applied
 * *after* setup — the same discipline as copy-button.test.tsx, otherwise the
 * harness decides which clipboard the click reaches.
 */
function stubClipboard(writeText: (value: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("CodeBlock", () => {
  /**
   * The uppercasing is CSS (`uppercase`), not a string transform — jsdom does
   * not paint, so the assertion is the label text plus the class that renders
   * "python" as "PYTHON".
   */
  it("shows the fence language as the header label, uppercased", () => {
    render(<CodeBlock language="python">print()</CodeBlock>);

    const label = screen.getByText("python");
    expect(label).toHaveClass("uppercase");
  });

  it("falls back to a generic 'code' label when no language is given", () => {
    render(<CodeBlock>┌─┐</CodeBlock>);

    expect(screen.getByText("code")).toHaveClass("uppercase");
  });

  it("copies the raw source, not the highlighted markup", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn<(value: string) => Promise<void>>().mockResolvedValue(undefined);
    stubClipboard(writeText);

    render(
      <CodeBlock language="python" raw={RAW}>
        <span>highlighted tokens</span>
      </CodeBlock>,
    );

    await user.click(screen.getByRole("button", { name: "Copy" }));

    expect(writeText).toHaveBeenCalledWith(RAW);
  });

  /** A block nobody should paste (an ASCII diagram) renders no button at all. */
  it("renders no copy button when raw is not provided", () => {
    render(<CodeBlock language="text">┌─ dispatcher ─┐</CodeBlock>);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("injects pre-rendered Shiki HTML in html mode", () => {
    const html =
      '<pre class="shiki"><code><span data-line><span style="--shiki-dark:var(--accent)">import</span></span></code></pre>';
    const { container } = render(<CodeBlock language="python" html={html} />);

    const pre = container.querySelector("pre.shiki");
    expect(pre).not.toBeNull();
    expect(pre).toHaveTextContent("import");
  });

  it("renders children inside a <pre> and forwards preClassName in children mode", () => {
    const { container } = render(
      <CodeBlock language="bash" preClassName="shiki-mdx">
        <code data-testid="tokens">pip install hookforge</code>
      </CodeBlock>,
    );

    const pre = container.querySelector("pre");
    expect(pre).not.toBeNull();
    expect(pre).toHaveClass("shiki-mdx");
    expect(pre).toContainElement(screen.getByTestId("tokens"));
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <>
        <CodeBlock language="python" raw={RAW}>
          <code>{RAW}</code>
        </CodeBlock>
        <CodeBlock html="<pre><code>hookforge listen --port 8000</code></pre>" />
      </>,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
