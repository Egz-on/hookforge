import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";

import { QueryProvider } from "@/features/query/providers/query-provider";
import { ThemeProvider } from "@/features/theme/hooks/use-theme";
import { THEME_STORAGE_KEY } from "@/features/theme/theme-script";
import { ToastProvider } from "@/features/toast/providers/toast-provider";
import { expectNoAxeViolations } from "@/tests/a11y";

import LabPage from "./page.lab";

/**
 * The same stack, in the same order, as `app/layout.tsx`. The lab is the one
 * page that touches all three providers, so mounting it here is what proves the
 * root layout composes — a missing provider throws from `useTheme`/`useToast`
 * rather than failing subtly at runtime.
 */
function Shell({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <QueryProvider>
        <ToastProvider>{children}</ToastProvider>
      </QueryProvider>
    </ThemeProvider>
  );
}

function renderLab() {
  return render(<LabPage />, { wrapper: Shell });
}

describe("app/lab", () => {
  it("has one h1 and a section heading for each primitive group", () => {
    renderLab();

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getAllByRole("heading", { level: 2 }).length).toBeGreaterThan(5);
  });

  it("renders fixture rows through the mock pipeline", async () => {
    renderLab();

    const panel = screen.getByRole("region", { name: "Mock deliveries" });
    // Every state the fixtures can reach appears, which is the mapper's branch
    // — not something the hand-written demo table above it could prove. There is
    // no `Failed` row, and there cannot be: the contract never persists that
    // status, so no honest fixture carries it.
    for (const state of ["Success", "Pending", "Retrying", "Dead-letter"]) {
      await waitFor(() => expect(within(panel).getByText(state)).toBeInTheDocument());
    }
  });

  it("raises a toast through the provider mounted in the layout", async () => {
    const user = userEvent.setup();
    renderLab();

    await user.click(screen.getByRole("button", { name: "Success toast" }));
    expect(await screen.findByText("Delivery succeeded")).toBeInTheDocument();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    // Stored, not stamped: this tree mounts ThemeProvider, which (correctly)
    // owns <html> and would overwrite a raw `withTheme` attribute with whatever
    // the stores resolve. Driving the store is the only honest way in.
    localStorage.setItem(THEME_STORAGE_KEY, theme);
    const { container } = renderLab();

    // Swept once the deliveries panel has settled, so the skeletons *and* the
    // rows that replace them are both covered across the two runs.
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Mock deliveries" })).not.toHaveAttribute(
        "aria-busy",
      ),
    );
    await expectNoAxeViolations(container);
  });
});
