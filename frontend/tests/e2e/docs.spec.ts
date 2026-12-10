import { expect, test } from "@playwright/test";

test("Ubuntu deployment is served and linked in the docs navigation", async ({ page }) => {
  const response = await page.goto("/docs/deployment-ubuntu");
  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { level: 1, name: "Ubuntu Production Deployment" }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "Documentation" })
      .last()
      .getByRole("link", { name: "Ubuntu Production Deployment" }),
  ).toHaveAttribute("aria-current", "page");
});

/**
 * The docs surface: sidebar navigation, the scroll-spy TOC, the pager, and the
 * linked code tabs — all against the statically generated pages.
 */

test("sidebar navigation reaches a doc and marks it current", async ({ page }) => {
  await page.goto("/docs");

  await page
    .getByRole("navigation", { name: "Documentation" })
    .last() // the desktop sidebar; the first is the mobile <details> copy
    .getByRole("link", { name: "Quick Start" })
    .click();

  await expect(page).toHaveURL("/docs/quickstart");
  await expect(page.getByRole("heading", { level: 1, name: "Quick Start" })).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Documentation" }).last().getByRole("link", {
      name: "Quick Start",
    }),
  ).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Quick Start");
});

test("the pager walks the manifest order", async ({ page }) => {
  await page.goto("/docs");

  const next = page.getByRole("navigation", { name: "Docs pages" }).getByRole("link", {
    name: /NEXT/,
  });
  await expect(next).toContainText("Quick Start");
  await next.click();
  await expect(page).toHaveURL("/docs/quickstart");

  // The middle of the order has both directions.
  const prev = page.getByRole("navigation", { name: "Docs pages" }).getByRole("link", {
    name: /PREVIOUS/,
  });
  await expect(prev).toContainText("Home");
});

test("scrolling flips the active TOC entry", async ({ page }) => {
  await page.goto("/docs/quickstart");

  const toc = page.getByRole("navigation", { name: "On this page" });
  const entries = toc.getByRole("link");
  await expect(entries.first()).toBeVisible();

  // Jump to the last section; the reading line crosses its heading.
  const lastEntry = entries.last();
  const targetId = (await lastEntry.getAttribute("href"))!.slice(1);
  await page.evaluate(
    (id) => document.getElementById(id)?.scrollIntoView({ behavior: "instant", block: "start" }),
    targetId,
  );

  await expect(lastEntry).toHaveAttribute("aria-current", "true");
});

test("code tabs are linked across groups and persist the choice", async ({ page }) => {
  await page.goto("/docs");

  const groups = page.getByRole("tablist", { name: "Code language" });
  await expect(groups).toHaveCount(2);

  await groups.first().getByRole("tab", { name: "JavaScript" }).click();

  // The second group followed the first (MkDocs' content.tabs.link semantics).
  await expect(groups.last().getByRole("tab", { name: "JavaScript" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("hf.codetab")))
    .toBe("JavaScript");
});

test("a docs code block copies its raw source", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "clipboard permissions are chromium-only");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await page.goto("/docs");
  // Scoped by the block's own content, not by the button's name: the copy
  // button's accessible name is its label alone since the phase-6 review — a
  // value in an aria-label was a second DOM copy of whatever was being copied,
  // which for the reveal dialogs meant a shown-once secret in an attribute
  // Sentry click-breadcrumbs serialize.
  await page
    .locator("figure", { hasText: "from hookforge import Hookforge" })
    .getByRole("button", { name: "Copy" })
    .click();

  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("hf.events.send");
});
