import Link from "next/link";
import type { ReactNode } from "react";
import { PAGE_TITLE_CLASS } from "@/components/PageHeader";
import { Card } from "@/components/ui";
import LmsTopBar from "@/components/LmsTopBar";

// Page frame for /photos and /photos/[schoolId] (lms-photos): the LMS header
// with Photos selected. The comms role has no dashboard, so it gets no Home.


export default function PhotosShell({
  title,
  subtitle,
  email,
  showHome,
  back,
  children,
}: {
  title: string;
  subtitle?: string;
  email: string;
  showHome: boolean;
  back?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-bg">
      <LmsTopBar email={email} showHome={showHome} section={{ href: "/photos", label: "Comms Photos" }} />
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        <div className="mb-6 flex items-center gap-3">
          {back && (
            <Link href="/photos" aria-label="All schools" className="-m-1 shrink-0 p-1 text-text-muted hover:text-text-primary">
              ←
            </Link>
          )}
          <div className="min-w-0 flex-1">
            <h1 className={PAGE_TITLE_CLASS}>{title}</h1>
            {subtitle && <p className="break-words text-xs text-text-muted">{subtitle}</p>}
          </div>
        </div>
        {children}
      </main>
    </div>
  );
}

export function PhotosNotice({ children }: { children: ReactNode }) {
  return (
    <Card elevation="sm" className="border-l-4 border-l-brand-amber p-4">
      <p className="text-sm text-text-secondary">{children}</p>
    </Card>
  );
}
