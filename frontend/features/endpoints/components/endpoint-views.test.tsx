import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { Endpoint, EventSendOutcome } from "@/lib/domain/types";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { EndpointForm } from "./endpoint-form";
import { EndpointList } from "./endpoint-list";
import { SendTestEventPanel } from "./send-test-event-panel";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

function endpoint(overrides: Partial<Endpoint> = {}): Endpoint {
  return {
    id: "6f1c9a2e-5b47-4d0e-9c31-2a8f7b6d41c5",
    url: "https://api.acme.example/hooks/orders",
    eventTypes: ["order.created"],
    isActive: true,
    failureCount: 0,
    createdAt: new Date("2026-05-02T11:20:04.000Z"),
    ...overrides,
  };
}

describe("EndpointList", () => {
  it("shows an endpoint's URL, subscriptions and state", () => {
    render(<EndpointList endpoints={[endpoint()]} />);

    expect(screen.getByText("https://api.acme.example/hooks/orders")).toBeInTheDocument();
    expect(screen.getByText("order.created")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
  });

  it("renames the pill rather than reusing the delivery vocabulary", () => {
    render(<EndpointList endpoints={[endpoint({ isActive: false })]} />);

    expect(screen.getByText("Disabled")).toBeInTheDocument();
    // "Success" is not a thing an endpoint is; the colour is shared, the word is not.
    expect(screen.queryByText("Success")).not.toBeInTheDocument();
  });

  it("summarises a long subscription list rather than making one row tall", () => {
    render(
      <EndpointList endpoints={[endpoint({ eventTypes: ["a.b", "c.d", "e.f", "g.h", "i.j"] })]} />,
    );

    expect(screen.getByText("+2")).toBeInTheDocument();
    // Nothing is unreachable — the full list is on the cell's title.
    expect(screen.getByTitle("a.b, c.d, e.f, g.h, i.j")).toBeInTheDocument();
  });

  /**
   * The failure counter is a warning before it is a number, and the warning must
   * not be carried by colour alone — a red-green-blind reader sees a digit.
   */
  it("spells out what a rising failure count means", () => {
    render(<EndpointList endpoints={[endpoint({ failureCount: 4 })]} />);

    expect(screen.getByText(/1 more and this endpoint is disabled/)).toBeInTheDocument();
  });

  it("says nothing extra about a healthy endpoint", () => {
    render(<EndpointList endpoints={[endpoint({ failureCount: 0 })]} />);

    expect(screen.queryByText(/is disabled/)).not.toBeInTheDocument();
  });

  it("offers a way forward when there is nothing to list", () => {
    render(<EndpointList endpoints={[]} />);

    expect(screen.getByText("No endpoints yet")).toBeInTheDocument();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <EndpointList
        endpoints={[endpoint(), endpoint({ id: "b", isActive: false, failureCount: 5 })]}
        actions={() => <button type="button">Delete</button>}
      />,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});

describe("EndpointForm", () => {
  it("offers a secret field when creating and none when editing", () => {
    const { rerender } = render(<EndpointForm mode="create" onSubmit={vi.fn()} />);
    expect(screen.getByLabelText(/Signing secret/)).toBeInTheDocument();

    // There is no rotation endpoint in the contract, so an edit form with a
    // secret field would be offering something the API cannot do.
    rerender(<EndpointForm mode="edit" onSubmit={vi.fn()} />);
    expect(screen.queryByLabelText(/Signing secret/)).not.toBeInTheDocument();
  });

  it("shows the SSRF guidance without checking the URL itself", () => {
    render(<EndpointForm mode="create" onSubmit={vi.fn()} />);

    expect(screen.getByText(/link-local and cloud metadata/)).toBeInTheDocument();
  });

  it("blocks a submit its own rules refuse, and says which field", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<EndpointForm mode="create" onSubmit={onSubmit} />);

    await user.click(screen.getByRole("button", { name: "Create endpoint" }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(/Enter the URL/)).toBeInTheDocument();
    expect(screen.getByText(/at least one event type/)).toBeInTheDocument();
  });

  it("submits the trimmed values once they are valid", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<EndpointForm mode="create" onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText(/Endpoint URL/), "  https://api.example.com/hooks  ");
    await user.type(screen.getByLabelText(/Event types/), "order.created{Enter}");
    await user.click(screen.getByRole("button", { name: "Create endpoint" }));

    expect(onSubmit).toHaveBeenCalledWith({
      url: "https://api.example.com/hooks",
      eventTypes: ["order.created"],
      secret: "",
    });
  });

  /**
   * A server message describes what was *submitted*; a local one describes what
   * is in the field now. The fresher of the two wins, and the stale one is
   * cleared the moment the user acts on it.
   */
  it("renders a server field error and drops it once the field is edited", async () => {
    const user = userEvent.setup();
    const onDirty = vi.fn();

    render(
      <EndpointForm
        mode="create"
        onSubmit={vi.fn()}
        errors={{ url: "URL resolves to a private address" }}
        onDirty={onDirty}
      />,
    );

    expect(screen.getByText("URL resolves to a private address")).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Endpoint URL/), "h");
    expect(onDirty).toHaveBeenCalled();
  });

  it("seeds the edit form from the endpoint it is editing", () => {
    render(
      <EndpointForm
        mode="edit"
        initial={{ url: "https://a.example/h", eventTypes: ["order.created"] }}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByLabelText(/Endpoint URL/)).toHaveValue("https://a.example/h");
    expect(screen.getByRole("listitem")).toHaveTextContent("order.created");
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <EndpointForm mode="create" onSubmit={vi.fn()} errors={{ url: "Nope" }} />,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});

describe("SendTestEventPanel", () => {
  const outcome = (overrides: Partial<EventSendOutcome> = {}): EventSendOutcome => ({
    messageId: "4d9b1e35-8c72-4a06-91fe-3b5c7d0a2e84",
    deliveryIds: ["2c7e4a91-6d35-4f82-b0c9-8e1a5d47f206"],
    duplicate: false,
    accepted: true,
    ...overrides,
  });

  it("blocks a submit on invalid JSON and names the problem", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<SendTestEventPanel onSend={onSend} result={null} />);

    await user.type(screen.getByLabelText(/Event type/), "order.created");
    await user.clear(screen.getByLabelText(/Payload/));
    await user.type(screen.getByLabelText(/Payload/), "{{not json");
    await user.click(screen.getByRole("button", { name: "Send event" }));

    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByText(/not valid JSON/)).toBeInTheDocument();
  });

  it("hands the parsed payload upward rather than the text", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<SendTestEventPanel onSend={onSend} result={null} />);

    await user.type(screen.getByLabelText(/Event type/), "order.created");
    await user.click(screen.getByRole("button", { name: "Send event" }));

    expect(onSend).toHaveBeenCalledWith({
      eventType: "order.created",
      payload: { id: "test-1", amount: 4200 },
      idempotencyKey: "",
    });
  });

  it("generates an idempotency key from the platform", async () => {
    const user = userEvent.setup();
    render(<SendTestEventPanel onSend={vi.fn()} result={null} />);

    await user.click(screen.getByRole("button", { name: "Generate" }));

    // `crypto.randomUUID` from the platform — a uuid package would be a
    // dependency for one line of a test panel.
    const field = screen.getByLabelText(/Idempotency key/) as HTMLInputElement;
    expect(field.value).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it("names the status in the banner, not only the outcome", () => {
    const { rerender } = render(<SendTestEventPanel onSend={vi.fn()} result={outcome()} />);
    expect(screen.getByRole("status")).toHaveTextContent("202 Accepted");
    expect(screen.getByRole("status")).toHaveTextContent("1 delivery queued");

    rerender(
      <SendTestEventPanel
        onSend={vi.fn()}
        result={outcome({ accepted: false, duplicate: true })}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("200 OK — duplicate");
  });

  it("says an accepted event fanned out to nobody rather than showing a zero", () => {
    render(<SendTestEventPanel onSend={vi.fn()} result={outcome({ deliveryIds: [] })} />);

    expect(screen.getByRole("status")).toHaveTextContent("no subscribers");
    expect(screen.getByRole("status")).toHaveTextContent("202 Accepted");
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <SendTestEventPanel onSend={vi.fn()} result={outcome({ accepted: false })} />,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
