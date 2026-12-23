---
name: stack
description: Technology stack, library choices, and the reasoning behind them. Load when working with specific technologies or making decisions about libraries and tools.
triggers:
  - "library"
  - "package"
  - "dependency"
  - "which tool"
  - "technology"
edges:
  - target: context/decisions.md
    condition: when the reasoning behind a tech choice is needed
  - target: context/conventions.md
    condition: when understanding how to use a technology in this codebase
  - target: context/data-access.md
    condition: when choosing which data backend a library talks to
  - target: context/setup.md
    condition: when installing or configuring these tools locally
last_updated: 2026-12-23
---

# Stack

## Core Technologies
- **TypeScript 5** (strict) — every source file; path alias `@/*` → `./src/*`.
- **Next.js 16.0.7** (App Router) — pages and API route handlers under `src/app/`. React Server Components by default.
- **React 19.2** — UI; hooks only, no class components.
- **Node 22** — pinned via `.nvmrc`; run `nvm use`.
- **PostgreSQL** (via `pg` 8) — primary datastore, accessed with raw parameterised SQL.
- **Tailwind CSS v4** (`@tailwindcss/postcss`) — styling; theme tokens, not ad-hoc colors.

## Key Libraries
- **`pg`** (not an ORM) — direct Postgres. All access goes through `query<T>()` in `src/lib/db.ts`.
- **`next-auth` v4** (not v5/Auth.js) — Google OAuth only (passcode login removed, ADR 0007) + a non-prod dev-login `CredentialsProvider`. Config in `src/lib/auth.ts`; routes call `getServerSession(authOptions)`. The Google provider sends `prompt=select_account`, so Google shows its account chooser on every sign-in (23 Dec 2026).
- **`@google-cloud/bigquery`** — quiz analytics reads only (`src/lib/bigquery.ts`).
- **`@aws-sdk/client-dynamodb` + `lib-dynamodb`** — performance-dashboard reads (`src/lib/dynamodb.ts`).
- **`@aws-sdk/client-s3` + `s3-request-presigner`** — document uploads + presigned URLs (`src/lib/s3.ts`).
- **`@aws-sdk/client-sns`** — session-creation messages (`src/lib/sns.ts`).
- **`@aws-sdk/client-ses`** — the Blended Learning well-being email only (`src/lib/blended-learning-wellbeing-notifier.ts`, `BLENDED_LEARNING_SES_*` keys, pinned to the same SDK line as `client-s3`).
- **`sanitize-html`** — server-only allowlist sanitiser for Blended Learning Conversation notes (`src/lib/blended-learning-notes-sanitiser.ts`). **`@tiptap/react` + `starter-kit` + `extension-table`** (Tiptap v3, ProseMirror) — the Blended Learning notes editor only, limited to headings, bold, italic, lists and tables; `immediatelyRender: false` for SSR.
- **`recharts`** — performance/analytics charts; **`sonner`** — app toasts; **`lucide-react`** — icons; **`csv-parse`** — centre/staff CSV imports.
- **`exceljs`** — server-built .xlsx downloads, and (Test Attendance, #517) one browser-built download: load it there only with a dynamic `import("exceljs")` inside the click path, so its own chunk (about 931 KB raw / 256 KB gzip, the `browser` build) is fetched on the first Download, never with the page. `npm run build` bundles it with no config.
- **`jspdf` + `jspdf-autotable`** (both MIT) — the NVS Performance Student report's "Download PDF" only (#553 slice #600, `src/lib/nvs-performance-pdf.ts`): a real PDF built in the browser, loaded with a dynamic `import()` inside the click path, so their own chunks (jsPDF about 419 KB raw / 133 KB gzip, autotable about 30 KB / 10 KB) are fetched on the first click, never with the page. Standard fonts only (WinAnsi): "−" (U+2212) prints as "-"; "·" and "—" print as is. `npm run build` bundles them with no config.
- **`vitest` 4 + `@testing-library/react`** (not Jest) — unit/component tests, jsdom env. **`@playwright/test`** — E2E.
- **`fallow`** — static codebase health/dead-code/risk analysis (`npm run fallow`, `npm run fallow:audit`, `npm run fallow:dead-code`, and `npm run fallow:health`).

## What We Deliberately Do NOT Use
- **No ORM** — raw `pg` with `$1` placeholders. Keeps the schema shared with the DB Service unambiguous.
- **No client-side data-fetching library** (React Query/SWR) — Server Components fetch via `query()`; client mutations use plain `fetch` to internal API routes.
- **No global state manager** — local state + Server Components.
- **No `created_at`/`updated_at` camelCase** — DB follows Ecto (`inserted_at`/`updated_at`, snake_case).
- **No direct Postgres writes for students/batches/quiz-sessions/documents** — those go through the DB Service.

## Version Constraints
- **Next.js 16**: route handler `params` is a `Promise` — `{ params }: { params: Promise<{ id: string }> }`, must `await params`. Older Next patterns (sync params) will not compile.
- **NextAuth v4** (not v5): a custom provider's `authorize` lives at `provider.options.authorize` when testing.
- **Tailwind v4**: PostCSS-based config; no `tailwind.config.js` v3 conventions.
