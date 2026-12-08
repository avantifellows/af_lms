"use client";

import type { ReactNode } from "react";
import type { FetchState } from "../chapter-report/useJsonFetch";

/** A tab's fetch: a spinner while loading, the error, else `children(data)`. */
export default function Fetched<T>({
  state,
  loading,
  children,
}: {
  state: FetchState<T>;
  loading: string;
  children: (data: T) => ReactNode;
}) {
  if (state.status === "loading") {
    return (
      <div className="flex justify-center items-center h-[20vh]">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-accent" />
        <span className="ml-3 text-sm text-text-secondary">{loading}</span>
      </div>
    );
  }
  if (state.status === "error") {
    return <div className="p-4 bg-danger-bg border border-danger text-danger rounded-lg">{state.message}</div>;
  }
  return <>{children(state.data)}</>;
}
