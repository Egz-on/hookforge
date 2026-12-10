import { describe, expect, it } from "vitest";

import { isReportablyPoor, webVitalBreadcrumb } from "./web-vitals";

describe("webVitalBreadcrumb", () => {
  it("phrases a timing vital in milliseconds", () => {
    const crumb = webVitalBreadcrumb({ id: "v1", name: "LCP", value: 1832.4567, rating: "good" });

    expect(crumb).toEqual({
      category: "web-vital",
      message: "LCP 1832.5ms",
      level: "info",
      data: { id: "v1", value: 1832.4567, rating: "good" },
    });
  });

  it("phrases CLS unitless — it is a score, not a duration", () => {
    expect(webVitalBreadcrumb({ id: "v2", name: "CLS", value: 0.04321 }).message).toBe("CLS 0.043");
  });
});

describe("isReportablyPoor", () => {
  it.each(["LCP", "CLS", "INP", "TTFB"] as const)("promotes a poor %s to an event", (name) => {
    expect(isReportablyPoor({ id: "x", name, value: 1, rating: "poor" })).toBe(true);
  });

  it("keeps a good or merely mediocre vital in the breadcrumb trail", () => {
    expect(isReportablyPoor({ id: "x", name: "LCP", value: 1, rating: "good" })).toBe(false);
    expect(isReportablyPoor({ id: "x", name: "LCP", value: 1, rating: "needs-improvement" })).toBe(
      false,
    );
  });

  it("never promotes an unbudgeted metric, poor or not", () => {
    expect(isReportablyPoor({ id: "x", name: "FCP", value: 1, rating: "poor" })).toBe(false);
  });
});
