import type { StorybookConfig } from "@storybook/nextjs-vite";

const config: StorybookConfig = {
  stories: ["../components/**/*.stories.@(ts|tsx)", "../features/**/*.stories.@(ts|tsx)"],
  addons: ["@storybook/addon-a11y", "@storybook/addon-docs"],
  framework: { name: "@storybook/nextjs-vite", options: {} },
  // Serves `mockServiceWorker.js`, so stories hit the same fake API the app does.
  staticDirs: ["../public"],
};

export default config;
