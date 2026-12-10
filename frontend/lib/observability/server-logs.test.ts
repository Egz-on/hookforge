import { afterEach, expect, it, vi } from "vitest";

import { installServerLogRedaction } from "./server-logs";

const original = console.error;
afterEach(() => {
  console.error = original;
});

it("redacts WS URL tokens and invitation capabilities in Next proxy errors", () => {
  const output = vi.fn();
  console.error = output;
  installServerLogRedaction();
  console.error(
    "Failed to proxy http://app:8000/ws/deliveries?token=private-token&workspace_id=123",
    new Error("request /invite/private-invite failed"),
  );
  const rendered = JSON.stringify(output.mock.calls);
  expect(rendered).not.toContain("private-token");
  expect(rendered).not.toContain("private-invite");
  expect(rendered).toContain("workspace_id=123");
  expect(rendered).toContain("request /invite/[token] failed");
});
