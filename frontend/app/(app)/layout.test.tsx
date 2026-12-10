import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RealtimeProvider } from "./realtime-provider";
import { DEFAULT_SIDEBAR_WIDTH, SIDEBAR_COOKIE } from "./sidebar-preference";

/**
 * The request's cookie jar, which is the layout's only input. Faked rather than
 * driven through a real `NextRequest`, because `cookies()` reads an async-context
 * store that only exists inside a Next server render — standing one up would test
 * the framework rather than this file.
 */
const jar = vi.hoisted(() => ({ entries: new Map<string, string>() }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.entries.get(name);
      return value === undefined ? undefined : { name, value };
    },
  }),
}));

/**
 * The subtree is not rendered — only the props the layout hands to it are read —
 * so `ShellRoot` is stubbed to keep the whole provider stack, the router and the
 * query client out of a test about one cookie.
 */
vi.mock("./shell-root", () => ({
  ShellRoot: () => null,
}));

const { default: AppLayout, dynamic } = await import("./layout");

beforeEach(() => {
  jar.entries.clear();
});

/**
 * `<AppProviders><RealtimeProvider>[<WebVitalsReporter/>, <ShellRoot …>]` — the
 * prop under test sits on the shell element, two providers deep since Phase 4
 * put the socket's gate between the stack and the shell. Phase 6 mounted the
 * vitals reporter beside the shell, so the gate's children are a list now and
 * the shell is found by its prop rather than assumed to be the only child.
 */
async function layoutTree() {
  return (await AppLayout({ children: null })) as ReactElement<{
    children: ReactElement<{
      children:
        | ReactElement<{ initialSidebarWidth?: string }>
        | ReactElement<{ initialSidebarWidth?: string }>[];
    }>;
  }>;
}

async function widthHandedDown(): Promise<string> {
  const providers = await layoutTree();
  const siblings = [providers.props.children.props.children].flat();

  const shell = siblings.find((element) => element.props.initialSidebarWidth !== undefined);
  if (shell?.props.initialSidebarWidth === undefined) {
    throw new Error("No element under the realtime gate carries initialSidebarWidth.");
  }

  return shell.props.initialSidebarWidth;
}

describe("app/(app)/layout", () => {
  it("hands the shell the width the request carried", async () => {
    jar.entries.set(SIDEBAR_COOKIE, "collapsed");

    expect(await widthHandedDown()).toBe("collapsed");
  });

  /**
   * A first visit has no cookie, and the wide nav is what the server should draw
   * — the flash this whole mechanism exists to remove is only a flash because the
   * two disagree.
   */
  it("falls back to the default when nothing was sent", async () => {
    expect(await widthHandedDown()).toBe(DEFAULT_SIDEBAR_WIDTH);
  });

  it("ignores a value that is not one of the two words", async () => {
    jar.entries.set(SIDEBAR_COOKIE, "68px");

    expect(await widthHandedDown()).toBe(DEFAULT_SIDEBAR_WIDTH);
  });

  /**
   * The realtime gate must sit *inside* the provider stack (it reads the
   * session and workspace contexts) and *around* the shell (every console
   * screen shares the one socket). Asserted by element type, not by rendering
   * — the gate's own behaviour has its own test file.
   */
  it("mounts the realtime gate between the providers and the shell", async () => {
    const providers = await layoutTree();

    expect(providers.props.children.type).toBe(RealtimeProvider);
  });

  /**
   * Not a style note. `proxy.ts` serves every `(app)` route a CSP whose inline
   * script needs a per-request nonce, and Next only stamps that nonce while
   * rendering a request — a prerendered console ships flight scripts with no
   * nonce under a header that forbids them, and the page is blank. The
   * `cookies()` read above happens to force the same thing, which is exactly why
   * the declaration has to stay: that was the accident that broke it last time.
   */
  it("declares itself dynamic, which is what the strict CSP tier requires", () => {
    expect(dynamic).toBe("force-dynamic");
  });
});
