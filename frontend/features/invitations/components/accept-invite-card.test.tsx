import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import {
  AcceptInviteCard,
  DEFAULT_ACCEPT_INVITE_COPY,
  type AcceptInviteState,
} from "./accept-invite-card";

const STATES: AcceptInviteState[] = ["form", "accepted", "invalid", "expired"];

function renderCard(props: Partial<React.ComponentProps<typeof AcceptInviteCard>> = {}) {
  const onAccept = vi.fn();
  const view = render(
    <AcceptInviteCard state="form" pending={false} onAccept={onAccept} {...props} />,
  );
  return { ...view, onAccept };
}

describe("AcceptInviteCard", () => {
  it("explains the invitation without pretending to know what it cannot", () => {
    renderCard();

    expect(screen.getByRole("heading", { name: "You're invited", level: 1 })).toBeInTheDocument();
    // No preview endpoint exists, so the copy must not name a workspace or an
    // inviter — only what accepting does.
    expect(screen.getByText(DEFAULT_ACCEPT_INVITE_COPY.explainer)).toBeInTheDocument();
    expect(screen.getByText(DEFAULT_ACCEPT_INVITE_COPY.passwordHelp)).toBeInTheDocument();
  });

  it("submits the typed password", async () => {
    const user = userEvent.setup();
    const { onAccept } = renderCard();

    await user.type(screen.getByLabelText("Password"), "signal-room-2026");
    await user.click(screen.getByRole("button", { name: "Accept invitation" }));

    expect(onAccept).toHaveBeenCalledTimes(1);
    expect(onAccept).toHaveBeenCalledWith("signal-room-2026");
  });

  it("submits `null` for an empty password — the existing-account path", async () => {
    const user = userEvent.setup();
    const { onAccept } = renderCard();

    await user.click(screen.getByRole("button", { name: "Accept invitation" }));

    expect(onAccept).toHaveBeenCalledWith(null);
  });

  it("offers a way out that is a link, not a submit", () => {
    renderCard();

    expect(screen.getByRole("link", { name: "Not now" })).toHaveAttribute("href", "/");
  });

  it("marks the accept button busy while pending and blocks the double submit", () => {
    renderCard({ pending: true });

    const button = screen.getByRole("button", { name: "Accept invitation" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
  });

  it("puts the backend's sentence on the password field and announces the field invalid", () => {
    renderCard({ passwordError: "A password is required to create your account" });

    expect(screen.getByText("A password is required to create your account")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toHaveAttribute("aria-invalid", "true");
  });

  it("renders form-level failures in an alert region that is mounted before it speaks", () => {
    const { rerender, onAccept } = renderCard();

    // Watched while silent — that is what makes the change announceable.
    expect(screen.getByRole("alert")).toBeEmptyDOMElement();

    rerender(
      <AcceptInviteCard
        state="form"
        pending={false}
        generalError="Too many attempts. Wait 30 seconds and try again."
        onAccept={onAccept}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Too many attempts");
  });

  it("swaps the form for the accepted panel with a sign-in link", () => {
    renderCard({ state: "accepted", acceptedRole: "member" });

    expect(screen.getByRole("status")).toHaveTextContent(DEFAULT_ACCEPT_INVITE_COPY.accepted);
    expect(screen.getByText("member")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
  });

  it("says invalid links may have been revoked", () => {
    renderCard({ state: "invalid" });

    expect(screen.getByRole("status")).toHaveTextContent(DEFAULT_ACCEPT_INVITE_COPY.invalid);
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
  });

  it("tells an expired link to ask for a new one", () => {
    renderCard({ state: "expired" });

    expect(screen.getByRole("status")).toHaveTextContent(DEFAULT_ACCEPT_INVITE_COPY.expired);
    expect(screen.queryByRole("button", { name: "Accept invitation" })).not.toBeInTheDocument();
  });

  it("lets a caller override any sentence without touching the rest", () => {
    renderCard({ copy: { title: "Du bist eingeladen" } });

    expect(
      screen.getByRole("heading", { name: "Du bist eingeladen", level: 1 }),
    ).toBeInTheDocument();
    // The untouched keys keep their defaults — a partial catalog cannot blank the card.
    expect(screen.getByRole("button", { name: "Accept invitation" })).toBeInTheDocument();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <>
        {STATES.map((state) => (
          <AcceptInviteCard
            key={state}
            state={state}
            pending={false}
            acceptedRole="member"
            passwordError={state === "form" ? "A password is required" : undefined}
            onAccept={() => undefined}
          />
        ))}
      </>,
    );
    await expectNoAxeViolations(container);
    restore();
  });
});
