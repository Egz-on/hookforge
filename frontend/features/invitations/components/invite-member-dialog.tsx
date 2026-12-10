"use client";

import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ROLE_LABEL } from "@/components/ui/role-badge";
import { Select } from "@/components/ui/select";
import { ASSIGNABLE_ROLES } from "@/lib/domain/capability";
import { fieldErrorsFrom } from "@/lib/utils/field-errors";

import { inviteFormSchema, type InviteFormValues } from "../schemas";

/**
 * The invite dialog: an email, a role, and nothing else — because that is the
 * whole request body.
 *
 * It owns its draft and nothing else. Submitting is the caller's business —
 * the dialog does not know whether it is talking to a mutation, and it never
 * sees an error type. `errors` arrives as a plain `field → message` map, the
 * same shape whether it came from Zod in this tab or from a 422 a round-trip
 * later, so there is one rendering path instead of two.
 *
 * The role control is the ui `Select` over `ASSIGNABLE_ROLES` rather than the
 * members slice's `RoleSelect`, and that is the dependency rule, not taste:
 * one slice's components may not import another's, and this form wants a real
 * `Field` label anyway — the table's picker names itself with an `aria-label`
 * because a visible caption there would repeat the column header, while a form
 * without visible labels would just be worse. Both read their words from
 * `ROLE_LABEL`, so the two controls cannot drift.
 *
 * The content is conditionally mounted, not hidden, so closing and reopening
 * arrives with a blank draft. Radix moves focus to the first tabbable on open
 * — the email input — which is kept: the dialog exists to type an address.
 */

export interface InviteMemberDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  onSubmit(values: InviteFormValues): void;
  /** True while the send is in flight — disables the form and shows the wait. */
  pending: boolean;
  /** Server-side field errors — merged under this form's own, which are fresher. */
  errors?: Record<string, string>;
  /** Called on any edit, so a stale server error stops contradicting the field. */
  onDirty?(): void;
}

export function InviteMemberDialog({
  open,
  onOpenChange,
  onSubmit,
  pending,
  errors,
  onDirty,
}: InviteMemberDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? (
        <InviteContent
          onSubmit={onSubmit}
          onCancel={() => onOpenChange(false)}
          pending={pending}
          errors={errors}
          onDirty={onDirty}
        />
      ) : null}
    </Dialog>
  );
}

const EMPTY: Record<string, string> = {};

function InviteContent({
  onSubmit,
  onCancel,
  pending,
  errors = EMPTY,
  onDirty,
}: {
  onSubmit(values: InviteFormValues): void;
  onCancel(): void;
  pending: boolean;
  errors?: Record<string, string>;
  onDirty?(): void;
}) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InviteFormValues["role"]>("member");
  const [localErrors, setLocalErrors] = useState<Record<string, string>>(EMPTY);

  /**
   * Local first. A message this tab produced describes what is in the field
   * *now*; a server message describes what was submitted, which the user may
   * already have corrected.
   */
  const shown = { ...errors, ...localErrors };

  const touch = () => {
    setLocalErrors(EMPTY);
    onDirty?.();
  };

  /**
   * The DOM hands back a string; narrowing against the options list keeps the
   * draft's type honest without a cast — an impossible value (there is none,
   * the menu is closed-world) would simply be ignored.
   */
  const pickRole = (value: string) => {
    const next = ASSIGNABLE_ROLES.find((candidate) => candidate === value);
    if (next !== undefined) setRole(next);
  };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const values: InviteFormValues = { email: email.trim(), role };
    const parsed = inviteFormSchema.safeParse(values);

    if (!parsed.success) {
      setLocalErrors(fieldErrorsFrom(parsed.error));
      return;
    }

    setLocalErrors(EMPTY);
    onSubmit(values);
  }

  return (
    <DialogContent
      title="Invite a member"
      description="They get an emailed link that is valid for 72 hours. Whoever holds the address holds the invitation — identity is the email, proven at sign-in."
      size="md"
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-5">
        <Field label="Email" required error={shown.email}>
          {(control) => (
            <Input
              {...control}
              type="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                touch();
              }}
              autoComplete="off"
              spellCheck={false}
              placeholder="dana@example.com"
              disabled={pending}
            />
          )}
        </Field>

        <Field
          label="Role"
          required
          help="Admins can manage members, invitations and API keys. The owner role cannot be granted — there is exactly one owner."
          error={shown.role}
        >
          {(control) => (
            <Select
              {...control}
              value={role}
              onChange={(event) => {
                pickRole(event.target.value);
                touch();
              }}
              disabled={pending}
            >
              {ASSIGNABLE_ROLES.map((option) => (
                <option key={option} value={option}>
                  {ROLE_LABEL[option]}
                </option>
              ))}
            </Select>
          )}
        </Field>

        <div className="flex justify-end gap-2.5">
          <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" loading={pending}>
            Send invitation
          </Button>
        </div>
      </form>
    </DialogContent>
  );
}
