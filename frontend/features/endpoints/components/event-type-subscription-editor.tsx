"use client";

import { useCallback, useId, useState, type KeyboardEvent } from "react";

import { Input } from "@/components/ui/input";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { cn } from "@/lib/utils/cn";

import { EVENT_TYPE_HINT, MAX_EVENT_TYPES, isEventType } from "../schemas";

/**
 * The subscription list, as a token field.
 *
 * There is no catalogue endpoint in the contract — event types are whatever the
 * caller's own system emits — so this cannot be a multi-select over a known set.
 * Free entry with client-side format checking is the honest shape: the user
 * types what their system sends, and the field tells them immediately if it does
 * not look like a `resource.action` name.
 *
 * Presentational, in the sense that matters: it holds the draft token a user is
 * halfway through typing (state nobody else needs) and reports every committed
 * change upward. It does not know what an endpoint is.
 */

export interface EventTypeSubscriptionEditorProps {
  value: readonly string[];
  onChange(next: string[]): void;
  /** Wired by `Field`, so the label and the error land on the text input. */
  id?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true | undefined;
  disabled?: boolean;
}

/**
 * Comma and Enter both commit, and so does a space — the three separators
 * somebody pasting a list will already have between their event names. Tab does
 * not: it is how you leave the field, and stealing it would trap keyboard users
 * in a control whose whole point is that it is easy to fill.
 */
const COMMIT_KEYS = new Set(["Enter", ",", " "]);

export function EventTypeSubscriptionEditor({
  value,
  onChange,
  id,
  "aria-describedby": describedBy,
  "aria-invalid": invalid,
  disabled = false,
}: EventTypeSubscriptionEditorProps) {
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const problemId = useId();

  const full = value.length >= MAX_EVENT_TYPES;

  const commit = useCallback(
    (raw: string): boolean => {
      /**
       * Trimmed but deliberately **not** lower-cased. Subscription matching on
       * the backend is an exact comparison between `EventType` values, so
       * quietly rewriting `Order.Created` to `order.created` would register a
       * subscription that never fires for the events the user actually sends —
       * and it would look correct in this list while doing it.
       */
      const token = raw.trim();
      if (token.length === 0) return false;

      if (!isEventType(token)) {
        setProblem(EVENT_TYPE_HINT);
        return false;
      }
      if (value.includes(token)) {
        // Not an error — the user asked for something that is already true. A
        // red message for a no-op reads as a rejection of a correct request.
        setProblem(`Already subscribed to ${token}.`);
        return true;
      }
      if (full) {
        setProblem(`An endpoint can subscribe to at most ${MAX_EVENT_TYPES} event types.`);
        return false;
      }

      setProblem(null);
      onChange([...value, token]);
      return true;
    },
    [value, onChange, full],
  );

  const remove = useCallback(
    (token: string) => {
      setProblem(null);
      onChange(value.filter((existing) => existing !== token));
    },
    [value, onChange],
  );

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (COMMIT_KEYS.has(event.key)) {
      // Prevented unconditionally: Enter inside a form would submit it with a
      // half-typed token, and the separator characters would otherwise be typed
      // into the field they are supposed to end.
      event.preventDefault();
      if (commit(draft)) setDraft("");
      return;
    }

    // Backspace on an empty field removes the last token — the convention every
    // tag input has taught, and the only way to undo without reaching for the
    // mouse.
    if (event.key === "Backspace" && draft.length === 0 && value.length > 0) {
      event.preventDefault();
      remove(value[value.length - 1]!);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {value.length > 0 ? (
        // A list, so a screen reader announces "3 items" and can walk them.
        // Tokens rendered as `<li>` rather than as buttons with the label
        // inside: the *remove* control is the button, and naming it with the
        // token is what makes "Remove order.created" reachable out of context.
        <ul className="flex flex-wrap gap-1.5">
          {value.map((token) => (
            <li
              key={token}
              className="border-hairline bg-raised text-text inline-flex items-center gap-1 rounded-full border py-1 pr-1 pl-2.5 font-mono text-[12px]"
            >
              {token}
              <button
                type="button"
                onClick={() => remove(token)}
                disabled={disabled}
                className={cn(
                  "text-muted hover:text-text grid size-6 shrink-0 cursor-pointer place-items-center rounded-full",
                  "hover:bg-panel transition-colors duration-100",
                  "disabled:cursor-not-allowed disabled:opacity-50",
                )}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" className="size-3.5">
                  <path
                    d="M6 6l12 12M18 6L6 18"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                  />
                </svg>
                <VisuallyHidden>{`Remove ${token}`}</VisuallyHidden>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <Input
        id={id}
        value={draft}
        disabled={disabled || full}
        onChange={(event) => {
          setDraft(event.target.value);
          // Cleared as soon as the user acts on the message. Leaving it up while
          // they fix the token means the field reads as invalid the whole time
          // it is being made valid.
          if (problem !== null) setProblem(null);
        }}
        onKeyDown={onKeyDown}
        // Committed on blur too, because a user who types a name and presses the
        // submit button never pressed Enter — and losing the token they can
        // still see in the box is the most confusing possible outcome.
        onBlur={() => {
          if (commit(draft)) setDraft("");
        }}
        placeholder={full ? `${MAX_EVENT_TYPES} event types is the maximum` : "order.created"}
        // The draft is not the value, so autocomplete would offer addresses.
        autoComplete="off"
        spellCheck={false}
        aria-invalid={invalid}
        aria-describedby={[describedBy, problem === null ? null : problemId]
          .filter(Boolean)
          .join(" ")}
        className="font-mono text-[13px]"
      />

      {/* Mounted whether or not it has anything to say, for the reason `Field`
          documents: assistive tech announces changes *inside* a region it is
          already watching, and a region that appears with its first message is
          routinely missed. */}
      <p id={problemId} aria-live="polite" className="text-retrying min-h-[1lh] text-[13px]">
        {problem}
      </p>
    </div>
  );
}
