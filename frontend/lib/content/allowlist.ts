import { visit } from "unist-util-visit";

/**
 * The component allowlist — this pipeline's stand-in for `rehype-sanitize`.
 *
 * The plan called for `rehype-sanitize`, but `hast-util-sanitize` drops every
 * node type it does not recognise — and in an MDX tree *all* authored JSX
 * (`<Callout>`, `<CodeTabs>`, even `<br/>`) is an `mdxJsxFlowElement`, not a
 * hast element, so sanitize would silently delete the exact components the map
 * exists to render. Inverting it keeps the intent (a future authoring mistake
 * cannot inject arbitrary HTML/JSX) without the false safety: the build FAILS
 * on anything outside the contract instead of shipping a page with holes.
 *
 * The contract for `content/docs/**.mdx`:
 *  - markdown, plus the allowlisted components below;
 *  - string-literal JSX attributes only — no `{expression}` values;
 *  - no `import`/`export` (MDX ESM executes at compile time), no `{}` blocks.
 */
const ALLOWED_COMPONENTS: ReadonlySet<string> = new Set([
  "Callout",
  "CodeTabs",
  "CodeTab",
  "DocCards",
  "DocCard",
]);

interface MdxJsxAttribute {
  type: string;
  name?: string;
  value?: unknown;
}

interface MdxJsxNode {
  type: string;
  name?: string | null;
  attributes?: MdxJsxAttribute[];
}

export function rehypeComponentAllowlist() {
  // MDX nodes have the same shape in remark and rehype. Run before upstream
  // remark stripping as well, so invalid authored code fails instead of vanishing.
  return (tree: unknown, file: { path?: string }) => {
    const where = file.path ?? "MDX source";

    visit(tree as never, (node: MdxJsxNode) => {
      // No `mdxjsEsm` branch here: import/export never reaches the rehype
      // stage (next-mdx-remote strips it at remark), so that half of the
      // contract is enforced by `remarkForbidEsm` in mdx.ts instead.
      if (node.type === "mdxFlowExpression" || node.type === "mdxTextExpression") {
        throw new Error(`${where}: JS expressions ({…}) are not allowed in docs MDX`);
      }
      if (node.type !== "mdxJsxFlowElement" && node.type !== "mdxJsxTextElement") return;

      // `name: null` is a fragment (`<>…</>`) — harmless, but outside the
      // contract; a doc has no reason to group without meaning.
      if (!node.name || !ALLOWED_COMPONENTS.has(node.name)) {
        throw new Error(
          `${where}: <${node.name ?? "fragment"}> is not an allowlisted docs component ` +
            `(allowed: ${[...ALLOWED_COMPONENTS].join(", ")})`,
        );
      }

      for (const attribute of node.attributes ?? []) {
        // Spread attributes have no `name`; expression values carry a `type`d
        // object instead of a string. Both smuggle code past the contract.
        if (attribute.type !== "mdxJsxAttribute" || typeof attribute.name !== "string") {
          throw new Error(`${where}: <${node.name}> uses a spread attribute — not allowed`);
        }
        if (
          attribute.value !== null &&
          attribute.value !== undefined &&
          typeof attribute.value !== "string"
        ) {
          throw new Error(
            `${where}: <${node.name} ${attribute.name}={…}> — JSX attribute expressions are not allowed; use a string literal`,
          );
        }
      }
    });
  };
}
