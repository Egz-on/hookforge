"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";

import { ErrorState } from "@/components/feedback/error-state";
import { SkeletonPanel } from "@/components/feedback/skeleton-block";
import { AlertDialog, AlertDialogContent } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AlertRuleForm } from "@/features/alerts/components/alert-rule-form";
import { AlertRuleList } from "@/features/alerts/components/alert-rule-list";
import { NotificationList } from "@/features/alerts/components/notification-list";
import { useAlertNotifications } from "@/features/alerts/hooks/use-alert-notifications";
import { useAlertRules } from "@/features/alerts/hooks/use-alert-rules";
import { useCreateAlertRule } from "@/features/alerts/hooks/use-create-alert-rule";
import { useDeleteAlertRule } from "@/features/alerts/hooks/use-delete-alert-rule";
import { useUpdateAlertRule } from "@/features/alerts/hooks/use-update-alert-rule";
import { toFormValues, toUpdateDto } from "@/features/alerts/schemas";
import { useEndpoints } from "@/features/endpoints/hooks/use-endpoints";
import type { AlertRule } from "@/lib/domain/types";

/**
 * The alerts console, and the one file in this route that knows how the
 * pieces connect.
 *
 * It lives in `app/` rather than in `features/alerts/components/` because it
 * composes across slices — the rules and their scope labels come from two
 * different ones — and the dependency rule is explicit that only the routing
 * layer may. Every component it mounts is prop-driven and axe-sweepable on its
 * own; this is where the hooks are.
 */

/**
 * `?panel=new` is how the ⌘K palette (and a shared link) reaches the create
 * dialog, exactly as on the endpoints screen. Editing is deliberately *not*
 * URL-addressed: an edit dialog is seeded from a row the user just clicked —
 * state the URL cannot carry without a refetch-and-find dance — and no palette
 * command targets "edit rule X". Row-initiated dialogs use row state, the same
 * split the endpoints screen draws for its delete confirm.
 */
const PANEL_PARAM = "panel";
const CREATE_PANEL = "new";

export function AlertsScreen() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const panel = searchParams.get(PANEL_PARAM);

  const { rules, isLoading, error, refetch } = useAlertRules();
  const notifications = useAlertNotifications();
  const { endpoints } = useEndpoints();

  /**
   * Open because the *button* was pressed or because the URL says so, both
   * read during render rather than synchronised in an effect — an effect that
   * mirrored `?panel=` into state would flash the dialog closed on a deep
   * link.
   */
  const [requestedLocally, setRequestedLocally] = useState(false);
  const creating = requestedLocally || panel === CREATE_PANEL;

  const [editing, setEditing] = useState<AlertRule | null>(null);
  const [deleting, setDeleting] = useState<AlertRule | null>(null);

  const closePanel = useCallback(() => {
    setRequestedLocally(false);
    // Cleared so the dialog does not reopen on Back or on a reload of the page
    // the user is now looking at.
    if (panel !== null) router.replace(pathname, { scroll: false });
  }, [panel, pathname, router]);

  const create = useCreateAlertRule({ onCreated: closePanel });
  const update = useUpdateAlertRule({ onUpdated: () => setEditing(null) });
  const remove = useDeleteAlertRule(deleting?.id ?? "", { onDeleted: () => setDeleting(null) });

  // Prepared once per list change: `AlertRule` carries ids, the tables want
  // words, and building a map per row would be quadratic for no reason.
  const endpointLabels = useMemo(
    () => new Map(endpoints.map((endpoint) => [endpoint.id, endpoint.url])),
    [endpoints],
  );
  const ruleLabels = useMemo(
    () => new Map(rules.map((rule) => [rule.id, rule.destination])),
    [rules],
  );

  return (
    <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-6">
      <header>
        <h1 className="font-display text-text text-[24px] leading-tight font-semibold tracking-[-0.01em]">
          Alerts
        </h1>
        <p className="text-muted mt-2 max-w-[62ch] text-[14px] leading-relaxed">
          Threshold rules watch delivery failures; the ledger shows every send.
        </p>
      </header>

      <Tabs defaultValue="rules" variant="line">
        <TabsList>
          <TabsTrigger value="rules">Rules</TabsTrigger>
          <TabsTrigger value="notifications">Notifications</TabsTrigger>
        </TabsList>

        <TabsContent value="rules" className="flex flex-col gap-4">
          <div className="flex justify-end">
            <Button onClick={() => setRequestedLocally(true)}>New rule</Button>
          </div>

          {error ? (
            <ErrorState
              title="The alert rules didn't load"
              description="Retrying re-runs just this request — your session and everything else on screen stay as they are."
              onRetry={refetch}
            />
          ) : isLoading ? (
            <SkeletonPanel rows={4} header={false} />
          ) : (
            <AlertRuleList
              rules={rules}
              endpointLabels={endpointLabels}
              onEdit={setEditing}
              onToggleActive={(rule) => update.update(rule.id, { is_active: !rule.isActive })}
              onDelete={setDeleting}
              togglePendingId={update.pendingId}
              empty={
                <EmptyState
                  title="No alert rules yet"
                  description="A rule watches delivery failures and emails you when a threshold is crossed inside its window."
                  action={<Button onClick={() => setRequestedLocally(true)}>New rule</Button>}
                />
              }
            />
          )}
        </TabsContent>

        <TabsContent value="notifications">
          {notifications.error ? (
            <ErrorState
              title="The notifications didn't load"
              description="Retrying re-runs just this request — the rules tab stays as it is."
              onRetry={notifications.refetch}
            />
          ) : notifications.isLoading ? (
            <SkeletonPanel rows={8} header={false} />
          ) : (
            <NotificationList
              notifications={notifications.notifications}
              ruleLabels={ruleLabels}
              hasNextPage={notifications.hasNextPage}
              isFetching={notifications.isFetchingNextPage}
              onLoadMore={notifications.fetchNextPage}
            />
          )}
        </TabsContent>
      </Tabs>

      <Dialog
        open={creating}
        onOpenChange={(open) => (open ? setRequestedLocally(true) : closePanel())}
      >
        {creating ? (
          <DialogContent
            title="New alert rule"
            description="Hookforge emails the destination when the failure threshold is crossed inside the window."
            size="lg"
          >
            <AlertRuleForm
              mode="create"
              endpoints={endpoints}
              submitting={create.isPending}
              errors={create.fieldErrors}
              onDirty={create.clearErrors}
              onSubmit={create.create}
              footer={
                <div className="flex justify-end gap-2.5">
                  <Button type="button" variant="ghost" onClick={closePanel}>
                    Cancel
                  </Button>
                  <Button type="submit" loading={create.isPending}>
                    Create rule
                  </Button>
                </div>
              }
            />
          </DialogContent>
        ) : null}
      </Dialog>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        {editing ? (
          <DialogContent
            title="Edit alert rule"
            description="Scope is set when a rule is created; everything else can change."
            size="lg"
          >
            <AlertRuleForm
              mode="edit"
              initial={toFormValues(editing)}
              endpoints={endpoints}
              submitting={update.isPending}
              errors={update.fieldErrors}
              onDirty={update.clearErrors}
              onSubmit={(values) => update.update(editing.id, toUpdateDto(values))}
              footer={
                <div className="flex justify-end gap-2.5">
                  <Button type="button" variant="ghost" onClick={() => setEditing(null)}>
                    Cancel
                  </Button>
                  <Button type="submit" loading={update.isPending}>
                    Save changes
                  </Button>
                </div>
              }
            />
          </DialogContent>
        ) : null}
      </Dialog>

      {/* An interruption demanding a decision, so it wears `alertdialog`
          semantics: announced urgently, no outside-click ambiguity, Cancel
          takes initial focus, and closing restores focus to the row control
          that opened it. */}
      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        {deleting ? (
          <AlertDialogContent
            title="Delete this alert rule?"
            description="It stops firing immediately. The notifications it already sent stay in the ledger."
            cancelLabel="Keep it"
            action={
              <Button variant="danger" loading={remove.isPending} onClick={remove.remove}>
                Delete rule
              </Button>
            }
          >
            <p className="text-text font-mono text-[13px] break-all">
              {`${deleting.channel} → ${deleting.destination}`}
            </p>
          </AlertDialogContent>
        ) : null}
      </AlertDialog>
    </div>
  );
}
