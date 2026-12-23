import { test, expect } from "@playwright/test";

import { signInAs } from "../fixtures/auth";

test.describe("Smoke tests", () => {
  test("login page renders correctly", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByText("Avanti Fellows")).toBeVisible();
    await expect(
      page.getByText("Student Enrollment Management")
    ).toBeVisible();
    await expect(page.getByText("Sign in with Google")).toBeVisible();
    await expect(page.getByText("Enter School Passcode")).toHaveCount(0);
  });

  // JNV Schools arrive from the Lakshya website through /school-lms, which marks
  // the browser: their sign-in and sign-out screens carry no Avanti Fellows name
  // or logo, also after signing out. Everyone else keeps the screens above.
  test("the school link gives the School LMS sign-in screen", async ({ page }) => {
    await page.goto("/school-lms");

    await page.waitForURL("/");
    await expect(page.getByRole("heading", { name: "School LMS" })).toBeVisible();
    await expect(page.getByText("Learning Management System")).toBeVisible();
    await expect(page.getByText("Sign in with Google")).toBeVisible();
    await expect(page.getByText(/Avanti/i)).toHaveCount(0);
  });

  // The path the tutorial video teaches: signed in with the wrong account, the
  // person sees the no-access message, signs out and is back on the School LMS
  // sign-in screen, really signed out.
  test("after the school link, signing out keeps the School LMS screens and ends the session", async ({ page }) => {
    await page.goto("/school-lms");
    await page.waitForURL("/");
    await signInAs(page, { name: "No Access", email: "e2e-smoke-no-access@test.local" });

    await page.goto("/dashboard");
    await expect(page.getByText(/does not have access to any schools/)).toBeVisible();

    await page.getByRole("link", { name: "Sign out" }).click();
    await page.waitForURL(/\/signout/);
    await expect(page.getByRole("heading", { name: "Sign out" })).toBeVisible();
    await expect(page.getByAltText("Avanti Fellows")).toHaveCount(0);

    await page.getByRole("button", { name: "Sign out" }).click();
    await page.waitForURL("/");
    await expect(page.getByRole("heading", { name: "School LMS" })).toBeVisible();
    await expect(page.getByText(/Avanti/i)).toHaveCount(0);

    // The session is gone: a protected page sends them back to sign-in.
    await page.goto("/dashboard");
    await page.waitForURL("/?callbackUrl=%2Fdashboard");
    await expect(page.getByRole("heading", { name: "School LMS" })).toBeVisible();
  });

  test("the sign-out screen shows the Avanti Fellows logo without the school link", async ({ page }) => {
    await page.goto("/signout");

    await expect(page.getByRole("heading", { name: "Sign out" })).toBeVisible();
    await expect(page.getByAltText("Avanti Fellows")).toBeVisible();
  });

  test("unauthenticated user accessing /dashboard redirects to login", async ({
    page,
  }) => {
    await page.goto("/dashboard");

    // The proxy sends them to sign-in, remembering where they were going.
    await page.waitForURL("/?callbackUrl=%2Fdashboard");
    await expect(page.getByText("Avanti Fellows")).toBeVisible();
  });

  test("unauthenticated user accessing /admin redirects to login", async ({
    page,
  }) => {
    await page.goto("/admin");

    await page.waitForURL("/");
    await expect(page.getByText("Avanti Fellows")).toBeVisible();
  });
});
