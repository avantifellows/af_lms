import { test as base, type Page, type TestInfo } from "@playwright/test";
import { addCoverageReport } from "monocart-reporter";
import { encode } from "next-auth/jwt";
import { TEST_USERS, type TestUserRole } from "../helpers/test-users";

const NEXTAUTH_SECRET = "e2e-test-secret-at-least-32-chars-long";
const COOKIE_NAME = "next-auth.session-token";

interface TokenPayload {
  name: string;
  email: string;
  sub: string;
  [key: string]: unknown;
}

async function createSessionCookie(payload: TokenPayload): Promise<string> {
  const token = await encode({
    token: payload,
    secret: NEXTAUTH_SECRET,
  });
  return token;
}

async function authenticatedPage(
  page: Page,
  payload: TokenPayload
): Promise<Page> {
  const token = await createSessionCookie(payload);

  await page.context().addCookies([
    {
      name: COOKIE_NAME,
      value: token,
      domain: "localhost",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);

  return page;
}

/** Sign a page in as any seeded user, e.g. a spec's synthetic fixture user. */
export async function signInAs(page: Page, user: { name: string; email: string }): Promise<Page> {
  return authenticatedPage(page, { name: user.name, email: user.email, sub: `e2e-${user.email}` });
}

function googleUserPayload(role: TestUserRole): TokenPayload {
  const user = TEST_USERS[role];
  return {
    name: `E2E ${role}`,
    email: user.email,
    sub: `e2e-${role}-sub`,
  };
}

// Coverage is collected only when the monocart reporter is on to build the
// report from it. Under another reporter (`--reporter=list`) nothing reads the
// data or clears it, so it would pile up in monocart-report/coverage/.cache.
function collectsCoverage(testInfo: TestInfo) {
  return (
    testInfo.project.name === "chromium" &&
    testInfo.config.reporter.some(([name]) => name.includes("monocart-reporter"))
  );
}

async function startCoverage(page: Page, testInfo: TestInfo) {
  if (collectsCoverage(testInfo)) {
    await page.coverage.startJSCoverage({ resetOnNavigation: false });
  }
}

async function stopCoverage(page: Page, testInfo: TestInfo) {
  if (collectsCoverage(testInfo)) {
    const coverage = await page.coverage.stopJSCoverage();
    if (coverage.length > 0) {
      await addCoverageReport(coverage, testInfo);
    }
  }
}

// Extend Playwright test with per-role page fixtures + auto-coverage
export const test = base.extend<{
  autoTestFixture: void;
  adminPage: Page;
  pmPage: Page;
  programAdminPage: Page;
  teacherPage: Page;
  holisticAdminPage: Page;
  alumniManagerPage: Page;
  holisticPmPage: Page;
  holisticProgramAdminPage: Page;
  holisticTeacherPage: Page;
  formerMentorPage: Page;
}>({
  // Auto-fixture: collects V8 JS coverage for default page (Chromium only)
  autoTestFixture: [
    async ({ page }, use, testInfo) => {
      await startCoverage(page, testInfo);
      await use();
      await stopCoverage(page, testInfo);
    },
    { scope: "test", auto: true },
  ],

  adminPage: async ({ page }, use) => {
    await authenticatedPage(page, googleUserPayload("admin"));
    await use(page);
  },
  pmPage: async ({ browser }, use, testInfo) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await authenticatedPage(page, googleUserPayload("pm"));
    await startCoverage(page, testInfo);
    await use(page);
    await stopCoverage(page, testInfo);
    await context.close();
  },
  programAdminPage: async ({ browser }, use, testInfo) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await authenticatedPage(page, googleUserPayload("programAdmin"));
    await startCoverage(page, testInfo);
    await use(page);
    await stopCoverage(page, testInfo);
    await context.close();
  },
  teacherPage: async ({ browser }, use, testInfo) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await authenticatedPage(page, googleUserPayload("teacher"));
    await startCoverage(page, testInfo);
    await use(page);
    await stopCoverage(page, testInfo);
    await context.close();
  },
  holisticAdminPage: async ({ browser }, use, testInfo) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await authenticatedPage(page, googleUserPayload("holisticAdmin"));
    await startCoverage(page, testInfo);
    await use(page);
    await stopCoverage(page, testInfo);
    await context.close();
  },
  alumniManagerPage: async ({ browser }, use, testInfo) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await authenticatedPage(page, googleUserPayload("alumniManager"));
    await startCoverage(page, testInfo);
    await use(page);
    await stopCoverage(page, testInfo);
    await context.close();
  },
  holisticPmPage: async ({ browser }, use, testInfo) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await authenticatedPage(page, {
      name: "Synthetic Holistic PM",
      email: "e2e-holistic-pm@test.local",
      sub: "e2e-holistic-pm-sub",
    });
    await startCoverage(page, testInfo);
    await use(page);
    await stopCoverage(page, testInfo);
    await context.close();
  },
  holisticProgramAdminPage: async ({ browser }, use, testInfo) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await authenticatedPage(page, {
      name: "Synthetic Holistic Program Admin",
      email: "e2e-holistic-program-admin@test.local",
      sub: "e2e-holistic-program-admin-sub",
    });
    await startCoverage(page, testInfo);
    await use(page);
    await stopCoverage(page, testInfo);
    await context.close();
  },
  holisticTeacherPage: async ({ browser }, use, testInfo) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await authenticatedPage(page, {
      name: "Synthetic Holistic Teacher",
      email: "e2e-holistic-teacher@test.local",
      sub: "e2e-holistic-teacher-sub",
    });
    await startCoverage(page, testInfo);
    await use(page);
    await stopCoverage(page, testInfo);
    await context.close();
  },
  formerMentorPage: async ({ browser }, use, testInfo) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await authenticatedPage(page, {
      name: "Synthetic Former Mentor",
      email: "e2e-former-holistic-mentor@test.local",
      sub: "e2e-former-holistic-mentor-sub",
    });
    await startCoverage(page, testInfo);
    await use(page);
    await stopCoverage(page, testInfo);
    await context.close();
  },
});

export { expect } from "@playwright/test";
