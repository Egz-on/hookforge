"use client";

import { Button } from "@/components/ui/button";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import {
  AUDIT_ACTIONS,
  AUDIT_RESOURCE_TYPES,
  NO_AUDIT_FILTERS,
  hasAuditFilters,
  type AuditAction,
  type AuditFilters,
  type AuditResourceType,
} from "@/lib/domain/audit-filters";

/**
 * The ledger's filter bar. Pure and prop-driven — it emits complete
 * `AuditFilters` objects and never touches the URL itself; the screen's
 * URL-synced hook owns where the value lives.
 *
 * The dropdowns offer only the vocabulary the backend actually writes: an
 * action outside `AUDIT_ACTIONS` is a filter that can only match nothing, and
 * a select is the one control that makes offering the impossible impossible.
 * The *labels* are human ("Member role changed"); the *values* stay
 * backend-verbatim, because they travel to the URL and the wire.
 */

export interface AuditFilterBarProps {
  value: AuditFilters;
  onChange(next: AuditFilters): void;
}

const ACTION_LABEL: Record<AuditAction, string> = {
  "invitation.created": "Invitation created",
  "invitation.accepted": "Invitation accepted",
  "invitation.revoked": "Invitation revoked",
  "member.role_changed": "Member role changed",
  "member.removed": "Member removed",
};

/**
 * "Member" is fine as the human word — but the value underneath stays
 * `workspace_member`, the backend's own noun, because the reader drops anything
 * outside the verbatim vocabulary.
 */
const RESOURCE_LABEL: Record<AuditResourceType, string> = {
  invitation: "Invitation",
  workspace_member: "Member",
};

const ANY = "";

export function AuditFilterBar({ value, onChange }: AuditFilterBarProps) {
  const active = hasAuditFilters(value);

  return (
    // A `search` landmark rather than a bare div: it is a distinct region of
    // the page and the one a keyboard user jumps to when they want to change
    // what the ledger below is showing.
    <search className="border-hairline bg-panel flex flex-col gap-4 rounded-[14px] border p-4">
      <div className="flex flex-wrap items-end gap-4">
        <Field label="Action" className="w-full sm:w-56">
          {(control) => (
            <Select
              {...control}
              value={value.action ?? ANY}
              onChange={(event) =>
                onChange({
                  ...value,
                  action: event.target.value === ANY ? null : event.target.value,
                })
              }
            >
              <option value={ANY}>All actions</option>
              {AUDIT_ACTIONS.map((action) => (
                <option key={action} value={action}>
                  {ACTION_LABEL[action]}
                </option>
              ))}
            </Select>
          )}
        </Field>

        <Field label="Resource" className="w-full sm:w-44">
          {(control) => (
            <Select
              {...control}
              value={value.resourceType ?? ANY}
              onChange={(event) =>
                onChange({
                  ...value,
                  resourceType: event.target.value === ANY ? null : event.target.value,
                })
              }
            >
              <option value={ANY}>All resources</option>
              {AUDIT_RESOURCE_TYPES.map((resourceType) => (
                <option key={resourceType} value={resourceType}>
                  {RESOURCE_LABEL[resourceType]}
                </option>
              ))}
            </Select>
          )}
        </Field>

        {/* Not inside a `Field`: the picker is a button, not an input, and it
            already names its popover. The caption keeps the bar's rhythm. */}
        <div className="flex flex-col gap-1.5">
          <span className="text-text text-[13px] leading-none font-medium">Date range</span>
          <DateRangePicker
            value={{ from: value.from, to: value.to }}
            onChange={(range) => onChange({ ...value, from: range.from, to: range.to })}
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-3">
        <p className="text-faint text-[12px]">
          The filters live in the URL — this view is shareable and survives a reload.
        </p>

        {/* Rendered only when there is something to clear, rather than disabled:
            a permanently greyed control is a permanent question about why. */}
        {active ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onChange(NO_AUDIT_FILTERS)}
          >
            Clear filters
          </Button>
        ) : null}
      </div>
    </search>
  );
}
