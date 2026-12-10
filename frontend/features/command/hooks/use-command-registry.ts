"use client";

import { createContext, useContext, useEffect, useRef } from "react";

import type { Command } from "@/lib/domain/command";

/** A `Command` plus the only thing the palette is not allowed to know: what it does. */
export interface CommandRegistration extends Command {
  run(): void;
}

export interface CommandRegistryValue {
  commands: readonly CommandRegistration[];
  /**
   * Adds a batch and hands back the thunk that removes *that* batch. A token
   * rather than a diff by id, so two screens registering a command with the same
   * id and one of them unmounting cannot take the survivor's row down with it.
   */
  register(commands: readonly CommandRegistration[]): () => void;
  open: boolean;
  setOpen(open: boolean): void;
}

/**
 * Declared beside the hook, not inside the provider, so the dependency runs one
 * way: the provider imports this, nothing imports the provider. A second context
 * instance — the classic cause of a `useCommandRegistry` that silently reads
 * `null` — cannot exist.
 */
export const CommandRegistryContext = createContext<CommandRegistryValue | null>(null);

export function useCommandRegistry(): CommandRegistryValue {
  const value = useContext(CommandRegistryContext);
  if (!value) throw new Error("useCommandRegistry must be used inside <CommandRegistryProvider>.");
  return value;
}

/**
 * ASCII group, unit and record separators. Ordinary text delimiters would let a
 * command labelled `a,b` produce the same signature as two commands labelled `a`
 * and `b`, and the effect below would then sit through a real change.
 */
const KEYWORD_SEPARATOR = "\u001d";
const FIELD_SEPARATOR = "\u001f";
const RECORD_SEPARATOR = "\u001e";

/**
 * Everything about a command the palette actually renders or filters on —
 * pointedly not `run`, whose identity changes on every render of any caller that
 * passes an inline closure and says nothing about whether the *set* changed.
 */
function describeCommand(command: CommandRegistration): string {
  return [
    command.id,
    command.label,
    command.group ?? "",
    command.hint ?? "",
    (command.keywords ?? []).join(KEYWORD_SEPARATOR),
    command.disabled === true ? "1" : "0",
  ].join(FIELD_SEPARATOR);
}

/**
 * Registers a set of commands for as long as the caller is mounted.
 *
 * The array a caller passes is almost always a literal, so its identity changes
 * every render; keying the effect on it would deregister and re-register the
 * whole set on every render — and because the registry holds the palette's
 * `commands`, each of those is a state update in an effect, which is a render
 * loop rather than a slow path. The effect therefore keys off a *signature* of
 * the fields the palette renders, and the array itself is kept in a ref.
 *
 * That leaves the mirror-image trap: a registration captured when the signature
 * last changed closes over the `run` from that render, so a command whose
 * closure reads props would keep calling a stale one long after. What gets
 * registered is a proxy that forwards to whatever the latest render passed — the
 * entry stays stable while the behaviour stays current.
 */
export function useRegisterCommands(commands: readonly CommandRegistration[]): void {
  const { register } = useCommandRegistry();

  const latest = useRef(commands);
  // Written in an effect rather than during render, so a render React discards
  // cannot leave the ref pointing at commands that were never committed.
  // Declared first, which is the order React runs a fiber's effects in — it has
  // therefore already caught up by the time the registration effect reads it.
  useEffect(() => {
    latest.current = commands;
  });

  const signature = commands.map(describeCommand).join(RECORD_SEPARATOR);

  useEffect(() => {
    const registered: CommandRegistration[] = latest.current.map((command, index) => ({
      ...command,
      run: () => latest.current[index]?.run(),
    }));

    return register(registered);
  }, [register, signature]);
}
