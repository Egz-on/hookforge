import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { Field } from "./field";
import { Input } from "./input";

function describedByIds(element: HTMLElement): string[] {
  return (element.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean);
}

describe("Field", () => {
  it("associates the label with the control, so clicking the label focuses it", async () => {
    render(<Field label="Endpoint URL">{(control) => <Input {...control} />}</Field>);

    const input = screen.getByLabelText("Endpoint URL");
    await userEvent.click(screen.getByText("Endpoint URL"));
    expect(input).toHaveFocus();
  });

  it("generates a unique id per instance", () => {
    render(
      <>
        <Field label="First">{(control) => <Input {...control} />}</Field>
        <Field label="Second">{(control) => <Input {...control} />}</Field>
      </>,
    );

    expect(screen.getByLabelText("First").id).not.toBe(screen.getByLabelText("Second").id);
  });

  it("describes the control with its help text", () => {
    render(
      <Field label="Endpoint URL" help="We POST every event here.">
        {(control) => <Input {...control} />}
      </Field>,
    );

    const input = screen.getByLabelText("Endpoint URL");
    const helpId = describedByIds(input)[0] ?? "";
    expect(document.getElementById(helpId)).toHaveTextContent("We POST every event here.");
  });

  it("marks the control invalid and links the error message", () => {
    render(
      <Field label="Endpoint URL" error="Enter an absolute https:// URL.">
        {(control) => <Input {...control} />}
      </Field>,
    );

    const input = screen.getByLabelText("Endpoint URL");
    expect(input).toHaveAttribute("aria-invalid", "true");

    const errorId = describedByIds(input)[0] ?? "";
    expect(document.getElementById(errorId)).toHaveTextContent("Enter an absolute https:// URL.");
  });

  it("describes the control with help AND error when both are present", () => {
    render(
      <Field label="Endpoint URL" help="We POST every event here." error="Not a URL.">
        {(control) => <Input {...control} />}
      </Field>,
    );

    const ids = describedByIds(screen.getByLabelText("Endpoint URL"));
    expect(ids).toHaveLength(2);
    const text = ids.map((id) => document.getElementById(id)?.textContent).join(" ");
    expect(text).toContain("We POST every event here.");
    expect(text).toContain("Not a URL.");
  });

  it("describes a warning without marking the control invalid", () => {
    render(
      <Field label="Endpoint URL" warning="This host resolves to a private range.">
        {(control) => <Input {...control} />}
      </Field>,
    );

    const input = screen.getByLabelText("Endpoint URL");
    expect(input).not.toHaveAttribute("aria-invalid");

    const warningId = describedByIds(input)[0] ?? "";
    expect(document.getElementById(warningId)).toHaveTextContent(
      "This host resolves to a private range.",
    );
  });

  it("keeps the message region live and mounted before there is a message", () => {
    const { container, rerender } = render(
      <Field label="Endpoint URL">{(control) => <Input {...control} />}</Field>,
    );

    const region = container.querySelector("[aria-live='polite']");
    expect(region).not.toBeNull();
    expect(region).toBeEmptyDOMElement();

    rerender(
      <Field label="Endpoint URL" error="Enter an absolute https:// URL.">
        {(control) => <Input {...control} />}
      </Field>,
    );

    // Same node, new content — an assistive tech watching it announces the change.
    expect(container.querySelector("[aria-live='polite']")).toBe(region);
    expect(region).toHaveTextContent("Enter an absolute https:// URL.");
  });

  it("marks a required field for sighted and non-sighted readers alike", () => {
    render(
      <Field label="Endpoint URL" required>
        {(control) => <Input {...control} required />}
      </Field>,
    );

    expect(screen.getByLabelText(/Endpoint URL/)).toBeRequired();
    expect(screen.getByText("(required)")).toBeInTheDocument();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <>
        <Field label="Plain">{(control) => <Input {...control} />}</Field>
        <Field label="Helped" help="Guidance." required>
          {(control) => <Input {...control} required />}
        </Field>
        <Field label="Broken" help="Guidance." warning="Private range." error="Not a URL.">
          {(control) => <Input {...control} />}
        </Field>
      </>,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
