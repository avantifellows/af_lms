import Link from "next/link";

// The LMS header bar for pages outside the dashboard (Alumni, Photos): logo,
// section nav with the current section underlined, account and sign out.

const NAV_LINK = "text-sm font-medium text-text-muted uppercase tracking-wide hover:text-text-primary pb-1";
const NAV_CURRENT = "text-sm font-bold text-text-primary uppercase tracking-wide border-b-2 border-accent pb-1";

export default function LmsTopBar({
  email,
  showHome,
  section,
}: {
  email: string;
  /** Show "Home" (the dashboard); false for roles that have none. */
  showHome: boolean;
  section: { href: string; label: string };
}) {
  return (
    <header className="bg-bg-card border-b border-border shadow-sm">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-y-2 px-4 py-3 sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-3 sm:gap-6">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="https://cdn.avantifellows.org/af_logos/avanti_logo_black_text.webp" alt="Avanti Fellows" className="h-8 shrink-0 sm:h-10" />
          <nav className="flex gap-3 sm:gap-4">
            {showHome && <Link href="/dashboard" className={NAV_LINK}>Home</Link>}
            <Link href={section.href} aria-current="page" className={NAV_CURRENT}>{section.label}</Link>
          </nav>
        </div>
        <div className="flex items-center gap-3 sm:gap-4">
          <span className="hidden font-mono text-sm text-text-muted sm:inline">{email}</span>
          <Link href="/api/auth/signout" className="text-sm font-bold text-danger hover:text-danger/80">Sign out</Link>
        </div>
      </div>
    </header>
  );
}
