/**
 * Cache identity for the alerting slice: the rules list (unpaginated by
 * contract) and the notifications ledger (offset-paged, so the key holds no
 * page — the infinite query owns its own pages under one entry).
 */
export const alertKeys = {
  all: ["alerts"] as const,
  rules: () => [...alertKeys.all, "rules"] as const,
  rule: (id: string) => [...alertKeys.all, "rule", id] as const,
  notifications: () => [...alertKeys.all, "notifications"] as const,
};
