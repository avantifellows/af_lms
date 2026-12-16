import Link from "next/link";
import type { ReactNode } from "react";
import { PAGE_TITLE_CLASS } from "@/components/PageHeader";
import { Card } from "@/components/ui";
import LmsTopBar from "@/components/LmsTopBar";

// Page frame for the Alumni pages (/alumni, /alumni/[code], /alumni/record):
// the LMS dashboard's header (logo, nav, account) with Alumni selected, then a
// title row. Alumni Managers have no dashboard (ADR 0008), so they get no Home.

interface Props {
  title: string;
  subtitle?: string;
  email: string;
  /** Show "Home" (the dashboard). False for Alumni Managers, who have none. */
  showHome?: boolean;
  /** Back arrow to the Alumni home (school and record pages). */
  back?: boolean;
  /** Buttons at the right of the title row. */
  actions?: ReactNode;
  children: ReactNode;
}


export default function AlumniShell({ title, subtitle, email, showHome = false, back, actions, children }: Props) {
  return (
    <div className="min-h-screen bg-bg">
      <LmsTopBar email={email} showHome={showHome} section={{ href: "/alumni", label: "Alumni" }} />
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        <div className="mb-6 flex items-center gap-3">
          {back && (
            <Link href="/alumni" aria-label="All schools" className="-m-1 shrink-0 p-1 text-text-muted hover:text-text-primary">
              <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </Link>
          )}
          <div className="min-w-0 flex-1">
            <h1 className={PAGE_TITLE_CLASS}>{title}</h1>
            {subtitle && <p className="break-words text-xs text-text-muted">{subtitle}</p>}
          </div>
          {actions && <div className="shrink-0">{actions}</div>}
        </div>
        {children}
      </main>
    </div>
  );
}

export function AlumniNotice({ children }: { children: ReactNode }) {
  return (
    <Card elevation="sm" className="border-l-4 border-l-brand-amber p-4">
      <p className="text-sm text-text-secondary">{children}</p>
    </Card>
  );
}
