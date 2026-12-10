import { describe, expect, it } from "vitest";

import { extractToc } from "./toc";

describe("extractToc", () => {
  it("pulls h2 and h3 headings with GitHub-slugger ids, h3 at depth 3", () => {
    const body = [
      "Intro paragraph.",
      "",
      "## Getting started",
      "",
      "### Install the SDK",
      "",
      "## Delivery guarantees",
    ].join("\n");

    expect(extractToc(body)).toEqual([
      { id: "getting-started", text: "Getting started", depth: 2 },
      { id: "install-the-sdk", text: "Install the SDK", depth: 3 },
      { id: "delivery-guarantees", text: "Delivery guarantees", depth: 2 },
    ]);
  });

  it("ignores h1 and h4 — the TOC is an h2/h3 tree", () => {
    const body = ["# Page title", "", "## Section", "", "#### Too deep"].join("\n");

    expect(extractToc(body)).toEqual([{ id: "section", text: "Section", depth: 2 }]);
  });

  it("skips headings inside code fences — a # there is a comment", () => {
    const body = [
      "## Before the fence",
      "",
      "```bash",
      "## not a heading, a shell comment",
      "```",
      "",
      "## After the fence",
    ].join("\n");

    expect(extractToc(body)).toEqual([
      { id: "before-the-fence", text: "Before the fence", depth: 2 },
      { id: "after-the-fence", text: "After the fence", depth: 2 },
    ]);
  });

  it("strips inline code decoration from both the text and the id", () => {
    expect(extractToc("## The `raw` body")).toEqual([
      { id: "the-raw-body", text: "The raw body", depth: 2 },
    ]);
  });

  it("strips bold and link decoration down to the text content", () => {
    expect(extractToc("## **Signing** with [Svix](https://www.svix.com)")).toEqual([
      { id: "signing-with-svix", text: "Signing with Svix", depth: 2 },
    ]);
  });

  it("suffixes duplicate headings the way rehype-slug does", () => {
    const body = ["## Setup", "", "## Setup"].join("\n");

    expect(extractToc(body)).toEqual([
      { id: "setup", text: "Setup", depth: 2 },
      { id: "setup-1", text: "Setup", depth: 2 },
    ]);
  });
});
