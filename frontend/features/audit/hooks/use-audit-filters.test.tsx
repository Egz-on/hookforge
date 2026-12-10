import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { NO_AUDIT_FILTERS } from "@/lib/domain/audit-filters";

import { useAuditFilters } from "./use-audit-filters";

/**
 * The URL as the source of truth for the filters.
 *
 * The router is mocked because the assertion is about *what* this hook asks the
 * router to do — a real one would navigate a jsdom document and prove nothing —
 * and the search params are handed in per test, because that is the input under
 * test.
 */

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
let params = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/settings/audit",
  useSearchParams: () => params,
}));

beforeEach(() => {
  params = new URLSearchParams();
  replace.mockClear();
});

function renderFilters(query = "") {
  params = new URLSearchParams(query);
  return renderHook(() => useAuditFilters());
}

describe("useAuditFilters", () => {
  it("reads the filters out of the query string", () => {
    const { result } = renderFilters("action=member.removed&resource_type=workspace_member");

    expect(result.current.filters.action).toBe("member.removed");
    expect(result.current.filters.resourceType).toBe("workspace_member");
  });

  /**
   * The search params feed both a request and a query key, so a crafted value
   * must be dropped rather than forwarded — and dropped rather than thrown on,
   * so a mangled link shows the ledger instead of an error page.
   */
  it("drops a value the server could never have answered", () => {
    const { result } = renderFilters("action=%3Cscript%3E&resource_type=member&from=yesterday");

    expect(result.current.filters).toEqual(NO_AUDIT_FILTERS);
  });

  it("writes a filter change back to the URL", () => {
    const { result } = renderFilters();

    result.current.setFilters({ ...NO_AUDIT_FILTERS, action: "invitation.created" });

    // `replace`, not `push`: stepping through a dropdown would otherwise leave
    // one history entry per selection and make Back walk the user through their
    // own filter edits.
    expect(replace).toHaveBeenCalledWith("/settings/audit?action=invitation.created", {
      scroll: false,
    });
  });

  it("clears back to a bare path rather than a row of empty parameters", () => {
    const { result } = renderFilters("action=invitation.created");

    result.current.clear();

    expect(replace).toHaveBeenCalledWith("/settings/audit", { scroll: false });
  });

  /**
   * The filters object is a query key, so a fresh identity on every render would
   * make every render a new cache entry — the exact thing the factory exists to
   * prevent.
   */
  it("keeps one identity for one query string", () => {
    const { result, rerender } = renderFilters("action=member.removed");
    const first = result.current.filters;

    rerender();

    expect(result.current.filters).toBe(first);
  });
});
