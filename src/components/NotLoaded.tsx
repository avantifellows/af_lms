import { RetryAlert } from "@/components/ui/RetryAlert";

/**
 * What a screen shows until its data is loaded: `Loading <what>…`, or, after
 * a failed load, an error with Retry (never an empty or zero screen).
 */
export default function NotLoaded({ failed, what, onRetry }: { failed: boolean; what: string; onRetry: () => void }) {
  if (!failed) {
    return <p className="py-8 text-center text-sm text-text-muted">{`Loading ${what}…`}</p>;
  }
  return <RetryAlert onRetry={onRetry}>{`Couldn't load ${what}. Please try again.`}</RetryAlert>;
}
