import type { Element, Root } from "hast";
import type { MDXRemoteProps } from "next-mdx-remote/rsc";
import rehypeAutolinkHeadings from "rehype-autolink-headings";
import rehypePrettyCode, { type Options as PrettyCodeOptions } from "rehype-pretty-code";
import rehypeSlug from "rehype-slug";
import remarkGfm from "remark-gfm";
import { visit } from "unist-util-visit";

import { rehypeComponentAllowlist } from "./allowlist";
import { getHighlighter, SIGNAL_DARK, SIGNAL_LIGHT } from "./highlight";

/**
 * The MDX plugin chain (decision #6): compiled at build time in RSC via
 * `next-mdx-remote/rsc`, HTML elements remapped to DS components by
 * `components/docs/mdx-components.tsx`. The map lives there, not here — this
 * module is `shared`-layer and may not import UI components (the dependency
 * rule); it owns only the compile configuration.
 */

/**
 * `rehype-pretty-code` replaces a fence's text children with token spans, which
 * destroys the raw string the copy button needs. Stash it on the `<pre>` before
 * highlighting, then re-attach it to the emitted `<figure>`'s `<pre>` after —
 * the `pre` component in the MDX map reads it as a prop and strips it.
 */
export const RAW_CODE_PROP = "__rawCode__";

interface StashedElement extends Element {
  [RAW_CODE_PROP]?: string;
}

function rehypeStashRawCode() {
  return (tree: Root) => {
    visit(tree, "element", (node: StashedElement) => {
      if (node.tagName !== "pre") return;
      const code = node.children[0];
      if (code?.type !== "element" || code.tagName !== "code") return;
      const text = code.children[0];
      if (text?.type === "text") node[RAW_CODE_PROP] = text.value;
    });
  };
}

function rehypeAttachRawCode() {
  return (tree: Root) => {
    visit(tree, "element", (node: StashedElement) => {
      if (node.tagName !== "figure" || !("data-rehype-pretty-code-figure" in node.properties)) {
        return;
      }
      const pre = node.children.find(
        (child): child is Element => child.type === "element" && child.tagName === "pre",
      );
      if (pre && node[RAW_CODE_PROP] !== undefined) {
        pre.properties[RAW_CODE_PROP] = node[RAW_CODE_PROP];
      }
    });
  };
}

/**
 * The ESM half of the allowlist contract, enforced at the *remark* stage
 * because it cannot fire later: `next-mdx-remote` appends its own
 * remove-imports-exports plugin after user remark plugins, so by the time the
 * rehype chain (and `rehypeComponentAllowlist`) runs, every `mdxjsEsm` node
 * has already been silently deleted. Silent stripping is exactly what the
 * contract forbids — an authored `import` must fail the build loudly, not
 * vanish. Ordering this before the removal plugin is what makes it reachable.
 */
function remarkForbidEsm() {
  // The tree here is mdast (remark stage), not the hast this module's other
  // plugins see — `unknown` rather than a second Root type for one visit call.
  return (tree: unknown, file: { path?: string }) => {
    visit(tree as never, "mdxjsEsm", () => {
      throw new Error(`${file.path ?? "MDX source"}: import/export is not allowed in docs MDX`);
    });
  };
}

const prettyCodeOptions: PrettyCodeOptions = {
  // A theme *record* makes rehype-pretty-code emit every token colour as
  // `--shiki-dark`/`--shiki-light` custom properties (its `defaultColor` is
  // forced to false); `globals.css` picks one per `[data-theme]`.
  theme: { dark: SIGNAL_DARK, light: SIGNAL_LIGHT },
  // The surface is the CodeBlock's (`--panel`); see highlight.ts.
  keepBackground: false,
  defaultLang: "text",
  getHighlighter: () => getHighlighter(),
};

/**
 * Options for `next-mdx-remote/rsc`'s `<MDXRemote options={…}>`. A function,
 * not a constant, so each compile gets fresh plugin instances (rehype-slug's
 * slugger is stateful per run).
 */
type SerializeOptions = NonNullable<MDXRemoteProps["options"]>;

export function docsMdxOptions(): SerializeOptions {
  return {
    mdxOptions: {
      // next-mdx-remote 6 strips JS after user remark plugins. Validate first,
      // retaining both our fail-fast authoring contract and its safe defaults.
      remarkPlugins: [remarkGfm, remarkForbidEsm, rehypeComponentAllowlist],
      rehypePlugins: [
        rehypeSlug,
        [
          rehypeAutolinkHeadings,
          {
            behavior: "append",
            properties: { className: ["doc-anchor"], ariaLabel: "Link to this section" },
            content: { type: "text", value: "#" },
          },
        ],
        rehypeStashRawCode,
        [rehypePrettyCode, prettyCodeOptions],
        rehypeAttachRawCode,
        rehypeComponentAllowlist,
      ],
    },
  };
}
