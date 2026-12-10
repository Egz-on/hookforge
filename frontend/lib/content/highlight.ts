import { createHighlighter, type Highlighter, type ThemeRegistrationRaw } from "shiki";

/**
 * Build-time syntax highlighting (decision #7): Shiki runs once during `next
 * build`, emits fully-coloured HTML, and ships zero highlighting JavaScript.
 *
 * Both themes are derived from the Warm Editorial tokens (`app/globals.css`) so
 * code matches the console rather than a generic editor palette. Shiki inlines
 * concrete colours, so the hex values are restated here — `highlight.test.ts`
 * cannot tie them back to the CSS file, but the names say where each came from.
 * Dual-theme output uses `defaultColor: false`: every token span carries
 * `--shiki-light`/`--shiki-dark` custom properties and `globals.css` picks one
 * per `[data-theme]` — the swap is CSS, never a re-tokenize.
 */

interface Palette {
  text: string;
  comment: string;
  keyword: string;
  string: string;
  number: string;
  fn: string;
  type: string;
  punctuation: string;
}

/**
 * Dark values mirror the `:root` (Ink) block; light mirrors
 * `[data-theme="light"]` (Paper). `type` is the one colour with no token of its
 * own — a terracotta that sits between the oxblood keywords and the ochre
 * numbers, measured at 7.2:1+ on Ink surfaces and 6.0:1+ on Paper.
 */
const DARK: Palette = {
  text: "#f2ebe0", // --text
  comment: "#958a7d", // --faint
  keyword: "#e8706a", // --accent-text
  string: "#6cc07a", // --status-success-text
  number: "#e2b14f", // --status-retrying-text
  fn: "#8fb3ea", // --status-pending-text
  type: "#d9a07a", // terracotta
  punctuation: "#b4a898", // --muted
};

const LIGHT: Palette = {
  text: "#1a1613", // --text
  comment: "#6f655b", // --faint
  keyword: "#8e1b1b", // --accent-text
  string: "#24622f", // --status-success-text
  number: "#7e5200", // --status-retrying-text
  fn: "#294f87", // --status-pending-text
  type: "#8a4b22", // terracotta
  punctuation: "#5c5249", // --muted
};

/**
 * `ThemeRegistrationRaw` is what both consumers accept (`createHighlighter`
 * and `rehype-pretty-code`'s `theme` option); the intersection keeps the
 * `type`/`colors` extras the raw type does not know about.
 */
type SignalTheme = ThemeRegistrationRaw & {
  name: string;
  type: "dark" | "light";
  colors: Record<string, string>;
};

function signalRoomTheme(name: string, type: "dark" | "light", p: Palette): SignalTheme {
  return {
    name,
    type,
    // Transparent: the surrounding CodeBlock owns the surface (`--panel`), so a
    // theme background would double-paint and drift when the tokens change.
    colors: { "editor.background": "#00000000", "editor.foreground": p.text },
    settings: [
      { settings: { foreground: p.text } },
      {
        scope: ["comment", "punctuation.definition.comment"],
        settings: { foreground: p.comment, fontStyle: "italic" },
      },
      {
        scope: ["string", "string.quoted", "punctuation.definition.string"],
        settings: { foreground: p.string },
      },
      {
        scope: ["constant.numeric", "constant.language", "constant.character"],
        settings: { foreground: p.number },
      },
      {
        scope: [
          "keyword",
          "storage.type",
          "storage.modifier",
          "keyword.operator.new",
          "keyword.operator.expression",
        ],
        settings: { foreground: p.keyword },
      },
      {
        scope: ["entity.name.function", "support.function", "meta.function-call.generic"],
        settings: { foreground: p.fn },
      },
      {
        scope: [
          "entity.name.type",
          "entity.name.class",
          "support.type",
          "support.class",
          "entity.name.tag",
        ],
        settings: { foreground: p.type },
      },
      {
        scope: ["variable", "variable.parameter", "variable.other", "meta.object-literal.key"],
        settings: { foreground: p.text },
      },
      {
        scope: ["punctuation", "meta.brace", "keyword.operator"],
        settings: { foreground: p.punctuation },
      },
      { scope: ["string.regexp"], settings: { foreground: p.number } },
    ],
  };
}

export const SIGNAL_DARK = signalRoomTheme("signal-dark", "dark", DARK);
export const SIGNAL_LIGHT = signalRoomTheme("signal-light", "light", LIGHT);

/** Every fence language the doc set uses; unknown languages fall back to text. */
const LANGUAGES = ["python", "typescript", "javascript", "bash", "json", "yaml"] as const;

type KnownLanguage = (typeof LANGUAGES)[number];

const ALIASES: Record<string, KnownLanguage> = {
  py: "python",
  ts: "typescript",
  js: "javascript",
  sh: "bash",
  shell: "bash",
  yml: "yaml",
};

function resolveLanguage(lang: string): string {
  const lower = lang.toLowerCase();
  if ((LANGUAGES as readonly string[]).includes(lower)) return lower;
  return ALIASES[lower] ?? "text";
}

/**
 * One highlighter per process, survives HMR. Grammars load once; a second
 * `createHighlighter` per compile would dominate the build.
 */
let highlighterPromise: Promise<Highlighter> | null = null;

export function getHighlighter(): Promise<Highlighter> {
  highlighterPromise ??= createHighlighter({
    themes: [SIGNAL_DARK, SIGNAL_LIGHT],
    langs: [...LANGUAGES],
  });
  return highlighterPromise;
}

/**
 * Standalone dual-theme highlight for code that does not flow through MDX (the
 * SDK pages' snippets). Emits the same span shape as the MDX fences, so one CSS
 * block styles both.
 */
export async function highlight(code: string, lang: string): Promise<string> {
  const highlighter = await getHighlighter();
  return highlighter.codeToHtml(code, {
    lang: resolveLanguage(lang),
    themes: { dark: "signal-dark", light: "signal-light" },
    defaultColor: false,
  });
}
