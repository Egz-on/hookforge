import type { Decorator, Preview } from "@storybook/nextjs-vite";
import { useEffect, type ReactNode } from "react";

import "../app/globals.css";

let workerStarted: Promise<unknown> | null = null;

/**
 * Stories share the app's mock source rather than declaring their own fixtures —
 * a story that lies about the API is worse than no story.
 */
function startMockWorker(): Promise<unknown> {
  if (typeof window === "undefined") return Promise.resolve();
  // Assigned synchronously. Checking the guard and *then* awaiting the import
  // lets two loaders — a docs page mounts several stories at once — both see
  // `null` and both register the worker.
  workerStarted ??= import("../mocks/browser").then(({ worker }) =>
    worker.start({ onUnhandledRequest: "bypass", quiet: true }),
  );
  return workerStarted;
}

/**
 * The toolbar switch writes the same attribute the app's boot script writes, so
 * a story is rendered through the real token cascade, not a Storybook-only one.
 */
function ThemeFrame({ theme, children }: { theme: "dark" | "light"; children: ReactNode }) {
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }, [theme]);

  return <div className="bg-ink text-text min-h-[120px] p-6">{children}</div>;
}

const withTheme: Decorator = (Story, context) => (
  <ThemeFrame theme={context.globals.theme === "light" ? "light" : "dark"}>
    <Story />
  </ThemeFrame>
);

const preview: Preview = {
  globalTypes: {
    theme: {
      description: "Signal Room theme",
      toolbar: {
        title: "Theme",
        icon: "circlehollow",
        items: [
          { value: "dark", title: "Dark" },
          { value: "light", title: "Light" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: "dark" },
  loaders: [async () => ({ msw: await startMockWorker() })],
  decorators: [withTheme],
  parameters: {
    controls: { matchers: { color: /(background|color)$/i, date: /Date$/i } },
    a11y: { test: "error" },
  },
};

export default preview;
