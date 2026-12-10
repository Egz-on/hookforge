"use client";

import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";

import {
  CommandRegistryContext,
  type CommandRegistration,
  type CommandRegistryValue,
} from "../hooks/use-command-registry";

/**
 * One `register()` call and its deregister thunk. Batches are kept whole rather
 * than flattened on the way in: removal is then "drop this token", which is the
 * only way a screen unmounting can be made not to disturb a command another
 * screen registered under the same id.
 */
interface CommandBatch {
  readonly token: number;
  readonly commands: readonly CommandRegistration[];
}

/**
 * Owns what the ⌘K palette can offer and whether it is showing.
 *
 * The registry is a provider rather than a module singleton because Phase 3+
 * features register their own commands from inside their screens: the set has to
 * follow the mounted tree, and a module-level store would keep offering
 * "Retry delivery" on a page that has no deliveries on it.
 */
export function CommandRegistryProvider({ children }: { children: ReactNode }) {
  const [batches, setBatches] = useState<readonly CommandBatch[]>([]);
  const [open, setOpen] = useState(false);

  // A counter, not the batch count: tokens must never be reused, or a thunk held
  // by a slow-unmounting screen would remove a batch registered after it.
  const nextToken = useRef(0);

  const register = useCallback<CommandRegistryValue["register"]>((commands) => {
    const token = nextToken.current++;
    // Copied on the way in, so a caller that later mutates its own array cannot
    // change what the palette shows without going through `register` again.
    const batch: CommandBatch = { token, commands: [...commands] };

    setBatches((current) => [...current, batch]);
    return () => setBatches((current) => current.filter((entry) => entry.token !== token));
  }, []);

  const commands = useMemo(() => {
    // Last registration wins on a duplicate id, and keeps the earlier one's
    // place. Two rows with the same id would be two rows with the same label,
    // and cmdk keys its selection off the rendered value — they would highlight
    // and run together. Duplicates are normal during a route transition, where
    // the incoming screen mounts before the outgoing one has unmounted.
    const byId = new Map<string, CommandRegistration>();
    for (const batch of batches) {
      for (const command of batch.commands) byId.set(command.id, command);
    }
    return [...byId.values()];
  }, [batches]);

  const value = useMemo<CommandRegistryValue>(
    () => ({ commands, register, open, setOpen }),
    [commands, register, open],
  );

  return (
    <CommandRegistryContext.Provider value={value}>{children}</CommandRegistryContext.Provider>
  );
}
