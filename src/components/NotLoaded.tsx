import { Button } from "@/components/ui";

/**
 * What a screen shows until its data is loaded: `Loading <what>…`, or, after
 * a failed load, an error with Retry (never an empty or zero screen).
 */
export default function NotLoaded({ failed, what, onRetry }: { failed: boolean; what: string; onRetry: () => void }) {
  if (!failed) {
    return <p className="py-8 text-center text-sm text-text-muted">{`Loading ${what}…`}</p>;
  }
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-lg border border-danger bg-danger-bg p-4">
      <p className="text-sm text-text-primary">{`Couldn't load ${what}. Please try again.`}</p>
      <Button variant="secondary" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}
