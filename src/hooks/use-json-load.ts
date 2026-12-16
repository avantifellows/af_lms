import { useCallback, useEffect, useRef, useState } from "react";

/** A screen's data: loading, failed (shown with Retry, never as zeros), or loaded. */
type JsonLoadState<T> =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "loaded"; data: T; refreshing: boolean };

interface JsonLoadOptions<T> {
  /** Sends `cache: "no-store"`, for a read that must never come from the browser cache. */
  noStore?: boolean;
  /** Runs with each load's data before it is shown; the latest callback is used. */
  onLoaded?: (data: T) => void;
}

/**
 * Loads a screen's JSON once on mount and again on `retry` (back to loading)
 * or `refresh` (keeps the loaded data on screen while it fetches). Only the
 * latest request may set state, and none after unmount. `update` changes the
 * loaded data in place, as a save's answer does.
 */
export function useJsonLoad<T>(url: string, { noStore = false, onLoaded }: JsonLoadOptions<T> = {}) {
  const [state, setState] = useState<JsonLoadState<T>>({ status: "loading" });
  const latestRequest = useRef(0);
  const onLoadedRef = useRef(onLoaded);
  useEffect(() => {
    onLoadedRef.current = onLoaded;
  });

  const load = useCallback(async () => {
    const request = ++latestRequest.current;
    try {
      const response = await (noStore ? fetch(url, { cache: "no-store" }) : fetch(url));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as T;
      if (request !== latestRequest.current) return;
      onLoadedRef.current?.(data);
      setState({ status: "loaded", data, refreshing: false });
    } catch {
      if (request === latestRequest.current) setState({ status: "failed" });
    }
  }, [url, noStore]);

  useEffect(() => {
    const requests = latestRequest;
    void load();
    return () => {
      requests.current++;
    };
  }, [load]);

  const retry = useCallback(() => {
    setState({ status: "loading" });
    void load();
  }, [load]);

  const refresh = useCallback(() => {
    setState((current) => (current.status === "loaded" ? { ...current, refreshing: true } : current));
    void load();
  }, [load]);

  const update = useCallback((change: (data: T) => T) => {
    setState((current) => (current.status === "loaded" ? { ...current, data: change(current.data) } : current));
  }, []);

  return { state, retry, refresh, update };
}
