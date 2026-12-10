import type { DeliveryFilters } from "@/lib/domain/delivery-filters";

/**
 * Every cache address the deliveries slice uses.
 *
 * The filters are **part of the list key**, which is the one decision here worth
 * stating. A filter change has to be a *new* query with its own cache entry, not
 * an in-place mutation of the previous result: otherwise going back to a
 * previous filter refetches instead of hitting a warm cache, and two overlapping
 * filter changes can race so the slower request's rows land under the faster
 * one's label.
 *
 * The filters object is a plain record of `string | null`, so TanStack's
 * structural hashing is stable — `{status: "pending", endpointId: null}` and the
 * same object built in another order address the same entry. That is why
 * `DeliveryFilters` uses `null` rather than optional fields: `{}` and
 * `{status: null}` would hash differently and split one view across two entries.
 */
export const deliveryKeys = {
  all: ["deliveries"] as const,
  list: (filters: DeliveryFilters) => [...deliveryKeys.all, "list", filters] as const,
  detail: (id: string) => [...deliveryKeys.all, "detail", id] as const,
  /**
   * A namespace of its own rather than a suffix on `detail`, so refetching the
   * append-only log does not have to disturb the read model beside it — the two
   * are separate requests for the reason the backend keeps them separate.
   */
  attempts: (id: string) => [...deliveryKeys.all, "attempts", id] as const,
};
