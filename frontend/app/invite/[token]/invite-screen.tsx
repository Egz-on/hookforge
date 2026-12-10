"use client";

import { useState } from "react";

import { useTranslations } from "@/features/i18n/hooks/use-translations";
import {
  AcceptInviteCard,
  type AcceptInviteState,
} from "@/features/invitations/components/accept-invite-card";
import {
  useAcceptInvitation,
  type AcceptedInvitation,
} from "@/features/invitations/hooks/use-accept-invitation";

/**
 * The one file on this route that knows how the pieces connect: the token from
 * the URL, the accept mutation, and the card that renders whichever of the
 * four states the attempt has earned.
 *
 * The state machine is derived during render, never mirrored into an effect:
 * `accepted` is the only local state (the 200 mints no session, so the success
 * has to be remembered somewhere), and everything else reads straight off the
 * hook's `failure` view-model. `invalid` and `expired` are terminal — the
 * token itself is unusable, so the form would be a lie — while
 * `passwordRequired` and the rate limit keep the form up with the message in
 * place, because those are failures a person can fix from here.
 *
 * Copy comes from the i18n catalog's `invite` namespace and is fed through the
 * card's `copy` prop. The card's own defaults are the same English sentences,
 * which is what keeps it storyable with no provider — the catalog is the
 * authority here, the defaults are the fallback there.
 *
 * The token lives in this closure and leaves through exactly one door: the
 * body of the accept request. It is never rendered, never logged, and never
 * put anywhere the query cache could serialise.
 */
export function InviteScreen({ token }: { token: string }) {
  const t = useTranslations("invite");
  const [accepted, setAccepted] = useState<AcceptedInvitation | null>(null);

  const { accept, isPending, failure } = useAcceptInvitation({ onAccepted: setAccepted });

  const state: AcceptInviteState =
    accepted !== null
      ? "accepted"
      : failure?.kind === "invalid"
        ? "invalid"
        : failure?.kind === "expired"
          ? "expired"
          : "form";

  return (
    <AcceptInviteCard
      state={state}
      pending={isPending}
      passwordError={failure?.kind === "passwordRequired" ? failure.fieldError : undefined}
      generalError={
        failure?.kind === "rateLimited" || failure?.kind === "other" ? failure.message : undefined
      }
      acceptedRole={accepted?.role}
      copy={{
        title: t("title"),
        subtitle: t("subtitle"),
        passwordLabel: t("passwordLabel"),
        passwordHelp: t("passwordHelp"),
        accept: t("accept"),
        decline: t("decline"),
        accepted: t("accepted"),
        expired: t("expired"),
        invalid: t("invalid"),
      }}
      onAccept={(password) => accept({ token, password })}
    />
  );
}
