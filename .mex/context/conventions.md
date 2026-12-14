---
name: conventions
description: How code is written in this project — naming, structure, patterns, and style. Load when writing new code or reviewing existing code.
triggers:
  - "convention"
  - "pattern"
  - "naming"
  - "style"
  - "how should I"
  - "what's the right way"
edges:
  - target: context/architecture.md
    condition: when a convention depends on understanding the system structure
  - target: context/data-access.md
    condition: when writing data-access code (reads vs DB Service writes)
  - target: context/permissions.md
    condition: when writing the auth gate for a route
  - target: patterns/INDEX.md
    condition: when starting a concrete task that may have a runbook
last_updated: 2026-12-01
---

# Conventions

## Naming
- React components: `PascalCase.tsx` (`StudentTable.tsx`, `NewVisitForm.tsx`).
- Lib modules & scripts: `kebab-case.ts` (`visit-actions.ts`, `geo-validation.ts`, `import-centres.ts`).
- Functions/vars: `camelCase`, verb-first (`getUserPermission`, `validateGpsReading`, `buildVisitScopePredicate`).
- Exported constant maps: `SCREAMING_SNAKE` (`ACTION_TYPES`, `PROGRAM_IDS`, `FEATURE_PERMISSIONS`).
- DB tables/columns: `snake_case`; Ecto timestamps `inserted_at`/`updated_at` (NOT `created_at`); LMS-owned tables are prefixed `lms_` (`lms_pm_school_visits`, `lms_pm_school_visit_actions`).
- Imports use the `@/` alias (`@/lib/db`, `@/components/...`), not deep relative paths.

## Structure
- Pages: `src/app/<route>/page.tsx` (Server Components). API: `src/app/api/<route>/route.ts` exporting `GET`/`POST`/`PATCH`/`DELETE`.
- Business logic + data access lives in `src/lib/*`; route handlers stay thin (auth gate → call lib → shape response). Components never call `query()` directly.
- Tests are **colocated**: `foo.ts` → `foo.test.ts` (and `Foo.tsx` → `Foo.test.tsx`) in the same folder. E2E specs live under `e2e/`.
- Client-safe shared values go in `@/lib/constants` (e.g. `PROGRAM_IDS`); anything importing `@/lib/db` is server-only and must not be reached from a client component.
- A closed code set (codes + type + type guard + display labels) lives in one dependency-free `src/lib/*` module so server validation and UI dropdowns can never drift: `@/lib/exam-tracks` (Exam Track), `@/lib/cms-tests` (CMS test type). Widening such a set is a one-file change — never re-declare the literals locally.
- A feature that supports only part of a wider vocabulary owns a named subset in its client-safe shared module (for example, `CMS_EXAM_TRACKS`); never render the wider list and rely on a later request to reject unsupported choices.
- Types shared across modules live in `src/types/`; one-off types stay local to their module.

## Patterns
**API route shape — gate, then act.** Every handler authenticates and authorises before
touching data:
```ts
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  const access = await requireVisitsAccess(session, "edit"); // or canAccessSchool / isAdmin
  if (!access.ok) return access.response;
  const { id } = await params;                                // Next 16: params is a Promise
  // ... query() or DB Service fetch ...
}
```

**Parameterised SQL only — never interpolate.**
```ts
// Correct
await query<Row>(`SELECT * FROM school WHERE code = $1`, [code]);
// Wrong — SQL injection + breaks the prepared-statement path
await query<Row>(`SELECT * FROM school WHERE code = '${code}'`);
```

**Writes split by entity.** Student/batch/quiz-session/document mutations `fetch` the DB
Service with `Authorization: Bearer ${DB_SERVICE_TOKEN}`; visit/curriculum writes use
`query()` directly. See `context/data-access.md`.

**Server-rendered GET filter forms follow the URL.** A plain `<form action>` with uncontrolled
inputs (`defaultValue` / `defaultChecked` from search params) is a full page load per Apply, so on
Back/Forward the browser restores what was typed before Apply (or the bfcache brings the page back
as it was left). Wrap such forms in `src/app/curriculum-summary/UrlFilterForm.tsx` (resets to the
URL defaults on mount and on a persisted `pageshow`) and key it on the serialized params so
client-side navigations remount it. A key alone does not fix the page-load case.

**Notes drafts autosave through one hook.** `useDraftAutosave` + `useDraftAutosaveRefs`
(`src/hooks/use-draft-autosave.ts`) send a notes draft `delayMs` after the last change, one save at
a time, with only the newest value queued behind it; `flush()` sends now (or resends after a failure)
and `isStopped()` drops the queue (a frozen or stale form). Holistic Post-Session Notes (750 ms) and AI
Test Insights Session Notes (1 s) both use it; a new notes form should too, rather than a third copy.
Session Notes holds off autosave and flush (no PUT, no "Saved", and any prior `failed` status is
treated as `idle` with no leave guard) while no draft exists yet and all three text fields are blank.
The hook skips a value only when it matches what the server will hold once the queued and in-flight saves
are done (not just the last saved one), so undoing back to the saved text mid-save still saves it.
(`useAutoSave` is the older visit-actions hook, which drops a change made mid-save.)

**Notes forms guard leaving through one hook.** `useNotesNavigationGuard`
(`src/hooks/use-notes-navigation-guard.ts`, moved out of Holistic's `StudentPhaseWorkspace`) catches
in-app link clicks (a Next `<Link>` never fires `beforeunload`) and Back/Forward steps (Navigation
API), waits for the form's `beforeNavigation()` (flush the draft, or `window.confirm`), and adds the
`beforeunload` prompt while `guardNeeded`. An `<a>` marked with `data-no-leave-guard`
(`NO_LEAVE_GUARD_ATTR`) whose click stays on the page (such as Download PDF) is skipped by the click
guard. One guard per page: a second instance would see the first's
`preventDefault` and do nothing, so a page with two editors (AI Test Insights: the draft form and a
History edit) feeds both into one guard.

**Structured error responses.** Visit/PM routes return via `apiError(status, error, details?)`
from `@/lib/visits-policy`; older routes use `NextResponse.json({ error }, { status })`.

## Verify Checklist
Before presenting any code:
- [ ] Every API route gates on `getServerSession(authOptions)` then a permissions/visits-policy check before data access.
- [ ] All SQL uses `$1` placeholders + a params array — no string interpolation.
- [ ] Data access goes through `query()` (reads/visit writes) or the DB Service proxy (student/batch/quiz/doc writes) — the right one for the entity.
- [ ] No client component imports a server-only module (`@/lib/db` or anything transitively pulling the pool).
- [ ] Next 16 route handlers `await params` (it's a `Promise`).
- [ ] A colocated `*.test.ts(x)` exists/updated; `npm test` passes and `npm run lint` is clean.
- [ ] No GPS lat/lng is logged.
