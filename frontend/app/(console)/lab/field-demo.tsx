"use client";

import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

/**
 * `Field` takes its control as a render prop, and a function cannot cross the
 * server/client boundary — so the form demo is an island. That constraint is the
 * point of the primitive rather than a flaw in it: the wiring (`id`,
 * `aria-describedby`, `aria-invalid`) is handed to the control instead of being
 * retyped at every call site.
 */
export function FieldDemo() {
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <Field label="Endpoint URL" required help="Where Hookforge posts each event.">
        {(control) => (
          <Input {...control} type="url" placeholder="https://api.example.com/webhooks" />
        )}
      </Field>

      <Field label="Signing secret" help="Stored encrypted; shown once on creation.">
        {(control) => <Input {...control} type="password" defaultValue="whsec_example" />}
      </Field>

      <Field label="Timeout (seconds)" help="Hard cap on a single attempt.">
        {(control) => <Input {...control} type="number" defaultValue={10} min={1} max={30} />}
      </Field>

      <Field label="Disabled field" help="Nothing to fill in yet.">
        {(control) => <Input {...control} disabled defaultValue="Read only" />}
      </Field>

      <Field label="Invalid URL" error="Must be an absolute https:// URL.">
        {(control) => <Input {...control} defaultValue="example.com/webhooks" />}
      </Field>

      {/* A warning is described but not `aria-invalid` — the value is suspicious,
          not rejected, which is exactly the Phase 3 SSRF advisory case. */}
      <Field label="Loopback URL" warning="Points at a private range; delivery may never leave.">
        {(control) => <Input {...control} defaultValue="http://127.0.0.1:4000/hooks" />}
      </Field>
    </div>
  );
}
