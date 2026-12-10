"use client";

import { useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

import { useCreateWorkspace } from "../hooks/use-create-workspace";

interface CreateWorkspaceDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  onCreated(): void;
}

export function CreateWorkspaceDialog({
  open,
  onOpenChange,
  onCreated,
}: CreateWorkspaceDialogProps) {
  const mutation = useCreateWorkspace(() => {
    onOpenChange(false);
    onCreated();
  });

  function close() {
    if (mutation.pending) return;
    mutation.reset();
    onOpenChange(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      {open ? <CreateWorkspaceContent {...mutation} onCancel={close} /> : null}
    </Dialog>
  );
}

function CreateWorkspaceContent({
  create,
  pending,
  error,
  reset,
  onCancel,
}: ReturnType<typeof useCreateWorkspace> & { onCancel(): void }) {
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string>();
  const form = useRef<HTMLFormElement>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 255) {
      setNameError("Enter a workspace name between 1 and 255 characters.");
      event.currentTarget.querySelector("input")?.focus();
      return;
    }
    setNameError(undefined);
    create(trimmed);
  }

  return (
    <DialogContent
      title="Add workspace"
      description="Keep a project's endpoints, deliveries and team in a separate workspace. You'll be its owner."
      size="sm"
      dismissable={!pending}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        form.current?.querySelector("input")?.focus();
      }}
    >
      <form ref={form} onSubmit={submit} noValidate className="flex flex-col gap-5">
        {error ? (
          <p role="alert" className="text-failed-text text-sm">
            {error}
          </p>
        ) : null}
        <Field label="Workspace name" required error={nameError}>
          {(control) => (
            <Input
              {...control}
              name="name"
              value={name}
              maxLength={255}
              required
              disabled={pending}
              autoComplete="off"
              placeholder="e.g. Production"
              onChange={(event) => {
                setName(event.target.value);
                setNameError(undefined);
                reset();
              }}
            />
          )}
        </Field>
        <div className="flex justify-end gap-2.5">
          <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" loading={pending}>
            Create workspace
          </Button>
        </div>
      </form>
    </DialogContent>
  );
}
