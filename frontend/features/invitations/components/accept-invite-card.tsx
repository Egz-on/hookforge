"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { LinkButton } from "@/components/ui/link-button";
import { Panel } from "@/components/ui/panel";

/**
 * The invite route's whole surface: one card, four states, no data of its own.
 *
 * Pure and prop-driven — the screen owns the token, the mutation and the state
 * machine; this file owns the pixels and the copy defaults. There is no
 * preview endpoint (the contract exposes none), so the form can honestly say
 * only that *a* Hookforge workspace wants the reader: no workspace name, no
 * inviter, and `invalid`/`expired` are learned from the accept attempt rather
 * than shown up front.
 *
 * Styling is the auth-card family — same centring, same raised 420px panel —
 * but the card is rebuilt on `Panel` rather than importing
 * `features/auth/components/auth-card`: the dependency rule gives one slice's
 * components no arrow into another's, and widening the boundary for a border
 * radius would be the wrong trade. Copy arrives through an overridable `copy`
 * prop with English defaults, so the screen can feed the i18n catalog through
 * while a story renders correctly with no provider at all.
 */

/**
 * The mark, re-declared a third time (marketing wordmark → auth-card → here),
 * each for the same reason: no legal import path between the owners. The
 * auth-card copy already records the resolution — this recipe now owes
 * `components/ui` a home — but that move touches another slice's file and a
 * design-system directory, neither of which belongs to this change. Same
 * hairline square, same glowing accent dot, so the brands cannot drift.
 */
function InviteMark() {
  return (
    <span className="flex items-center gap-2.5">
      <span
        aria-hidden="true"
        className="border-hairline bg-panel inline-grid size-7 place-items-center rounded-lg border"
      >
        <span className="bg-accent size-2 rounded-full shadow-[0_0_12px_var(--accent)]" />
      </span>
      <span className="font-display text-[19px] font-semibold tracking-[-0.01em]">Hookforge</span>
    </span>
  );
}

export type AcceptInviteState = "form" | "accepted" | "invalid" | "expired";

/** Every sentence the card can say, overridable one at a time. */
export interface AcceptInviteCopy {
  title: string;
  subtitle: string;
  /** What accepting actually does — the honest substitute for a preview. */
  explainer: string;
  passwordLabel: string;
  passwordHelp: string;
  accept: string;
  decline: string;
  accepted: string;
  signIn: string;
  /** Prefix for the plain-text role line on the accepted panel. */
  roleLabel: string;
  expired: string;
  invalid: string;
}

export const DEFAULT_ACCEPT_INVITE_COPY: AcceptInviteCopy = {
  title: "You're invited",
  subtitle: "Someone added you to their Hookforge workspace.",
  explainer:
    "You've been invited to join a Hookforge workspace. Accepting adds the invitation's email address as a member — and creates your account if you don't have one yet.",
  passwordLabel: "Password",
  passwordHelp:
    "Enter your existing Hookforge password, or choose a password if you do not have an account yet.",
  accept: "Accept invitation",
  decline: "Not now",
  accepted: "Invitation accepted. Sign in to open the workspace.",
  signIn: "Sign in",
  roleLabel: "Your role",
  expired: "This invitation has expired. Ask for a new one.",
  invalid: "This invitation link isn't valid. It may have been revoked.",
};

export interface AcceptInviteCardProps {
  state: AcceptInviteState;
  pending: boolean;
  /** The password field's message — the backend's own sentence, verbatim. */
  passwordError?: string;
  /** Form-level failure copy (rate limit, server trouble); fields keep their own. */
  generalError?: string;
  /**
   * The joined role, shown as plain text on the accepted panel. A string on
   * purpose — the role badge belongs to the members surface, and the one fact
   * worth carrying out of this flow is the word itself.
   */
  acceptedRole?: string;
  /** Partial overrides over the English defaults — the screen's i18n seam. */
  copy?: Partial<AcceptInviteCopy>;
  /** A password is required for both existing and new accounts. */
  onAccept(password: string | null): void;
}

export function AcceptInviteCard({
  state,
  pending,
  passwordError,
  generalError,
  acceptedRole,
  copy,
  onAccept,
}: AcceptInviteCardProps) {
  const text: AcceptInviteCopy = { ...DEFAULT_ACCEPT_INVITE_COPY, ...copy };
  const [password, setPassword] = useState("");

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onAccept(password === "" ? null : password);
  }

  return (
    <div
      data-enter
      className="flex min-h-dvh flex-col items-center justify-center gap-7 px-4 py-12"
    >
      <InviteMark />

      <Panel variant="raised" className="w-full max-w-[420px]" bodyClassName="px-6 py-6 sm:px-7">
        <h1 className="font-display text-[22px] leading-tight font-semibold tracking-[-0.01em]">
          {text.title}
        </h1>
        {state === "form" ? (
          <p className="text-muted mt-2 text-[14px] leading-[1.5]">{text.subtitle}</p>
        ) : null}

        <div className="mt-6">
          {/* The terminal announcements live in a `status` region that is
              mounted from the very first render, empty: assistive tech only
              announces changes *inside* a region it is already watching, so a
              region that appeared together with its first sentence would be
              routinely missed. An empty div costs no layout here — the body is
              a plain block, not a gapped flex column. */}
          <div role="status">
            {state === "accepted" ? (
              <div className="flex flex-col gap-5">
                <p className="text-text text-[14px] leading-relaxed">{text.accepted}</p>
                {acceptedRole ? (
                  <p className="text-muted text-[13px]">
                    {text.roleLabel}:{" "}
                    <span className="text-text font-semibold">{acceptedRole}</span>
                  </p>
                ) : null}
                <LinkButton href="/login" size="md" className="justify-center">
                  {text.signIn}
                </LinkButton>
              </div>
            ) : state === "expired" || state === "invalid" ? (
              <p className="text-text text-[14px] leading-relaxed">
                {state === "expired" ? text.expired : text.invalid}
              </p>
            ) : null}
          </div>

          {state === "form" ? (
            <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-5">
              <p className="text-muted text-[14px] leading-relaxed">{text.explainer}</p>

              {/* Mounted whether or not it has anything to say, like the auth
                  banner: assistive tech announces changes inside a region it is
                  already watching, and one that appears with its first message
                  is routinely missed. The negative margin cancels the form gap
                  only while silent. */}
              <div role="alert" className="empty:-mb-5">
                {generalError ? (
                  <p className="border-failed text-failed-text rounded-[10px] border bg-[color-mix(in_srgb,var(--status-failed)_12%,transparent)] px-3.5 py-2.5 text-[13px] leading-[1.45]">
                    {generalError}
                  </p>
                ) : null}
              </div>

              <Field label={text.passwordLabel} help={text.passwordHelp} error={passwordError}>
                {(control) => (
                  <Input
                    {...control}
                    name="password"
                    type="password"
                    required
                    autoComplete="new-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                )}
              </Field>

              <Button type="submit" size="lg" loading={pending} className="mt-1 w-full">
                {text.accept}
              </Button>
            </form>
          ) : null}
        </div>
      </Panel>

      {state === "form" ? (
        <p className="text-muted text-[13px]">
          <Link href="/">{text.decline}</Link>
        </p>
      ) : null}
    </div>
  );
}
