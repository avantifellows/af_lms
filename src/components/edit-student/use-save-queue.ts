"use client";

import { useRef, useState } from "react";

/**
 * Runs saves one at a time, in the order they were asked for. It knows nothing
 * about what is saved, so a field, or a pair saved together, needs no change
 * here. `send` answers whether the save was accepted, and must not reject;
 * `later` gives it the saves waiting behind this one.
 *
 * Saves already asked for still go out if the form closes first.
 */
export function useSaveQueue<T>(send: (save: T, later: () => T[]) => Promise<boolean>) {
  const queued = useRef<T[]>([]);
  const last = useRef<Promise<unknown>>(Promise.resolve());
  const [saving, setSaving] = useState(false);

  const add = (save: T): Promise<boolean> => {
    queued.current.push(save);
    setSaving(true);
    const result = last.current
      .then(() => send(save, () => queued.current.slice(1)))
      .then((accepted) => {
        queued.current.shift();
        if (queued.current.length === 0) setSaving(false);
        return accepted;
      });
    last.current = result;
    return result;
  };

  return {
    add,
    saving,
    /** Saves not yet answered, the one being sent included. */
    unanswered: () => queued.current,
    /** Settles once every save asked for so far is answered. */
    idle: () => last.current,
  };
}
