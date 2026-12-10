"use client";

import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import type { AuditEntry } from "@/lib/domain/types";
import { formatDateTime } from "@/lib/utils/format";

/**
 * One ledger row, in full — the panel the screen renders *beside* the
 * virtualised table when a row is selected, rather than an inline expansion
 * (fixed row heights are what keep the virtualizer's window math constant-time;
 * the table's docblock owns that trade).
 *
 * The metadata is the backend's free-form JSON, and it is rendered as **text**
 * inside `<pre><code>` — React's default escaping is the entire defence, and it
 * is enough precisely because nothing here ever reaches for
 * `dangerouslySetInnerHTML`. An invitation email, a role name, any value in
 * that object is attacker-influencable in principle (an invite can be sent to
 * any address), so the test for this file plants a `<script>` in a metadata
 * value and asserts it comes out as characters.
 *
 * Presentational and gate-ignorant: the screen decides when this mounts and
 * owns the selection state; this file only knows what an entry looks like.
 */

export interface AuditEntryDetailProps {
  entry: AuditEntry;
  onClose(): void;
  className?: string;
}

/** A label/value pair; the dash for absent values is a fact, not a zero. */
function DetailItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-faint text-[11px] font-semibold tracking-[0.06em] uppercase">{label}</dt>
      <dd className="text-text font-mono text-[13px] break-all">{value}</dd>
    </div>
  );
}

export function AuditEntryDetail({ entry, onClose, className }: AuditEntryDetailProps) {
  return (
    <Panel
      as="section"
      aria-label="Audit entry details"
      className={className}
      header={
        <div className="flex items-center justify-between gap-3">
          <span>Entry details</span>
          {/* The screen keeps the table mounted while this panel is open, so
              closing needs no focus choreography — the trigger row is still
              exactly where it was. */}
          <Button variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          <DetailItem label="Action" value={entry.action} />
          <DetailItem label="Actor" value={entry.actorUserId} />
          <DetailItem
            label="Resource"
            value={entry.resourceId === null ? "—" : `${entry.resourceType} ${entry.resourceId}`}
          />
          <DetailItem label="IP address" value={entry.ipAddress ?? "—"} />
          <DetailItem label="Time" value={formatDateTime(entry.createdAt)} />
          <DetailItem label="Entry id" value={entry.id} />
        </dl>

        <div className="flex flex-col gap-1.5">
          <p className="text-faint text-[11px] font-semibold tracking-[0.06em] uppercase">
            Metadata
          </p>
          {/* Escaped pretty JSON, as text nodes only — never
              dangerouslySetInnerHTML; see the header essay. */}
          <pre className="border-hairline bg-raised overflow-x-auto rounded-[10px] border p-3">
            <code className="text-text font-mono text-[12px] leading-relaxed">
              {JSON.stringify(entry.metadata, null, 2)}
            </code>
          </pre>
        </div>
      </div>
    </Panel>
  );
}
