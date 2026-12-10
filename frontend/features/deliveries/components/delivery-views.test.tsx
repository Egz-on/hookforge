import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { STATE_LABEL } from "@/components/ui/status-pill";
import { NO_DELIVERY_FILTERS } from "@/lib/domain/delivery-filters";
import type { Delivery, DeliveryState, Endpoint } from "@/lib/domain/types";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { DeliveryDetail } from "./delivery-detail";
import { DeliveryFiltersBar } from "./delivery-filters-bar";
import { DeliveryList } from "./delivery-list";
import { DeliveryStateDiagram } from "./delivery-state-diagram";
import { LoadMore } from "./load-more";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const ENDPOINT: Endpoint = {
  id: "6f1c9a2e-5b47-4d0e-9c31-2a8f7b6d41c5",
  url: "https://api.acme.example/hooks/orders",
  eventTypes: ["order.created"],
  isActive: true,
  failureCount: 0,
  createdAt: new Date("2026-05-02T11:20:04.000Z"),
};

function delivery(overrides: Partial<Delivery> = {}): Delivery {
  return {
    id: "2c7e4a91-6d35-4f82-b0c9-8e1a5d47f206",
    endpointId: ENDPOINT.id,
    messageId: "4d9b1e35-8c72-4a06-91fe-3b5c7d0a2e84",
    state: "success",
    attemptCount: 1,
    lastHttpStatus: 200,
    lastLatencyMs: 143,
    nextRetryAt: null,
    completedAt: new Date("2026-07-21T09:14:22.418Z"),
    ...overrides,
  };
}

const ENDPOINTS = new Map([[ENDPOINT.id, ENDPOINT]]);

describe("DeliveryList", () => {
  it("labels a row with the endpoint, host first, resolved from the cache", () => {
    render(<DeliveryList deliveries={[delivery()]} endpoints={ENDPOINTS} />);

    // Host and path are styled apart; the full URL rides on the title.
    const label = screen.getByTitle(ENDPOINT.url);
    expect(label).toHaveTextContent("api.acme.example/hooks/orders");
    expect(within(label).getByText("api.acme.example")).toHaveClass("font-medium");
  });

  it("tags each row with its id and state for the arrival and state-change motion", () => {
    render(
      <DeliveryList
        deliveries={[delivery({ id: "7e3b9c10-0000-4000-8000-000000000001", state: "retrying" })]}
        endpoints={ENDPOINTS}
      />,
    );

    const row = screen.getByRole("link", { name: "7e3b9c10" }).closest("tr");
    expect(row).toHaveAttribute("data-flip-id", "7e3b9c10-0000-4000-8000-000000000001");
    expect(row).toHaveAttribute("data-flip-state", "retrying");
  });

  /** A delivery outlives the endpoint it was made to — a missing label is a state, not a failure. */
  it("falls back to a short id when the endpoint has since been deleted", () => {
    render(<DeliveryList deliveries={[delivery()]} endpoints={new Map()} />);

    expect(screen.getByText("6f1c9a2e")).toBeInTheDocument();
  });

  it("renders each derived state with its own label", () => {
    const states: DeliveryState[] = ["pending", "retrying", "success", "failed", "dead_letter"];

    render(
      <DeliveryList
        deliveries={states.map((state, index) => delivery({ id: `id-${index}`, state }))}
        endpoints={ENDPOINTS}
      />,
    );

    // `failed` and `dead_letter` are the same red, so the two words are the only
    // thing between them — this is the guard on that.
    for (const state of states) {
      expect(screen.getByText(STATE_LABEL[state])).toBeInTheDocument();
    }
  });

  it("shows a retry time for a waiting delivery and a completion for a finished one", () => {
    render(
      <DeliveryList
        deliveries={[
          delivery({ id: "a", state: "retrying", completedAt: null, nextRetryAt: new Date() }),
          delivery({ id: "b" }),
        ]}
        endpoints={ENDPOINTS}
      />,
    );

    expect(screen.getByText("retry")).toBeInTheDocument();
    expect(screen.getByText("done")).toBeInTheDocument();
  });

  it("says the board is empty rather than rendering a bare table", () => {
    render(<DeliveryList deliveries={[]} endpoints={ENDPOINTS} />);

    expect(screen.getByText("No deliveries here")).toBeInTheDocument();
  });

  /**
   * The replay affordances are opt-in, and the checkbox appears only where the
   * contract can honour it: `dead_letter` is the sole durable state
   * `POST /deliveries/{id}/replay` accepts, so a checkbox on any other row
   * would be a selection that can never be acted on.
   */
  describe("selection and row actions", () => {
    const MIXED: Delivery[] = [
      delivery({ id: "11111111-0000-4000-8000-000000000001", state: "success" }),
      delivery({
        id: "22222222-0000-4000-8000-000000000002",
        state: "dead_letter",
        completedAt: new Date("2026-07-21T08:52:11.007Z"),
      }),
      delivery({ id: "33333333-0000-4000-8000-000000000003", state: "pending" }),
    ];

    it("offers a checkbox only on dead-letter rows, named per delivery", () => {
      render(
        <DeliveryList
          deliveries={MIXED}
          endpoints={ENDPOINTS}
          selectable
          selectedIds={new Set()}
          onToggleSelect={vi.fn()}
        />,
      );

      const checkboxes = screen.getAllByRole("checkbox");
      expect(checkboxes).toHaveLength(1);
      expect(checkboxes[0]).toHaveAccessibleName("Select delivery 22222222");
    });

    it("reports a toggle upward rather than holding selection state", async () => {
      const user = userEvent.setup();
      const onToggleSelect = vi.fn();

      render(
        <DeliveryList
          deliveries={MIXED}
          endpoints={ENDPOINTS}
          selectable
          selectedIds={new Set()}
          onToggleSelect={onToggleSelect}
        />,
      );

      await user.click(screen.getByRole("checkbox"));

      expect(onToggleSelect).toHaveBeenCalledWith("22222222-0000-4000-8000-000000000002");
    });

    it("reflects the selection it is handed", () => {
      render(
        <DeliveryList
          deliveries={MIXED}
          endpoints={ENDPOINTS}
          selectable
          selectedIds={new Set(["22222222-0000-4000-8000-000000000002"])}
          onToggleSelect={vi.fn()}
        />,
      );

      expect(screen.getByRole("checkbox")).toBeChecked();
    });

    it("renders the row action in a trailing cell for the rows the caller picks", () => {
      render(
        <DeliveryList
          deliveries={MIXED}
          endpoints={ENDPOINTS}
          rowAction={(row) =>
            row.state === "dead_letter" ? <button type="button">Replay</button> : null
          }
        />,
      );

      expect(screen.getAllByRole("button", { name: "Replay" })).toHaveLength(1);
    });

    /** The Phase 3 shape must survive: no props, no new columns. */
    it("renders no checkboxes or action column when the props are absent", () => {
      render(<DeliveryList deliveries={MIXED} endpoints={ENDPOINTS} />);

      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
      expect(screen.getAllByRole("columnheader")).toHaveLength(7);
    });

    it.each(["dark", "light"] as const)(
      "has no axe violations with selection on in the %s theme",
      async (theme) => {
        const restore = withTheme(theme);
        const { container } = render(
          <DeliveryList
            deliveries={MIXED}
            endpoints={ENDPOINTS}
            selectable
            selectedIds={new Set(["22222222-0000-4000-8000-000000000002"])}
            onToggleSelect={vi.fn()}
            rowAction={() => <button type="button">Replay</button>}
          />,
        );

        await expectNoAxeViolations(container);
        restore();
      },
    );
  });
});

describe("DeliveryFiltersBar", () => {
  function renderBar(onChange = vi.fn()) {
    const view = render(
      <DeliveryFiltersBar
        value={NO_DELIVERY_FILTERS}
        onChange={onChange}
        onClear={vi.fn()}
        endpoints={[ENDPOINT]}
      />,
    );
    return { ...view, onChange };
  }

  /**
   * The filter/display asymmetry, asserted. `?status=retrying` is a 422 at
   * FastAPI's edge, so offering it would produce an empty list that hides
   * exactly the failures somebody came looking for.
   */
  it("offers only the three statuses the API can query", () => {
    renderBar();

    const select = screen.getByLabelText(/Status/);
    const options = within(select)
      .getAllByRole("option")
      .map((option) => option.textContent);

    expect(options).toEqual(["Any status", "Pending", "Success", "Dead-letter"]);
    expect(options).not.toContain("Retrying");
    expect(options).not.toContain("Failed");
  });

  it("says why the two derived states are missing", () => {
    renderBar();

    expect(screen.getByText(/cannot query them/)).toBeInTheDocument();
  });

  it("reports a status change upward rather than holding it", async () => {
    const user = userEvent.setup();
    const { onChange } = renderBar();

    await user.selectOptions(screen.getByLabelText(/Status/), "dead_letter");

    expect(onChange).toHaveBeenCalledWith({ ...NO_DELIVERY_FILTERS, status: "dead_letter" });
  });

  it("hides the clear control when there is nothing to clear", () => {
    renderBar();
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  });

  it("offers to clear once a filter is set", () => {
    render(
      <DeliveryFiltersBar
        value={{ ...NO_DELIVERY_FILTERS, status: "success" }}
        onChange={vi.fn()}
        onClear={vi.fn()}
        endpoints={[ENDPOINT]}
      />,
    );

    expect(screen.getByRole("button", { name: "Clear filters" })).toBeInTheDocument();
  });
});

describe("DeliveryStateDiagram", () => {
  it("marks the current node as the current step, not only as a colour", () => {
    render(<DeliveryStateDiagram state="retrying" />);

    const current = screen.getByText("Retrying", { selector: "[aria-current='step']" });
    expect(current).toBeInTheDocument();
  });

  it("names the current state in prose as well", () => {
    render(<DeliveryStateDiagram state="dead_letter" />);

    expect(screen.getByRole("figure")).toHaveTextContent("This delivery is Dead-letter");
  });

  it("renders the whole machine, not only the states reached so far", () => {
    render(<DeliveryStateDiagram state="pending" />);

    expect(screen.getAllByRole("listitem")).toHaveLength(5);
  });
});

describe("DeliveryDetail", () => {
  it("shows the counters the engine owns", () => {
    render(<DeliveryDetail delivery={delivery({ attemptCount: 3 })} endpoint={ENDPOINT} />);

    expect(screen.getByText("Attempts")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("143ms")).toBeInTheDocument();
  });

  it("shows a next retry instead of a completion while one is scheduled", () => {
    render(
      <DeliveryDetail
        delivery={delivery({ state: "retrying", completedAt: null, nextRetryAt: new Date() })}
        endpoint={ENDPOINT}
      />,
    );

    expect(screen.getByText("Next retry")).toBeInTheDocument();
    expect(screen.queryByText("Completed")).not.toBeInTheDocument();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <DeliveryDetail delivery={delivery({ state: "dead_letter" })} endpoint={ENDPOINT} />,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});

describe("LoadMore", () => {
  it("is a real button, so the next page is reachable without scrolling", async () => {
    const user = userEvent.setup();
    const onLoadMore = vi.fn();

    render(<LoadMore hasNextPage isFetching={false} onLoadMore={onLoadMore} />);
    await user.click(screen.getByRole("button", { name: "Load more" }));

    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  /**
   * `GET /deliveries` returns no total, so "that is all of them" is otherwise
   * indistinguishable from a page that failed to load.
   */
  it("says the list is complete rather than rendering nothing", () => {
    render(<LoadMore hasNextPage={false} isFetching={false} onLoadMore={vi.fn()} />);

    expect(screen.getByText(/every delivery in this view/)).toBeInTheDocument();
  });

  it("says nothing when the list is empty for another reason", () => {
    const { container } = render(
      <LoadMore hasNextPage={false} isFetching={false} onLoadMore={vi.fn()} hasRows={false} />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("blocks a second press while a page is in flight", () => {
    render(<LoadMore hasNextPage isFetching onLoadMore={vi.fn()} />);

    expect(screen.getByRole("button")).toBeDisabled();
  });
});
