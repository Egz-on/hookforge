import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { Callout, type CalloutKind } from "./callout";

const KINDS: CalloutKind[] = ["note", "info", "warning", "danger"];

const KIND_LABEL: Record<CalloutKind, string> = {
  note: "Note",
  info: "Info",
  warning: "Warning",
  danger: "Danger",
};

describe("Callout", () => {
  it.each(KINDS)("renders the %s kind with its label uppercased", (kind) => {
    render(<Callout kind={kind}>Body copy.</Callout>);

    expect(screen.getByText(KIND_LABEL[kind].toUpperCase())).toBeInTheDocument();
  });

  it("defaults to the note kind", () => {
    render(<Callout>Body copy.</Callout>);

    expect(screen.getByRole("complementary", { name: "Note" })).toBeInTheDocument();
    expect(screen.getByText("NOTE")).toBeInTheDocument();
  });

  it("renders its children", () => {
    render(
      <Callout>
        <p>Deliveries retry with exponential backoff.</p>
      </Callout>,
    );

    expect(screen.getByText("Deliveries retry with exponential backoff.")).toBeInTheDocument();
  });

  it("shows the title next to the kind label when one is given", () => {
    render(
      <Callout kind="warning" title="Retries exhausted">
        Body copy.
      </Callout>,
    );

    expect(screen.getByText("WARNING")).toBeInTheDocument();
    expect(screen.getByText("Retries exhausted")).toBeInTheDocument();
  });

  it.each(KINDS)("labels the %s aside with the kind when there is no title", (kind) => {
    render(<Callout kind={kind}>Body copy.</Callout>);

    expect(screen.getByRole("complementary", { name: KIND_LABEL[kind] })).toBeInTheDocument();
  });

  it("prefers the title as the accessible name", () => {
    render(
      <Callout kind="danger" title="Signing secret leaked">
        Body copy.
      </Callout>,
    );

    expect(
      screen.getByRole("complementary", { name: "Signing secret leaked" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "Danger" })).not.toBeInTheDocument();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <>
        {KINDS.map((kind) => (
          <Callout key={kind} kind={kind}>
            Body copy.
          </Callout>
        ))}
        <Callout kind="warning" title="Retries exhausted">
          Body copy.
        </Callout>
      </>,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
