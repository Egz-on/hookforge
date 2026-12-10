"use client";

import { ROLE_LABEL } from "@/components/ui/role-badge";
import { Select } from "@/components/ui/select";
import { ASSIGNABLE_ROLES, roleFromString, type WorkspaceRole } from "@/lib/domain/capability";

/**
 * The role picker — a styled native `<select>` constrained to the roles the
 * backend will actually grant.
 *
 * `owner` is never an option, and that is the single-owner model rendered as
 * an interface: the backend answers 409 to any attempt to assign it, so a menu
 * that offered the word would be offering a request that can only fail. The
 * options come from `ASSIGNABLE_ROLES` and their labels from `ROLE_LABEL`, so
 * the picker and the badge beside it can never disagree about what a role is
 * called.
 *
 * The label is an `aria-label`, not a rendered `<label>`: this control lives
 * in a table cell where a visible caption would repeat the column header, but
 * the accessible name still has to say *whose* role it changes — the caller
 * passes a sentence like "Change role for member 3d9a5c17".
 *
 * `onChange` re-narrows through `roleFromString` rather than casting: the DOM
 * hands back a string, and flooring an impossible value to least privilege is
 * the same total-function discipline the mapper applies to the wire.
 */

export interface RoleSelectProps {
  value: WorkspaceRole;
  onChange(next: WorkspaceRole): void;
  disabled?: boolean;
  /** The accessible name — real for assistive tech, never painted. */
  label: string;
}

export function RoleSelect({ value, onChange, disabled = false, label }: RoleSelectProps) {
  return (
    <Select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(roleFromString(event.target.value))}
      disabled={disabled}
    >
      {ASSIGNABLE_ROLES.map((role) => (
        <option key={role} value={role}>
          {ROLE_LABEL[role]}
        </option>
      ))}
    </Select>
  );
}
