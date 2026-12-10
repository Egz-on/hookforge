"use client";

import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";

import {
  DEFAULT_PACKAGE_MANAGER,
  INSTALL_RECIPES,
  PACKAGE_MANAGERS,
  PACKAGE_MANAGER_STORAGE_KEY,
  isPackageManager,
  type InstallRecipe,
  type OutputTone,
  type PackageManager,
} from "@/lib/marketing/install-commands";

import { CopyButton } from "./copy-button";
import { usePersistedPreference } from "./use-persisted-preference";

const TONE_CLASS: Record<OutputTone, string> = {
  muted: "text-muted",
  faint: "text-faint",
  success: "text-success",
};

const TAB_BASE =
  "cursor-pointer rounded-md border-0 px-[11px] py-[5px] font-mono text-[11.5px] font-semibold transition-[color,background-color,box-shadow] duration-150 ease-[ease]";
const TAB_ACTIVE = "bg-panel text-text shadow-[0_1px_2px_rgba(0,0,0,.25)]";
const TAB_IDLE = "bg-transparent text-muted";

/**
 * The active-tab highlight, once hydrated: a second, aria-hidden copy of the
 * tabs styled as *all* active, clipped to the selected tab's box. Changing tab
 * slides the clip, so the pill and its text colour move as one shape — two
 * buttons cross-fading their own backgrounds would show both states at once.
 * Before hydration (and with JS off) the real buttons wear the active style
 * themselves, so nothing depends on this.
 */
function clipTo(tab: HTMLElement, list: HTMLElement): string {
  const right = list.clientWidth - tab.offsetLeft - tab.offsetWidth;
  return `inset(${tab.offsetTop}px ${right}px ${list.clientHeight - tab.offsetTop - tab.offsetHeight}px ${tab.offsetLeft}px round 6px)`;
}

export interface CommandStripProps {
  /**
   * Fixed-command variant (the self-host strip, the SDK pages): renders this
   * one recipe with no tablist and no persistence — the copy button is the
   * only interaction left.
   */
  recipe?: InstallRecipe;
  /** Window-chrome title. */
  title?: string;
}

/**
 * The install terminal. One of the landing route's two islands: it hydrates only
 * to remember which package manager you use and to put the command on your
 * clipboard. With JavaScript off the command is still rendered and selectable.
 */
export function CommandStrip({
  recipe: fixedRecipe,
  title = "hookforge — install",
}: CommandStripProps = {}) {
  const [manager, choose] = usePersistedPreference<PackageManager>(
    PACKAGE_MANAGER_STORAGE_KEY,
    isPackageManager,
    DEFAULT_PACKAGE_MANAGER,
  );
  const commandRef = useRef<HTMLSpanElement>(null);
  const tabRefs = useRef<Partial<Record<PackageManager, HTMLButtonElement | null>>>({});
  const listRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const [clip, setClip] = useState<{ path: string; settled: boolean } | null>(null);

  // Measured before paint, so the highlight is never drawn in the wrong place.
  // The first measurement places it without a transition (`settled: false`);
  // every later tab change slides. A resize re-measures in place — the tabs
  // are set in a webfont, and the swap from the fallback changes their widths.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = (slide: boolean) => {
      const tab = tabRefs.current[manager];
      if (!tab) return;
      const path = clipTo(tab, list);
      setClip((previous) => ({ path, settled: slide && previous !== null }));
    };
    measure(true);
    const observer = new ResizeObserver(() => measure(false));
    observer.observe(list);
    return () => observer.disconnect();
  }, [manager]);

  /**
   * Roving tabindex means Tab reaches the tablist once and the arrows move
   * within it — without this handler the inactive tab would be unreachable by
   * keyboard entirely.
   */
  function onTabKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    const last = PACKAGE_MANAGERS.length - 1;
    const current = PACKAGE_MANAGERS.indexOf(manager);

    const nextIndex = (() => {
      switch (event.key) {
        case "ArrowRight":
          return current === last ? 0 : current + 1;
        case "ArrowLeft":
          return current === 0 ? last : current - 1;
        case "Home":
          return 0;
        case "End":
          return last;
        default:
          return null;
      }
    })();

    if (nextIndex === null) return;
    const next = PACKAGE_MANAGERS[nextIndex];
    if (!next) return;

    event.preventDefault();
    choose(next);
    tabRefs.current[next]?.focus();
  }

  const tabbed = fixedRecipe === undefined;
  const recipe = fixedRecipe ?? INSTALL_RECIPES[manager];

  return (
    <div className="border-hairline bg-raised shadow-panel w-full max-w-[640px] overflow-hidden rounded-[13px] border text-left">
      <div className="border-hairline flex items-center gap-3 border-b bg-[color-mix(in_srgb,var(--hairline)_26%,transparent)] px-[14px] py-[11px]">
        <span className="flex gap-[7px]" aria-hidden="true">
          <span className="bg-failed size-[11px] rounded-full" />
          <span className="bg-retrying size-[11px] rounded-full" />
          <span className="bg-success size-[11px] rounded-full" />
        </span>

        {/* Window title is pure chrome — the first thing to go when the bar
            would otherwise wrap on a phone. */}
        <span className="text-faint hidden font-mono text-[12px] whitespace-nowrap sm:inline">
          {title}
        </span>

        <span className="flex-1" />

        {tabbed ? (
          <div
            ref={listRef}
            role="tablist"
            aria-label="Package manager"
            className="relative flex gap-[3px] rounded-lg bg-[color-mix(in_srgb,var(--hairline)_55%,transparent)] p-[3px]"
          >
            {PACKAGE_MANAGERS.map((candidate) => {
              const selected = candidate === manager;
              return (
                <button
                  key={candidate}
                  ref={(node) => {
                    tabRefs.current[candidate] = node;
                  }}
                  type="button"
                  role="tab"
                  id={`${panelId}-tab-${candidate}`}
                  aria-selected={selected}
                  aria-controls={panelId}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => choose(candidate)}
                  onKeyDown={onTabKeyDown}
                  className={`${TAB_BASE} ${selected && !clip ? TAB_ACTIVE : TAB_IDLE}`}
                >
                  {candidate}
                </button>
              );
            })}

            {clip ? (
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute inset-0 flex gap-[3px] p-[3px] ${
                  clip.settled
                    ? "motion-safe:transition-[clip-path] motion-safe:duration-200 motion-safe:ease-[var(--ease-in-out)]"
                    : ""
                }`}
                style={{ clipPath: clip.path } as CSSProperties}
              >
                {PACKAGE_MANAGERS.map((candidate) => (
                  <span key={candidate} className={`${TAB_BASE} ${TAB_ACTIVE}`}>
                    {candidate}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        <CopyButton
          value={recipe.command}
          fallbackRef={commandRef}
          label="Copy"
          className="hf-press border-hairline bg-panel text-muted hover:border-accent hover:text-text inline-flex h-[30px] cursor-pointer items-center rounded-[7px] border px-3 font-mono text-[11px] font-semibold"
        />
      </div>

      <div
        id={panelId}
        role={tabbed ? "tabpanel" : undefined}
        aria-labelledby={tabbed ? `${panelId}-tab-${manager}` : undefined}
        className="px-5 py-[18px] font-mono text-[13.5px] leading-[1.75]"
      >
        <div className="truncate">
          <span className="text-accent" aria-hidden="true">
            ➜
          </span>
          &nbsp;
          <span className="text-success" aria-hidden="true">
            ~
          </span>
          &nbsp;
          <span ref={commandRef} className="text-text">
            {recipe.command}
          </span>
        </div>

        {recipe.output.map((line) => (
          <div key={line.text} className={`truncate ${TONE_CLASS[line.tone]}`}>
            {line.text}
          </div>
        ))}

        <div className="text-muted flex items-center" aria-hidden="true">
          <span className="text-accent">➜</span>
          &nbsp;
          <span className="text-success">~</span>
          &nbsp;
          <span className="hf-caret bg-accent inline-block h-4 w-[9px]" />
        </div>
      </div>
    </div>
  );
}
