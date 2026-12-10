// Shown at once while an Alumni page loads on the server, so a click (say,
// back to the home page from a form) answers straight away.

export default function AlumniLoading() {
  return (
    <main className="mx-auto min-h-screen max-w-7xl bg-bg px-4 py-6 sm:px-6 lg:px-8" role="status" aria-live="polite">
      <p className="mb-6 flex items-center gap-3 text-sm font-semibold text-text-primary">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-accent border-t-transparent" aria-hidden />
        Loading alumni...
      </p>
      <div className="grid gap-3 sm:grid-cols-3" aria-hidden>
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-24 animate-pulse rounded-xl bg-bg-card-alt" />
        ))}
      </div>
    </main>
  );
}
