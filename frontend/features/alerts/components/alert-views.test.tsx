import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { AlertNotification, AlertRule, Endpoint } from "@/lib/domain/types";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { AlertRuleForm } from "./alert-rule-form";
import { AlertRuleList } from "./alert-rule-list";
import { NotificationList } from "./notification-list";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const ENDPOINT_ID = "6f1c9a2e-5b47-4d0e-9c31-2a8f7b6d41c5";

function endpoint(overrides: Partial<Endpoint> = {}): Endpoint {
  return {
    id: ENDPOINT_ID,
    url: "https://api.acme.example/hooks/orders",
    eventTypes: ["order.created"],
    isActive: true,
    failureCount: 0,
    createdAt: new Date("2026-05-02T11:20:04.000Z"),
    ...overrides,
  };
}

function rule(overrides: Partial<AlertRule> = {}): AlertRule {
  return {
    id: "d2a91c47-8e63-4b05-9f12-6c3e7a58b104",
    endpointId: ENDPOINT_ID,
    failureThreshold: 5,
    windowMinutes: 10,
    channel: "email",
    destination: "ops@example.com",
    isActive: true,
    createdAt: new Date("2026-07-10T09:00:00.000Z"),
    ...overrides,
  };
}

function notification(overrides: Partial<AlertNotification> = {}): AlertNotification {
  return {
    id: "00000000-aaaa-4000-8000-000000000001",
    ruleId: rule().id,
    deliveryId: null,
    status: "sent",
    sentAt: new Date("2026-07-21T09:00:00.000Z"),
    ...overrides,
  };
}

const LABELS = new Map([[ENDPOINT_ID, "https://api.acme.example/hooks/orders"]]);

function listCallbacks() {
  return { onEdit: vi.fn(), onToggleActive: vi.fn(), onDelete: vi.fn() };
}

describe("AlertRuleForm", () => {
  const endpoints = [endpoint()];

  it("blocks a submit its own rules refuse, and says which field", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<AlertRuleForm mode="create" endpoints={endpoints} onSubmit={onSubmit} />);

    await user.click(screen.getByRole("button", { name: "Create rule" }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText("Enter the email address alerts should go to.")).toBeInTheDocument();
    expect(screen.getByText("Between 1 and 100,000 failures.")).toBeInTheDocument();
    expect(screen.getByText("Between 1 minute and 1 week (10,080).")).toBeInTheDocument();
  });

  it("submits the trimmed draft once it is valid, with strings still strings", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<AlertRuleForm mode="create" endpoints={endpoints} onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText(/Destination/), "  ops@example.com  ");
    await user.type(screen.getByLabelText(/Failure threshold/), "5");
    await user.type(screen.getByLabelText(/Window minutes/), "10");
    await user.click(screen.getByRole("button", { name: "Create rule" }));

    // The values stay text — parsing to numbers happens exactly once, in
    // `toCreateDto`, not in the form.
    expect(onSubmit).toHaveBeenCalledWith({
      channel: "email",
      destination: "ops@example.com",
      endpointId: "",
      failureThreshold: "5",
      windowMinutes: "10",
    });
  });

  it("scopes the rule through the endpoint select", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<AlertRuleForm mode="create" endpoints={endpoints} onSubmit={onSubmit} />);

    await user.selectOptions(screen.getByLabelText(/Endpoint/), ENDPOINT_ID);
    await user.type(screen.getByLabelText(/Destination/), "ops@example.com");
    await user.type(screen.getByLabelText(/Failure threshold/), "5");
    await user.type(screen.getByLabelText(/Window minutes/), "10");
    await user.click(screen.getByRole("button", { name: "Create rule" }));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ endpointId: ENDPOINT_ID }));
  });

  it("renders a server field error and drops it once the field is edited", async () => {
    const user = userEvent.setup();
    const onDirty = vi.fn();

    render(
      <AlertRuleForm
        mode="create"
        endpoints={endpoints}
        onSubmit={vi.fn()}
        errors={{ destination: "Destination must be a valid email address" }}
        onDirty={onDirty}
      />,
    );

    expect(screen.getByText("Destination must be a valid email address")).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Destination/), "o");
    expect(onDirty).toHaveBeenCalled();
  });

  /**
   * The contract makes scope create-only, so the edit form shows it disabled —
   * visible because the operator needs to know what the rule watches, inert
   * because a PATCH carrying `endpoint_id` is a 422.
   */
  it("shows the scope disabled in edit mode, with the reason as help", () => {
    render(
      <AlertRuleForm
        mode="edit"
        endpoints={endpoints}
        initial={{
          channel: "email",
          destination: "ops@example.com",
          endpointId: ENDPOINT_ID,
          failureThreshold: "5",
          windowMinutes: "10",
        }}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByLabelText(/Endpoint/)).toBeDisabled();
    expect(screen.getByText("Scope is set when a rule is created.")).toBeInTheDocument();
    expect(screen.getByLabelText(/Destination/)).toHaveValue("ops@example.com");
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <AlertRuleForm
        mode="create"
        endpoints={endpoints}
        onSubmit={vi.fn()}
        errors={{ destination: "Nope" }}
      />,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});

describe("AlertRuleList", () => {
  const rows = [
    rule(),
    rule({
      id: "1f6b3d82-4a09-4c57-b8e6-05d2c9a1f473",
      endpointId: null,
      failureThreshold: 50,
      windowMinutes: 60,
      destination: "oncall@example.com",
      isActive: false,
    }),
  ];

  it("names the scope, the threshold arithmetic and both activity states", () => {
    render(<AlertRuleList rules={rows} endpointLabels={LABELS} {...listCallbacks()} />);

    expect(screen.getByText("https://api.acme.example/hooks/orders")).toBeInTheDocument();
    expect(screen.getByText("Every endpoint")).toBeInTheDocument();
    expect(screen.getByText("5 fails / 10 min")).toBeInTheDocument();
    expect(screen.getByText("50 fails / 60 min")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("Paused")).toBeInTheDocument();
  });

  it("offers Pause on an active rule and Activate on a paused one", () => {
    const callbacks = listCallbacks();
    render(<AlertRuleList rules={rows} endpointLabels={LABELS} {...callbacks} />);

    expect(screen.getByRole("button", { name: /Pause/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Activate/ })).toBeInTheDocument();
  });

  it("hands the whole rule to each callback", async () => {
    const user = userEvent.setup();
    const callbacks = listCallbacks();
    render(<AlertRuleList rules={[rule()]} endpointLabels={LABELS} {...callbacks} />);

    await user.click(screen.getByRole("button", { name: /Edit/ }));
    expect(callbacks.onEdit).toHaveBeenCalledWith(rows[0]);

    await user.click(screen.getByRole("button", { name: /Pause/ }));
    expect(callbacks.onToggleActive).toHaveBeenCalledWith(rows[0]);

    await user.click(screen.getByRole("button", { name: /Delete/ }));
    expect(callbacks.onDelete).toHaveBeenCalledWith(rows[0]);
  });

  it("offers a way forward when there is nothing to list", () => {
    render(<AlertRuleList rules={[]} endpointLabels={LABELS} {...listCallbacks()} />);

    expect(screen.getByText("No alert rules yet")).toBeInTheDocument();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <AlertRuleList
        rules={rows}
        endpointLabels={LABELS}
        {...listCallbacks()}
        togglePendingId={rows[0]!.id}
      />,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});

describe("NotificationList", () => {
  const ruleLabels = new Map([[rule().id, "ops@example.com"]]);

  it("labels the rule, wears the ledger's own words and dashes a missing delivery", () => {
    render(
      <NotificationList
        notifications={[
          notification(),
          notification({ id: "00000000-aaaa-4000-8000-000000000002", status: "failed" }),
        ]}
        ruleLabels={ruleLabels}
        hasNextPage={false}
        isFetching={false}
        onLoadMore={vi.fn()}
      />,
    );

    expect(screen.getAllByText("ops@example.com")).toHaveLength(2);
    expect(screen.getByText("Sent")).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getAllByText("—")).toHaveLength(2);
  });

  it("links a delivery-backed row and falls back to a short id for a deleted rule", () => {
    render(
      <NotificationList
        notifications={[
          notification({
            ruleId: "99999999-aaaa-4000-8000-000000000000",
            deliveryId: "2c7e4a91-6d35-4f82-b0c9-8e1a5d47f206",
          }),
        ]}
        ruleLabels={ruleLabels}
        hasNextPage={false}
        isFetching={false}
        onLoadMore={vi.fn()}
      />,
    );

    // The rule is gone from the labels map — the ledger row outlives it.
    expect(screen.getByText("99999999")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "2c7e4a91" })).toHaveAttribute(
      "href",
      "/deliveries/2c7e4a91-6d35-4f82-b0c9-8e1a5d47f206",
    );
  });

  it("offers the next page as a button and presses the callback", async () => {
    const user = userEvent.setup();
    const onLoadMore = vi.fn();
    render(
      <NotificationList
        notifications={[notification()]}
        ruleLabels={ruleLabels}
        hasNextPage
        isFetching={false}
        onLoadMore={onLoadMore}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Load more" }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it("says the ledger is finished rather than rendering nothing", () => {
    render(
      <NotificationList
        notifications={[notification()]}
        ruleLabels={ruleLabels}
        hasNextPage={false}
        isFetching={false}
        onLoadMore={vi.fn()}
      />,
    );

    // No total on the wire, so the end has to be said out loud — silence is
    // indistinguishable from a page that failed to load.
    expect(screen.getByText("That is every notification in the ledger.")).toBeInTheDocument();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <NotificationList
        notifications={[
          notification(),
          notification({ id: "00000000-aaaa-4000-8000-000000000002", status: "failed" }),
        ]}
        ruleLabels={ruleLabels}
        hasNextPage
        isFetching={false}
        onLoadMore={vi.fn()}
      />,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
