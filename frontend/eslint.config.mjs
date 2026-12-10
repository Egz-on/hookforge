import js from "@eslint/js";
import next from "eslint-config-next/core-web-vitals";
import boundaries from "eslint-plugin-boundaries";
import storybook from "eslint-plugin-storybook";
import globals from "globals";
import tseslint from "typescript-eslint";

/**
 * The dependency rule, compiled.
 *
 * `docs/frontend/overview.md` draws four layers; a diagram nobody can fail is a
 * diagram that rots. Every arrow below is an ESLint rule instead, so a component
 * that imports a fetcher fails CI rather than a code review.
 *
 * Element order matters — `eslint-plugin-boundaries` takes the FIRST pattern a
 * file matches, so the narrow patterns (`components/ui`) precede the wide ones
 * (`components`).
 *
 * `mode: "full"` is deprecated in favour of `partialMatch: false`, and the plugin
 * says so on every run. It is kept anyway: swapping them leaves several real
 * files unclassified — the feature hook and provider directories, and the e2e
 * specs — which turns the rule from "enforced" into "silently inert". A
 * deprecation notice is a better outcome than a dependency rule that has stopped
 * reading half the tree, and `tests/boundaries.test.ts` is what proves which of
 * the two we have.
 */
const elements = [
  // D — routing / composition root.
  { type: "app", mode: "full", pattern: ["app/**/*", "proxy.ts"] },

  // A — design-system primitives. The leaf of the graph.
  { type: "ui", mode: "full", pattern: ["components/ui/**/*"] },
  // A — composite presentational components (marketing sections, …).
  { type: "composite", mode: "full", pattern: ["components/**/*"] },

  // A — a feature's views. Presentational, but allowed to call their own slice.
  {
    type: "feature-components",
    mode: "full",
    pattern: ["features/*/components/**/*"],
    capture: ["feature"],
  },
  // B — the notification port. A cross-cutting concern rather than a feature:
  // "tell the user this failed" is something every slice needs and no slice
  // owns, and the general rule below — a feature may only reach into its own
  // slice — would otherwise make the toast API reachable from `app/**` and
  // nowhere else. That is not a boundary anyone drew on purpose; it is a
  // side-effect of toasts happening to live in a directory shaped like a
  // feature. Listed before the generic `feature-hooks` pattern because the
  // plugin takes the FIRST pattern a file matches.
  //
  // Deliberately narrow: only the hooks are a port. `features/toast/providers`
  // stays an ordinary feature-hook, so nothing outside can mount a second
  // provider or reach the queue behind it.
  { type: "feature-toast", mode: "full", pattern: ["features/toast/hooks/**/*"] },

  // B — the query-key factories, and the second deliberate carve-out.
  //
  // A key factory is inert data (readonly tuples, no imports beyond a filter
  // type), and it is the one thing a feature legitimately needs from *another*
  // feature: sending a test event is an endpoints-slice mutation that has to
  // invalidate the deliveries list, and without this it would have to spell that
  // key by hand — which is precisely the drift the factories exist to prevent.
  //
  // Narrow on purpose: only `features/*/keys.ts`, so nothing else in a slice
  // becomes reachable by widening a filename. Listed before `feature-shared`
  // because the plugin takes the FIRST pattern a file matches.
  { type: "feature-keys", mode: "full", pattern: ["features/*/keys.ts"], capture: ["feature"] },

  // B — a feature's brain: hooks, providers, view-model logic.
  {
    type: "feature-hooks",
    mode: "full",
    pattern: ["features/*/hooks/**/*", "features/*/providers/**/*"],
    capture: ["feature"],
  },
  // A slice's framework-free constants (`theme-script.ts`) — importable by both.
  { type: "feature-shared", mode: "full", pattern: ["features/*/*"], capture: ["feature"] },

  // C — the data adapter. Never imported by layer A.
  { type: "lib-api", mode: "full", pattern: ["lib/api/**/*"] },
  { type: "lib-domain", mode: "full", pattern: ["lib/domain/**/*"] },
  { type: "lib-realtime", mode: "full", pattern: ["lib/realtime/**/*"] },
  { type: "mocks", mode: "full", pattern: ["mocks/**/*"] },

  // Content and pure helpers (copy, fonts, `cn`) — no I/O, safe everywhere.
  { type: "shared", mode: "full", pattern: ["lib/**/*"] },

  { type: "tests", mode: "full", pattern: ["tests/**/*"] },
  { type: "config", mode: "full", pattern: ["*.ts", "*.mjs", "*.js", ".storybook/**/*"] },
];

const EVERYTHING = elements.map((element) => ({ to: { type: element.type } }));

/** `allow: to("ui", "shared")` reads better than the object literals it expands to. */
const to = (...types) => types.map((type) => ({ to: { type } }));

/**
 * The same, but restricted to the importer's own slice — `features/deliveries`
 * may reach into `features/deliveries/hooks` and nowhere else. The `capture` on
 * the feature elements exists for this; without spending it here the captured
 * name is computed and discarded, and any feature could import any other's
 * internals while the config looked like it said otherwise.
 */
const toOwnSlice = (...types) =>
  types.map((type) => ({ to: { type, captured: { feature: "{{from.feature}}" } } }));

const elementTypePolicies = [
  // D composes everything — it is the composition root.
  { from: [{ type: "app" }], allow: EVERYTHING },

  // A → nothing but A, the view-models it renders, and pure helpers.
  // Notably absent: lib-api, lib-realtime, mocks, feature-hooks.
  { from: [{ type: "ui" }], allow: to("ui", "lib-domain", "shared") },
  {
    from: [{ type: "composite" }],
    allow: to("ui", "composite", "feature-components", "feature-shared", "lib-domain", "shared"),
  },
  {
    from: [{ type: "feature-components" }],
    allow: [
      ...to("ui", "feature-keys", "lib-domain", "shared"),
      ...toOwnSlice("feature-components", "feature-hooks", "feature-shared"),
    ],
  },

  // B may reach down into C — that is the whole point of B.
  {
    from: [{ type: "feature-hooks" }],
    allow: [
      ...to(
        "ui",
        "feature-toast",
        "feature-keys",
        "lib-api",
        "lib-domain",
        "lib-realtime",
        "shared",
      ),
      ...toOwnSlice("feature-hooks", "feature-shared", "feature-components"),
    ],
  },

  // The factories themselves: a filter type and nothing else. Notably not
  // `lib-api` — a key is a cache address, and a module that could also fetch
  // would stop being the inert thing that makes it safe to share.
  {
    from: [{ type: "feature-keys" }],
    allow: to("feature-keys", "lib-domain", "shared"),
  },

  // The port itself: it may read the error type it translates and the primitive
  // it renders through, and nothing else. Notably not `feature-hooks` — a
  // notification channel that could call back into a feature would stop being a
  // leaf and start being a dependency cycle waiting for its second edge.
  {
    from: [{ type: "feature-toast" }],
    allow: to("ui", "feature-toast", "lib-api", "lib-domain", "shared"),
  },
  {
    from: [{ type: "feature-shared" }],
    allow: [...to("feature-keys", "lib-domain", "shared"), ...toOwnSlice("feature-shared")],
  },

  // C never reaches up. `lib-domain` may read `lib-api`'s DTO aliases because
  // the anti-corruption mapper lives there — both sides are the same layer.
  { from: [{ type: "lib-api" }], allow: to("lib-api", "shared") },
  { from: [{ type: "lib-domain" }], allow: to("lib-domain", "lib-api", "shared") },
  { from: [{ type: "lib-realtime" }], allow: to("lib-realtime", "lib-domain", "shared") },
  { from: [{ type: "mocks" }], allow: to("mocks", "lib-api", "lib-domain", "shared") },
  { from: [{ type: "shared" }], allow: to("shared", "lib-domain") },

  // Harness code sits outside the rule — it wires every layer together on purpose.
  { from: [{ type: "tests" }, { type: "config" }], allow: EVERYTHING },
];

export default tseslint.config(
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "storybook-static/**",
      "playwright-report/**",
      "test-results/**",
      "next-env.d.ts",
      "public/mockServiceWorker.js",
      // Machine-written from `openapi.json`; regenerated, never hand-edited.
      "lib/api/schema.d.ts",
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...next,
  ...storybook.configs["flat/recommended"],

  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },

  // The dependency rule.
  {
    plugins: { boundaries },
    settings: {
      "boundaries/include": ["**/*.ts", "**/*.tsx", "**/*.mjs"],
      "boundaries/elements": elements,
    },
    rules: {
      "boundaries/dependencies": [
        "error",
        {
          default: "disallow",
          // `from`/`to`, not `file`/`dependency`: those are not keys in the
          // plugin's Handlebars context, so both names rendered empty and every
          // violation read "Layer violation:  may not import .".
          message:
            "Layer violation: {{from.type}} may not import {{to.type}} — check both the layer rule and that a feature only reaches into its own slice.",
          policies: elementTypePolicies,
        },
      ],
      "boundaries/no-unknown-dependencies": "error",
    },
  },

  // Stories and tests sit *beside* the unit they cover but are harness, not
  // production code: a Button test legitimately imports the axe helper and a
  // story legitimately imports a mock. The layer rule governs shipped imports.
  {
    files: ["**/*.test.{ts,tsx}", "**/*.stories.{ts,tsx}"],
    rules: {
      "boundaries/dependencies": "off",
      "boundaries/no-unknown-dependencies": "off",
    },
  },

  // The generated SDK is confined to `lib/api`. Everywhere else speaks
  // view-models, so no DTO shape can leak upward through an import.
  {
    files: ["app/**", "components/**", "features/**", "tests/**", ".storybook/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/lib/api/schema", "@/lib/api/schema"],
              message:
                "The generated OpenAPI SDK is a lib/api detail. Import a view-model from @/lib/domain instead.",
            },
          ],
        },
      ],
    },
  },

  // Tokens are the only colour source; a hex in a component is a token that was
  // never declared, and it is exactly what breaks the light theme.
  {
    files: ["components/**/*.{ts,tsx}", "features/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "Literal[value=/#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?\\b/]",
          message: "No raw hex in components — use a token utility or var(--…).",
        },
        {
          selector: "TemplateElement[value.raw=/#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?\\b/]",
          message: "No raw hex in components — use a token utility or var(--…).",
        },
      ],
    },
  },

  {
    files: ["**/*.test.{ts,tsx}", "tests/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
);
