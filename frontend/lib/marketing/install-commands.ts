/**
 * Install-strip content. The output lines are illustrative, not a real run —
 * they exist to make the strip read as a terminal rather than an input box.
 */

export const PACKAGE_MANAGERS = ["pip", "npm"] as const;

export type PackageManager = (typeof PACKAGE_MANAGERS)[number];

export const DEFAULT_PACKAGE_MANAGER: PackageManager = "pip";

/** Persisted so a Python developer isn't shown npm on every visit. */
export const PACKAGE_MANAGER_STORAGE_KEY = "hf.pkgmgr";

export type OutputTone = "muted" | "faint" | "success";

export interface InstallRecipe {
  readonly command: string;
  readonly output: ReadonlyArray<{ readonly text: string; readonly tone: OutputTone }>;
}

export const INSTALL_RECIPES: Record<PackageManager, InstallRecipe> = {
  pip: {
    command: "pip install ./sdks/python",
    output: [
      { text: "Run from the Hookforge repository checkout", tone: "muted" },
      { text: "Python SDK 0.1.0 · install from source", tone: "faint" },
      { text: "Registry release not yet published", tone: "muted" },
    ],
  },
  npm: {
    command: "cd sdks/javascript && npm ci && npm run build && npm pack",
    output: [
      { text: "Run from the Hookforge repository checkout", tone: "muted" },
      { text: "JavaScript SDK 0.1.0 · build a local package", tone: "faint" },
      { text: "Install the generated .tgz in your application", tone: "muted" },
    ],
  },
};

export function isPackageManager(value: unknown): value is PackageManager {
  return PACKAGE_MANAGERS.includes(value as PackageManager);
}

/**
 * The self-host strip (fixed-recipe CommandStrip variant). The command matches
 * the quickstart's step 1 — `--env-file .env` included, because the docs call
 * omitting it a danger, and the marketing site must not teach the unsafe form.
 */
export const SELF_HOST_RECIPE: InstallRecipe = {
  command: "docker compose --env-file .env up -d",
  output: [
    { text: "✔ Container hookforge-db      Healthy", tone: "muted" },
    { text: "✔ Container hookforge-worker  Started", tone: "faint" },
    { text: "✔ Container hookforge-app     Started", tone: "success" },
  ],
};
