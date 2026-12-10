import type { components, operations } from "./schema";

/**
 * The stable seam over the generated contract.
 *
 * `schema.d.ts` is machine-written from `openapi.json` and replaced wholesale on
 * every `npm run gen:api`, so nothing should depend on the generator's internal
 * shape (`components["schemas"][…]`) or on a name it happens to pick. These
 * aliases are the only DTO surface the rest of the codebase may learn a wire
 * shape from — when the contract moves, exactly one file has to.
 */

export type LoginRequestDto = components["schemas"]["LoginRequest"];
export type RegisterRequestDto = components["schemas"]["RegisterRequest"];
export type RegisterResponseDto = components["schemas"]["RegisterResponse"];
export type RefreshRequestDto = components["schemas"]["RefreshRequest"];
export type TokenResponseDto = components["schemas"]["TokenResponse"];
export type MeResponseDto = components["schemas"]["MeResponse"];
export type WorkspaceMembershipDto = components["schemas"]["WorkspaceMembershipItem"];
export type WorkspaceCreateDto = components["schemas"]["WorkspaceCreate"];

export type DeliveryDto = components["schemas"]["DeliveryResponse"];
export type DeliveryAttemptDto = components["schemas"]["DeliveryAttemptResponse"];
export type EndpointDto = components["schemas"]["EndpointResponse"];
export type MemberDto = components["schemas"]["MemberResponse"];
export type ErrorBodyDto = components["schemas"]["ErrorResponse"];

/**
 * The create-only response, and the only shape on the wire that carries a
 * signing secret.
 *
 * A separate model rather than a nullable field on `EndpointResponse`, which is
 * the backend's own doing and worth restating here: it makes leaking the secret
 * on a read path a *type* error rather than a review comment. Nothing in this
 * app may widen `EndpointDto` to include it.
 */
export type EndpointCreatedDto = components["schemas"]["EndpointCreatedResponse"];

export type EndpointCreateDto = components["schemas"]["EndpointCreate"];
export type EndpointUpdateDto = components["schemas"]["EndpointUpdate"];

export type EventSendRequestDto = components["schemas"]["EventSendRequest"];
export type EventSendResponseDto = components["schemas"]["EventSendResponse"];

/**
 * The durable statuses `GET /deliveries?status=` accepts — deliberately narrower
 * than the UI's five pills. `failed` is never persisted and `retrying` is
 * derived, so neither is requestable; both are computed in `lib/domain/mappers`.
 */
export type DeliveryStatusFilter = components["schemas"]["DeliveryStatusFilter"];

/**
 * `GET /deliveries`'s query string, taken from the generated operation rather
 * than retyped.
 *
 * Retyping it is how a `limit` bound drifts silently: the contract caps it at
 * 200 and defaults it to 50, and a hand-written interface records neither. This
 * alias means a contract change to the parameter list breaks `listDeliveries`
 * at build time.
 */
export type DeliveryListQueryDto = NonNullable<
  operations["list_deliveries"]["parameters"]["query"]
>;

/**
 * The Phase 4 read models: scalar analytics and the alerting ledger. Both are
 * responses only — the analytics routes take no body and no query, which is a
 * contract fact worth preserving in the types (there is no time-range parameter
 * to pass; the derived charts get their window from `GET /deliveries` instead).
 */
export type AnalyticsOverviewDto = components["schemas"]["AnalyticsOverviewResponse"];
export type EndpointAnalyticsDto = components["schemas"]["EndpointAnalyticsResponse"];

export type AlertRuleDto = components["schemas"]["AlertRuleResponse"];
export type AlertRuleCreateDto = components["schemas"]["AlertRuleCreate"];
export type AlertRuleUpdateDto = components["schemas"]["AlertRuleUpdate"];
export type AlertNotificationDto = components["schemas"]["AlertNotificationResponse"];

/** Same derivation as `DeliveryListQueryDto`, for the notifications ledger. */
export type AlertNotificationListQueryDto = NonNullable<
  operations["list_alert_notifications"]["parameters"]["query"]
>;

/**
 * The 202 body of `POST /deliveries/{id}/replay`: the clone's id and the job
 * that will dispatch it. Deliberately not a `DeliveryDto` — the new row is
 * fetched through the list like any other, so a stale copy never enters a cache.
 */
export type ReplayResponseDto = components["schemas"]["ReplayResponse"];

/**
 * The Phase 6 tenancy surface. `Role` is the one enum the contract narrows on
 * *requests* (`RoleChangeRequest`, `CreateInvitationRequest`) while every
 * *response* keeps `role` a plain string — the backend's own anti-drift stance,
 * mirrored in `lib/api/schemas`: a new role must never break a deserializer.
 */
export type RoleDto = components["schemas"]["Role"];
export type RoleChangeDto = components["schemas"]["RoleChangeRequest"];

export type InvitationDto = components["schemas"]["InvitationListItem"];
export type InvitationCreateDto = components["schemas"]["CreateInvitationRequest"];

/**
 * The 201 body of `POST /invitations` — deliberately WITHOUT the raw token.
 * The invitee receives it by email; the console only ever holds the reference.
 * Nothing in this app may learn an invite token from a create response.
 */
export type InvitationCreatedDto = components["schemas"]["InvitationResponse"];

export type InvitationAcceptDto = components["schemas"]["AcceptInvitationRequest"];
export type InvitationAcceptedDto = components["schemas"]["AcceptInvitationResponse"];

export type AuditLogItemDto = components["schemas"]["AuditLogItem"];

/** Same derivation as `DeliveryListQueryDto`, for the audit ledger's filters. */
export type AuditLogListQueryDto = NonNullable<
  operations["list_audit_logs"]["parameters"]["query"]
>;

export type ApiKeyDto = components["schemas"]["ApiKeyListItem"];
export type ApiKeyCreateDto = components["schemas"]["CreateApiKeyRequest"];

/**
 * The create-only response, and the only shape on the wire that carries a raw
 * API key — the same split `EndpointCreatedDto` restates above: a read path
 * that leaked the secret would be a *type* error, not a review comment.
 */
export type ApiKeyCreatedDto = components["schemas"]["ApiKeyResponse"];
