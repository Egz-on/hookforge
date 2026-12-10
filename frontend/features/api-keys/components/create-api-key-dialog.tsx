"use client";

import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { fieldErrorsFrom } from "@/lib/utils/field-errors";

import {
  apiKeyCreateFormSchema,
  toApiKeyFormValues,
  type ApiKeyFormDraft,
  type ApiKeyFormValues,
} from "../schemas";

/**
 * The create-key dialog: a name, an optional expiry, and nothing else —
 * because that is the whole request body.
 *
 * It owns its draft and nothing else. Submitting is the caller's business —
 * the dialog does not know whether it is talking to a mutation, and it never
 * sees an error type. `errors` arrives as a plain `field → message` map, the
 * same shape whether it came from Zod in this tab or from a 422 a round-trip
 * later, so there is one rendering path instead of two.
 *
 * The expiry is a native `<input type="date">` — no date library, per the
 * design system — and the chosen day is pinned to *local midnight* on the way
 * out (see `toApiKeyFormValues` for why that is the honest reading). An empty
 * field means the key never expires, which the values spell as `null`.
 *
 * The content is conditionally mounted, not hidden, so closing and reopening
 * arrives with a blank draft — a stale name from the last key would be one
 * accidental Enter away from a duplicate.
 */

export interface CreateApiKeyDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  onSubmit(values: ApiKeyFormValues): void;
  /** True while the create is in flight — disables the form and shows the wait. */
  pending?: boolean;
  /** Server-side field errors — merged under this form's own, which are fresher. */
  errors?: Record<string, string>;
  /** Called on any edit, so a stale server error stops contradicting the field. */
  onDirty?(): void;
}

export function CreateApiKeyDialog({
  open,
  onOpenChange,
  onSubmit,
  pending = false,
  errors,
  onDirty,
}: CreateApiKeyDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? (
        <CreateContent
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

function CreateContent({
  onSubmit,
  onCancel,
  pending,
  errors = EMPTY,
  onDirty,
}: {
  onSubmit(values: ApiKeyFormValues): void;
  onCancel(): void;
  pending: boolean;
  errors?: Record<string, string>;
  onDirty?(): void;
}) {
  const [name, setName] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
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

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const draft: ApiKeyFormDraft = { name: name.trim(), expiresAt };
    const parsed = apiKeyCreateFormSchema.safeParse(draft);

    if (!parsed.success) {
      setLocalErrors(fieldErrorsFrom(parsed.error));
      return;
    }

    setLocalErrors(EMPTY);
    onSubmit(toApiKeyFormValues(parsed.data));
  }

  return (
    <DialogContent
      title="New API key"
      description="The key authorizes server-to-server calls to this workspace's API. You will see its value exactly once, right after it is created."
      size="md"
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-5">
        <Field
          label="Name"
          required
          help="What this key is for — the console tells keys apart by nothing else."
          error={shown.name}
        >
          {(control) => (
            <Input
              {...control}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                touch();
              }}
              autoComplete="off"
              spellCheck={false}
              placeholder="CI deploy hook"
              disabled={pending}
            />
          )}
        </Field>

        <Field
          label="Expires"
          help="Leave blank and the key never expires. A chosen day takes effect at its start, in your own timezone."
          error={shown.expiresAt}
        >
          {(control) => (
            <Input
              {...control}
              type="date"
              value={expiresAt}
              onChange={(event) => {
                setExpiresAt(event.target.value);
                touch();
              }}
              disabled={pending}
            />
          )}
        </Field>

        <div className="flex justify-end gap-2.5">
          <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" loading={pending}>
            Create key
          </Button>
        </div>
      </form>
    </DialogContent>
  );
}
