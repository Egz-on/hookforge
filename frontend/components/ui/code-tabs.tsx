"use client";

import { Children, isValidElement, type ReactElement, type ReactNode } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs";
import { usePersistedPreference } from "./use-persisted-preference";

/**
 * Tabbed code — the MDX replacement for MkDocs' `=== "Python"` fences.
 *
 * The selection is persisted (`hf.codetab`) and shared through the preference
 * store, so every `CodeTabs` on every page follows one choice — pick "Python"
 * once and the whole docs surface speaks Python, which is what MkDocs'
 * `content.tabs.link` did. Groups that don't carry the stored label (a
 * curl-only group, or "Python (FastAPI)") fall back to their first tab rather
 * than showing nothing.
 *
 * Radix owns the tablist semantics (roving tabindex, arrow keys) via the DS
 * `Tabs` primitive — nothing here re-implements keyboard handling.
 */

export const CODE_TAB_STORAGE_KEY = "hf.codetab";

/**
 * Radix builds DOM ids from the tab value, and `aria-controls` pointing at an
 * id with spaces or parens ("Python (FastAPI)") is an invalid ARIA reference —
 * axe flags it critical. Labels stay human; the *value* is this slug.
 */
export function codeTabValue(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export interface CodeTabProps {
  label: string;
  children?: ReactNode;
}

/** One tab's content; only meaningful as a direct child of `CodeTabs`. */
export function CodeTab({ label, children }: CodeTabProps) {
  return <TabsContent value={codeTabValue(label)}>{children}</TabsContent>;
}

const isString = (value: string | null): value is string => value !== null;

export interface CodeTabsProps {
  children?: ReactNode;
}

export function CodeTabs({ children }: CodeTabsProps) {
  const [stored, choose] = usePersistedPreference<string>(CODE_TAB_STORAGE_KEY, isString, "");

  const tabs = Children.toArray(children).filter(
    (child): child is ReactElement<CodeTabProps> =>
      isValidElement(child) && typeof (child.props as CodeTabProps).label === "string",
  );
  const labels = tabs.map((tab) => tab.props.label);

  if (labels.length === 0) return null;

  const active = labels.includes(stored) ? stored : labels[0]!;
  const labelByValue = new Map(labels.map((label) => [codeTabValue(label), label]));

  return (
    <Tabs
      value={codeTabValue(active)}
      // The preference stores the human label (cross-group linking matches on
      // it, like MkDocs' content.tabs.link); Radix reports the slug back.
      onValueChange={(value) => choose(labelByValue.get(value) ?? value)}
      className="my-5 gap-3"
    >
      <TabsList aria-label="Code language">
        {labels.map((label) => (
          <TabsTrigger key={label} value={codeTabValue(label)}>
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs}
    </Tabs>
  );
}
