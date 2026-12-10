import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { MAX_EVENT_TYPES } from "../schemas";

import { EventTypeSubscriptionEditor } from "./event-type-subscription-editor";

/**
 * The token field, and the client-side mirror of the backend's `EventType` value
 * object.
 *
 * The validation here is a *latency* optimisation and never the authority — the
 * server re-checks — so what these assert is that a typo gets an instant answer,
 * not that the rule is enforced.
 */

/** A controlled host, because the editor reports upward and holds no list itself. */
function Fixture({ initial = [] as string[], onChange = vi.fn() }) {
  const [value, setValue] = useState(initial);

  return (
    <EventTypeSubscriptionEditor
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

function field() {
  return screen.getByRole("textbox");
}

describe("EventTypeSubscriptionEditor", () => {
  it("accepts a resource.action name on Enter", async () => {
    const user = userEvent.setup();
    render(<Fixture />);

    await user.type(field(), "order.created{Enter}");

    expect(screen.getByRole("listitem")).toHaveTextContent("order.created");
    // The field is cleared, so the next name can be typed straight away.
    expect(field()).toHaveValue("");
  });

  /**
   * Three segments is what `EventType.__post_init__` rejects — `len(split(".")) != 2`
   * — so accepting it here would be a client that is looser than the server, and
   * the user would find out on a 422 instead of on the keystroke.
   */
  it("refuses a name with more than two segments, as the value object does", async () => {
    const user = userEvent.setup();
    render(<Fixture />);

    await user.type(field(), "invoice.payment.failed{Enter}");

    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("refuses a name with no dot, and says what it wants instead", async () => {
    const user = userEvent.setup();
    render(<Fixture />);

    await user.type(field(), "foo{Enter}");

    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
    expect(screen.getByText(/resource\.action/)).toBeInTheDocument();
    // The rejected text stays in the field so it can be corrected rather than
    // retyped.
    expect(field()).toHaveValue("foo");
  });

  /**
   * Uppercase is a *convention* the backend does not enforce, so refusing it
   * would be this app inventing a rule — and matching is an exact string
   * comparison, so a user whose system emits `Order.Created` needs to be able to
   * subscribe to exactly that.
   */
  it("keeps a name verbatim rather than lower-casing it", async () => {
    const user = userEvent.setup();
    render(<Fixture />);

    await user.type(field(), "Order.Created{Enter}");

    expect(screen.getByRole("listitem")).toHaveTextContent("Order.Created");
  });

  it("commits on a comma and on a space, for a pasted list", async () => {
    const user = userEvent.setup();
    render(<Fixture />);

    await user.type(field(), "order.created,");
    await user.type(field(), "invoice.paid ");

    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("dedupes rather than adding the same subscription twice", async () => {
    const user = userEvent.setup();
    render(<Fixture initial={["order.created"]} />);

    await user.type(field(), "order.created{Enter}");

    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    // Not framed as a rejection: the user asked for something already true.
    expect(screen.getByText(/Already subscribed/)).toBeInTheDocument();
  });

  it("trims the surrounding whitespace a paste brings with it", async () => {
    const user = userEvent.setup();
    render(<Fixture />);

    await user.type(field(), "  order.created  {Enter}");

    expect(screen.getByRole("listitem")).toHaveTextContent("order.created");
  });

  /**
   * Internal whitespace is unreachable by typing — space is one of the commit
   * keys, so `order .created` commits `order` (refused, and left in the field)
   * and the rest is appended to it. The rule itself is asserted against
   * `isEventType` in `schemas.test.ts`; what belongs here is that pasting one
   * does not slip past.
   */
  it("refuses a pasted name with whitespace inside it", async () => {
    const user = userEvent.setup();
    render(<Fixture />);

    await user.click(field());
    await user.paste("order .created");
    await user.keyboard("{Enter}");

    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("commits what is still in the field when focus leaves", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Fixture />
        <button type="button">elsewhere</button>
      </>,
    );

    await user.type(field(), "order.created");
    await user.click(screen.getByRole("button", { name: "elsewhere" }));

    // A user who types a name and presses submit never pressed Enter; losing the
    // token they can still see in the box is the most confusing outcome available.
    expect(screen.getByRole("listitem")).toHaveTextContent("order.created");
  });

  it("removes the last token on Backspace in an empty field", async () => {
    const user = userEvent.setup();
    render(<Fixture initial={["order.created", "invoice.paid"]} />);

    await user.click(field());
    await user.keyboard("{Backspace}");

    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("listitem")).toHaveTextContent("order.created");
  });

  it("names each remove control after the token it removes", async () => {
    const user = userEvent.setup();
    render(<Fixture initial={["order.created", "invoice.paid"]} />);

    await user.click(screen.getByRole("button", { name: "Remove order.created" }));

    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("listitem")).toHaveTextContent("invoice.paid");
  });

  it("blocks the token past the contract's limit", async () => {
    const user = userEvent.setup();
    const full = Array.from({ length: MAX_EVENT_TYPES }, (_, index) => `event.n${index}`);
    render(<Fixture initial={full} />);

    // The field disables itself at the limit rather than accepting a token and
    // rejecting it — a control that cannot do anything should say so.
    expect(field()).toBeDisabled();
    expect(field()).toHaveAttribute("placeholder", expect.stringContaining("maximum"));

    await user.type(field(), "one.more{Enter}");
    expect(screen.getAllByRole("listitem")).toHaveLength(MAX_EVENT_TYPES);
  });
});
