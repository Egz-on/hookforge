import { describe, expect, it } from "vitest";

import {
  AUDIT_ACTIONS,
  AUDIT_RESOURCE_TYPES,
  NO_AUDIT_FILTERS,
  hasAuditFilters,
  isBareDate,
  readAuditFilters,
  toAuditQuery,
  writeAuditFilters,
  type AuditFilters,
} from "./audit-filters";

function params(query: string): URLSearchParams {
  return new URLSearchParams(query);
}

describe("readAuditFilters — the URL is untrusted input", () => {
  it("reads the four filters the API can actually query", () => {
    const filters = readAuditFilters(
      params(
        "action=member.role_changed&resource_type=workspace_member&from=2026-07-01&to=2026-07-21",
      ),
    );

    expect(filters.action).toBe("member.role_changed");
    expect(filters.resourceType).toBe("workspace_member");
    expect(filters.from).toBe("2026-07-01");
    expect(filters.to).toBe("2026-07-21");
  });

  /**
   * The reason this module exists. `?action=<script>` must not reach a request,
   * a query key, or a `<select>`'s value — and the answer is to *drop* it rather
   * than to throw, so a mangled link shows the ledger rather than an error page.
   */
  it("drops an action outside the backend's vocabulary", () => {
    expect(readAuditFilters(params("action=<script>alert(1)</script>")).action).toBeNull();
    expect(readAuditFilters(params("action=member.promoted")).action).toBeNull();
    expect(readAuditFilters(params("action=")).action).toBeNull();
  });

  it("drops a resource type the backend never writes — including the friendly word", () => {
    // "member" is the label; "workspace_member" is the value. A URL carrying the
    // label is a URL this app did not write.
    expect(readAuditFilters(params("resource_type=member")).resourceType).toBeNull();
    expect(readAuditFilters(params("resource_type=../../etc")).resourceType).toBeNull();
  });

  it("drops a date that is not a real calendar day", () => {
    expect(readAuditFilters(params("from=yesterday")).from).toBeNull();
    expect(readAuditFilters(params("from=2026-02-31")).from).toBeNull();
    // A full instant is well-formed time, but not something the pickers emit —
    // only the bare day round-trips.
    expect(readAuditFilters(params("to=2026-07-01T09:00:00Z")).to).toBeNull();
  });

  it("reads an absent query string as no filters at all", () => {
    expect(readAuditFilters(params(""))).toEqual(NO_AUDIT_FILTERS);
    expect(hasAuditFilters(NO_AUDIT_FILTERS)).toBe(false);
  });
});

describe("isBareDate — the codec's day rule, shared with the picker", () => {
  /**
   * The invariant under test is picker-Apply ⇒ codec-accepts: the
   * `DateRangePicker` gates its Apply on this exact predicate, so for every
   * string the two functions must agree — a value `isBareDate` blesses that
   * `readAuditFilters` then drops would be a filter that vanishes without
   * feedback the moment the URL is read back.
   */
  it("accepts what readAuditFilters keeps", () => {
    for (const value of ["2026-07-21", "2026-02-28", "0100-01-01"]) {
      expect(isBareDate(value)).toBe(true);
      expect(readAuditFilters(params(`from=${value}`)).from).toBe(value);
    }
  });

  it("rejects what readAuditFilters drops — including the 0001–0099 years", () => {
    // `new Date(26, …)` reads 26 as 1926, so the round-trip check fails for
    // the whole two-digit era — exactly why the picker must refuse `0026-…`
    // before Apply, instead of applying a filter the next read erases.
    for (const value of ["0026-07-21", "2026-02-31", "yesterday", "2026-07-01T09:00:00Z"]) {
      expect(isBareDate(value)).toBe(false);
      expect(readAuditFilters(params(`from=${value}`)).from).toBeNull();
    }
  });
});

describe("writeAuditFilters", () => {
  it("round-trips through the reader", () => {
    const filters: AuditFilters = {
      action: "invitation.revoked",
      resourceType: "invitation",
      from: "2026-07-01",
      to: null,
    };

    expect(readAuditFilters(params(writeAuditFilters(filters)))).toEqual(filters);
  });

  /**
   * An empty query string rather than `?action=&resource_type=`: clearing the
   * form should get the address back to something a person can read and paste.
   */
  it("writes nothing at all for empty filters", () => {
    expect(writeAuditFilters(NO_AUDIT_FILTERS)).toBe("");
  });

  it("spells the same filters the same way every time", () => {
    const a: AuditFilters = { ...NO_AUDIT_FILTERS, action: "member.removed" };
    const b: AuditFilters = { to: null, from: null, resourceType: null, action: "member.removed" };

    expect(writeAuditFilters(a)).toBe(writeAuditFilters(b));
  });
});

describe("toAuditQuery — a date input is not an instant", () => {
  it("widens `to` to the start of the next local day, because the backend's until is exclusive", () => {
    const query = toAuditQuery(
      { ...NO_AUDIT_FILTERS, from: "2026-07-21", to: "2026-07-21" },
      0,
      50,
    );

    const since = new Date(query.since!);
    const until = new Date(query.until!);

    // Local midnight, both of them — the backend applies `since <= t < until`,
    // so the single chosen day is exactly the half-open range between the two.
    expect(since.getDate()).toBe(21);
    expect(since.getHours()).toBe(0);
    expect(until.getDate()).toBe(22);
    expect(until.getHours()).toBe(0);
  });

  it("reads a bare date as local midnight, not as UTC midnight", () => {
    const query = toAuditQuery({ ...NO_AUDIT_FILTERS, from: "2026-07-21" }, 0, 50);

    expect(query.since).toBe(new Date(2026, 6, 21).toISOString());
  });

  it("omits an unset filter rather than sending the string 'null'", () => {
    const query = toAuditQuery(NO_AUDIT_FILTERS, 0, 50);

    expect(query).toEqual({ limit: 50, offset: 0 });
    expect("action" in query).toBe(false);
    expect("since" in query).toBe(false);
  });

  it("passes the paging window and the vocabulary values through verbatim", () => {
    const query = toAuditQuery(
      { action: "invitation.created", resourceType: "workspace_member", from: null, to: null },
      100,
      50,
    );

    expect(query.offset).toBe(100);
    expect(query.limit).toBe(50);
    expect(query.action).toBe("invitation.created");
    expect(query.resource_type).toBe("workspace_member");
  });
});

describe("the vocabulary is the backend's, verbatim", () => {
  /**
   * These arrays feed the select options and the URL reader, so a drift here is
   * a filter that silently matches nothing. The values are the ones the Phase 6
   * use cases write — `workspace_member`, never the friendlier `member`.
   */
  it("locks the action list to what Phase 6 actually writes", () => {
    expect(AUDIT_ACTIONS).toEqual([
      "invitation.created",
      "invitation.accepted",
      "invitation.revoked",
      "member.role_changed",
      "member.removed",
    ]);
  });

  it("locks the resource types to the backend's own nouns", () => {
    expect(AUDIT_RESOURCE_TYPES).toEqual(["invitation", "workspace_member"]);
  });
});
