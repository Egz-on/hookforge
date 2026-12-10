import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { resetAccessGrantForTests, setAccessGrant } from "@/lib/api/access-token";
import { resetActiveWorkspaceForTests, setActiveWorkspace } from "@/lib/api/active-workspace";
import { ENDPOINT_IDS } from "@/mocks/fixtures/endpoints";
import { server } from "@/mocks/node";

import { createApiKey, listApiKeys, revokeApiKey } from "./api-keys";
import { listAuditLogs } from "./audit";
import { listDeliveries, listDeliveryAttempts } from "./deliveries";
import { createEndpoint, deleteEndpoint, listEndpoints, updateEndpoint } from "./endpoints";
import { sendEvent } from "./events";
import {
  acceptInvitation,
  createInvitation,
  listInvitations,
  revokeInvitation,
} from "./invitations";
import { changeMemberRole, listMembers, removeMember } from "./members";

/**
 * The resource methods — the only layer in the app that speaks HTTP.
 *
 * What is worth asserting here is everything a hook cannot see: which URL was
 * built, which headers rode along, and what a status code became. The mapping to
 * view-models is the hooks' business and is tested there.
 */

const WORKSPACE = "f0a3c71d-5b28-4e94-86c0-9d1e7b2a4f63";

beforeEach(() => {
  setAccessGrant({ token: "test-access-token", expiresAt: Date.now() + 900_000 });
  setActiveWorkspace(WORKSPACE);
});

afterEach(() => {
  resetAccessGrantForTests();
  resetActiveWorkspaceForTests();
});

describe("listEndpoints", () => {
  it("rides the bearer and the workspace scope", async () => {
    let headers: Headers | null = null;
    server.use(
      http.get("*/api/v1/endpoints", ({ request }) => {
        headers = request.headers;
        return HttpResponse.json([]);
      }),
    );

    await listEndpoints();

    expect(headers!.get("authorization")).toBe("Bearer test-access-token");
    // A request with no `X-Workspace-Id` does not fail — the backend resolves a
    // single-membership caller's default — so a forgotten header reads the wrong
    // workspace silently. That is what makes this assertion worth having.
    expect(headers!.get("x-workspace-id")).toBe(WORKSPACE);
  });

  it("throws a contract error rather than returning a malformed list", async () => {
    server.use(http.get("*/api/v1/endpoints", () => HttpResponse.json([{ id: "not-a-uuid" }])));

    await expect(listEndpoints()).rejects.toMatchObject({ kind: "contract" });
  });
});

describe("createEndpoint", () => {
  it("returns the 201 body with its secret", async () => {
    const created = await createEndpoint({
      url: "https://api.example.com/hooks",
      event_types: ["order.created"],
    });

    expect(created.secret).toMatch(/^whsec_/);
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  /**
   * `EndpointCreate` is `additionalProperties: false`, so a stray key is a 422
   * rather than a field the server ignores — and the outbound parse is what
   * stops it before the round-trip.
   */
  it("strips a key the contract does not declare before sending", async () => {
    let sent: Record<string, unknown> | null = null;
    server.use(
      http.post("*/api/v1/endpoints", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ...ENDPOINT_RESPONSE, secret: "whsec_x" }, { status: 201 });
      }),
    );

    await createEndpoint({
      url: "https://api.example.com/hooks",
      event_types: ["order.created"],
      // @ts-expect-error — exactly the mistake the parse is here to catch.
      workspace_id: WORKSPACE,
    });

    expect(sent).not.toHaveProperty("workspace_id");
  });

  it("surfaces a 422 as a validation error carrying its field", async () => {
    await expect(
      createEndpoint({ url: "http://localhost:3000/hook", event_types: ["order.created"] }),
    ).rejects.toMatchObject({ kind: "validation" });
  });
});

const ENDPOINT_RESPONSE = {
  id: ENDPOINT_IDS.orders,
  url: "https://api.acme.example/hooks/orders",
  event_types: ["order.created"],
  is_active: true,
  failure_count: 0,
  created_at: "2026-05-02T11:20:04.000Z",
};

describe("updateEndpoint", () => {
  it("PATCHes the id it was given, path-encoded", async () => {
    let path: string | null = null;
    server.use(
      http.patch("*/api/v1/endpoints/:id", ({ request }) => {
        path = new URL(request.url).pathname;
        return HttpResponse.json(ENDPOINT_RESPONSE);
      }),
    );

    await updateEndpoint("a/../b", { is_active: false });

    // Encoded, so an id from a route param cannot escape into the URL's shape.
    expect(path).toBe("/api/v1/endpoints/a%2F..%2Fb");
  });

  it("never surfaces a secret, even if a read path sent one", async () => {
    server.use(
      http.patch("*/api/v1/endpoints/:id", () =>
        HttpResponse.json({ ...ENDPOINT_RESPONSE, secret: "whsec_leaked" }),
      ),
    );

    const updated = await updateEndpoint(ENDPOINT_IDS.orders, { is_active: false });

    expect(JSON.stringify(updated)).not.toContain("whsec_");
  });
});

describe("deleteEndpoint", () => {
  it("resolves on a 204 with no body to parse", async () => {
    await expect(deleteEndpoint(ENDPOINT_IDS.orders)).resolves.toBeUndefined();

    // …and the row really is gone from the mock backend.
    const remaining = await listEndpoints();
    expect(remaining.some((endpoint) => endpoint.id === ENDPOINT_IDS.orders)).toBe(false);
  });
});

describe("listDeliveries", () => {
  it("drops an unset filter instead of sending the string 'null'", async () => {
    let query: URLSearchParams | null = null;
    server.use(
      http.get("*/api/v1/deliveries", ({ request }) => {
        query = new URL(request.url).searchParams;
        return HttpResponse.json([]);
      }),
    );

    await listDeliveries({ limit: 50, offset: 0, status: null, endpoint_id: null });

    expect(query!.get("limit")).toBe("50");
    expect(query!.has("status")).toBe(false);
    expect(query!.has("endpoint_id")).toBe(false);
  });
});

describe("listDeliveryAttempts", () => {
  it("reads an empty log as an answer rather than as a 404", async () => {
    server.use(http.get("*/api/v1/deliveries/:id/attempts", () => HttpResponse.json([])));

    await expect(listDeliveryAttempts("2c7e4a91-6d35-4f82-b0c9-8e1a5d47f206")).resolves.toEqual([]);
  });
});

describe("sendEvent", () => {
  const BODY = {
    message_id: "4d9b1e35-8c72-4a06-91fe-3b5c7d0a2e84",
    delivery_ids: [],
    duplicate: false,
  };

  /**
   * The whole reason `parse` was widened to receive the status: `apiFetch`
   * returns a value rather than a `Response`, and for this one route the status
   * carries information the body does not.
   */
  it("reports a 202 as accepted and a 200 as not", async () => {
    server.use(http.post("*/api/v1/events/send", () => HttpResponse.json(BODY, { status: 202 })));
    await expect(sendEvent({ event_type: "order.created", payload: {} })).resolves.toMatchObject({
      accepted: true,
    });

    server.use(http.post("*/api/v1/events/send", () => HttpResponse.json(BODY, { status: 200 })));
    await expect(sendEvent({ event_type: "order.created", payload: {} })).resolves.toMatchObject({
      accepted: false,
    });
  });

  it("omits an absent idempotency key rather than sending null", async () => {
    let sent: Record<string, unknown> | null = null;
    server.use(
      http.post("*/api/v1/events/send", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(BODY, { status: 202 });
      }),
    );

    await sendEvent({ event_type: "order.created", payload: { id: 1 } });

    expect(sent).toEqual({ event_type: "order.created", payload: { id: 1 } });
  });
});

/**
 * The phase-6 tenancy resources. The load-bearing assertions are about *where*
 * the workspace travels: members, invitations and audit scope by the URL path
 * and ignore the header, api-keys scope by the header and name no workspace in
 * the URL. A test that let the two blur would pass today and read the wrong
 * workspace the day the ambient selection and an explicit argument disagree.
 */

const OTHER_WORKSPACE = "0b9d8c7e-6f5a-4d3c-b2a1-908f7e6d5c4b";
const MEMBER_USER = "27c9e6b4-1d80-4f35-a9e2-6b3c0d5f8172";
const INVITATION_ID = "3e8a2b91-7c50-4d16-a8f4-2b9d6e0c5a37";
const API_KEY_ID = "5b2d8f70-1e94-4c36-a8d2-7f0b3e6c9a15";

const MEMBER_RESPONSE = {
  workspace_id: OTHER_WORKSPACE,
  user_id: MEMBER_USER,
  role: "member",
  created_at: "2026-04-11T07:00:00.000Z",
};

describe("listMembers", () => {
  it("scopes by the path it was given, not by the ambient header", async () => {
    let path: string | null = null;
    let headers: Headers | null = null;
    server.use(
      http.get("*/api/v1/workspaces/:workspaceId/members", ({ request }) => {
        path = new URL(request.url).pathname;
        headers = request.headers;
        return HttpResponse.json([MEMBER_RESPONSE]);
      }),
    );

    await listMembers(OTHER_WORKSPACE);

    // The workspace in the URL is the caller's argument — deliberately not the
    // switcher's selection, which stays behind in the header the route ignores.
    expect(path).toBe(`/api/v1/workspaces/${OTHER_WORKSPACE}/members`);
    expect(headers!.get("x-workspace-id")).toBe(WORKSPACE);
  });
});

describe("changeMemberRole", () => {
  it("PATCHes both ids path-encoded, so neither can escape into the URL's shape", async () => {
    let path: string | null = null;
    let sent: Record<string, unknown> | null = null;
    server.use(
      http.patch("*/api/v1/workspaces/:workspaceId/members/:userId", async ({ request }) => {
        path = new URL(request.url).pathname;
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(MEMBER_RESPONSE);
      }),
    );

    await changeMemberRole("a/../b", "c/../d", { role: "admin" });

    expect(path).toBe("/api/v1/workspaces/a%2F..%2Fb/members/c%2F..%2Fd");
    expect(sent).toEqual({ role: "admin" });
  });
});

describe("removeMember", () => {
  it("resolves on a 204 with no body to parse", async () => {
    server.use(
      http.delete(
        "*/api/v1/workspaces/:workspaceId/members/:userId",
        () => new HttpResponse(null, { status: 204 }),
      ),
    );

    await expect(removeMember(OTHER_WORKSPACE, MEMBER_USER)).resolves.toBeUndefined();
  });
});

describe("listInvitations", () => {
  it("builds the path-scoped collection URL", async () => {
    let path: string | null = null;
    server.use(
      http.get("*/api/v1/workspaces/:workspaceId/invitations", ({ request }) => {
        path = new URL(request.url).pathname;
        return HttpResponse.json([]);
      }),
    );

    await listInvitations(OTHER_WORKSPACE);

    expect(path).toBe(`/api/v1/workspaces/${OTHER_WORKSPACE}/invitations`);
  });
});

describe("createInvitation", () => {
  it("returns the 201 reference, which carries no token to leak", async () => {
    server.use(
      http.post("*/api/v1/workspaces/:workspaceId/invitations", () =>
        HttpResponse.json(
          {
            invitation_id: INVITATION_ID,
            email: "sam@example.com",
            role: "member",
            expires_at: "2026-07-24T09:00:00.000Z",
          },
          { status: 201 },
        ),
      ),
    );

    const created = await createInvitation(OTHER_WORKSPACE, {
      email: "sam@example.com",
      role: "member",
    });

    expect(created.invitation_id).toBe(INVITATION_ID);
    expect(JSON.stringify(created)).not.toContain("token");
  });
});

describe("revokeInvitation", () => {
  it("resolves on the 204 of a hard delete", async () => {
    server.use(
      http.delete(
        "*/api/v1/workspaces/:workspaceId/invitations/:invitationId",
        () => new HttpResponse(null, { status: 204 }),
      ),
    );

    await expect(revokeInvitation(OTHER_WORKSPACE, INVITATION_ID)).resolves.toBeUndefined();
  });
});

describe("acceptInvitation", () => {
  /**
   * The one public POST: the token in the body is the whole credential. A
   * logged-out invitee holds no access token, so anything but an explicit
   * `authenticated: false` would send this request through the refresh
   * handshake first — and a dead session cookie would turn "accept this
   * invite" into a refresh failure the invitee cannot fix.
   */
  it("sends no credentials and never touches the refresh handshake", async () => {
    resetAccessGrantForTests();

    let refreshCalls = 0;
    let headers: Headers | null = null;
    server.use(
      http.post("*/api/session/refresh", () => {
        refreshCalls += 1;
        return HttpResponse.json({ detail: "No session.", code: "no_session" }, { status: 401 });
      }),
      http.post("*/api/v1/invitations/accept", ({ request }) => {
        headers = request.headers;
        return HttpResponse.json({
          workspace_id: OTHER_WORKSPACE,
          user_id: MEMBER_USER,
          role: "member",
        });
      }),
    );

    const accepted = await acceptInvitation({ token: "invite-token", password: "s3cure-enough" });

    expect(accepted.workspace_id).toBe(OTHER_WORKSPACE);
    expect(headers!.get("authorization")).toBeNull();
    expect(headers!.get("x-workspace-id")).toBeNull();
    expect(refreshCalls).toBe(0);
  });

  it("still sends nothing identifying when a session happens to exist", async () => {
    // A logged-in admin can open an invite link too. The route ignores any
    // bearer, so attaching one could only leak — asserted absent here even
    // though `beforeEach` put a token and a workspace within easy reach.
    let headers: Headers | null = null;
    server.use(
      http.post("*/api/v1/invitations/accept", ({ request }) => {
        headers = request.headers;
        return HttpResponse.json({
          workspace_id: OTHER_WORKSPACE,
          user_id: MEMBER_USER,
          role: "member",
        });
      }),
    );

    await acceptInvitation({ token: "invite-token" });

    expect(headers!.get("authorization")).toBeNull();
    expect(headers!.get("x-workspace-id")).toBeNull();
  });
});

describe("listAuditLogs", () => {
  it("builds the path-scoped URL and drops unset filters", async () => {
    let path: string | null = null;
    let query: URLSearchParams | null = null;
    server.use(
      http.get("*/api/v1/workspaces/:workspaceId/audit-logs", ({ request }) => {
        const url = new URL(request.url);
        path = url.pathname;
        query = url.searchParams;
        return HttpResponse.json([]);
      }),
    );

    await listAuditLogs(OTHER_WORKSPACE, {
      limit: 50,
      offset: 0,
      action: null,
      resource_type: null,
    });

    expect(path).toBe(`/api/v1/workspaces/${OTHER_WORKSPACE}/audit-logs`);
    expect(query!.get("limit")).toBe("50");
    expect(query!.get("offset")).toBe("0");
    // Dropped, not the string "null" — FastAPI would 422 the literal.
    expect(query!.has("action")).toBe(false);
    expect(query!.has("resource_type")).toBe(false);
  });
});

describe("listApiKeys", () => {
  it("names no workspace in the URL and scopes by the riding header instead", async () => {
    let path: string | null = null;
    let headers: Headers | null = null;
    server.use(
      http.get("*/api/v1/api-keys", ({ request }) => {
        path = new URL(request.url).pathname;
        headers = request.headers;
        return HttpResponse.json([]);
      }),
    );

    await listApiKeys();

    // The inverse of the members assertion: here the header IS the scope, and
    // forgetting it would silently read a single-membership caller's default.
    expect(path).toBe("/api/v1/api-keys");
    expect(headers!.get("x-workspace-id")).toBe(WORKSPACE);
    expect(headers!.get("authorization")).toBe("Bearer test-access-token");
  });
});

describe("createApiKey", () => {
  it("returns the 201 body with its raw key", async () => {
    server.use(
      http.post("*/api/v1/api-keys", () =>
        HttpResponse.json(
          {
            id: API_KEY_ID,
            name: "ci-deploys",
            raw_key: "hf_live_0123456789abcdef",
            created_at: "2026-07-01T12:00:00.000Z",
          },
          { status: 201 },
        ),
      ),
    );

    const created = await createApiKey({ name: "ci-deploys" });

    expect(created.raw_key).toBe("hf_live_0123456789abcdef");
    expect(created.id).toBe(API_KEY_ID);
  });
});

describe("revokeApiKey", () => {
  it("resolves on the 204 of a soft revoke", async () => {
    server.use(http.delete("*/api/v1/api-keys/:id", () => new HttpResponse(null, { status: 204 })));

    await expect(revokeApiKey(API_KEY_ID)).resolves.toBeUndefined();
  });
});
