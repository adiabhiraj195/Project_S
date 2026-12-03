import { expect, test } from "@playwright/test";

test("registers, generates a universe draft via worker, edits draft, and approves canon", async ({
  page,
}) => {
  const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const email = `e2e-${uniqueSuffix}@storyengine.local`;

  // 1. Register a brand-new user account
  await page.goto("/register");
  await page.getByLabel("Display Name").fill("E2E Showrunner");
  await page.getByLabel("Email Address").fill(email);
  await page.getByLabel("Password").fill("E2ESecurePass123!");
  await page.getByRole("button", { name: "Create Account" }).click();

  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "Studio Dashboard" })).toBeVisible();

  // 2. Open Universe Creation Wizard and trigger AI Architect
  await page.getByRole("link", { name: "+ Create Universe" }).click();
  await expect(page).toHaveURL(/\/universes\/new$/, { timeout: 20_000 });

  await page.getByLabel("Universe Name").fill("Tideglass Archipelago");
  await page.getByLabel("Primary Genre").fill("Maritime Mystery");
  await page.getByLabel("Tone & Atmosphere").fill("Atmospheric audio noir");
  await page
    .getByLabel("High Concept & Premise")
    .fill(
      "Lighthouse keepers guard treacherous straits with brass acoustic beacons until phantom signals appear.",
    );

  await page.getByRole("button", { name: "Generate Universe Bible" }).click();

  // 3. Wait for workflow tracker to reach awaiting_review and enter workspace
  await expect(page.getByText("Universe Draft Ready for Review")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("link", { name: /Review & Edit Draft/i }).click();
  await expect(page).toHaveURL(/\/universes\/[0-9a-f-]+$/, { timeout: 20_000 });

  // 4. Verify Draft badge distinguishes pre-approval state from Canonical Approved
  await expect(page.getByTestId("universe-status-badge")).toContainText("Draft");
  await expect(page.getByRole("heading", { name: "Tideglass Archipelago" })).toBeVisible();

  // 5. Inspect World Rules preview & Canonical emptiness before approval, edit Bible overview
  await page
    .getByLabel("World Bible Overview")
    .fill("Seven basalt peaks encircle a roaring strait where sound travels across miles of fog.");
  await page.getByLabel("Version Change Summary (optional)").fill("Sharpened opening setting note");
  await page.getByRole("button", { name: /Save Universe Changes/i }).click();
  await expect(page.getByText(/Saved version v3\./)).toBeVisible({ timeout: 10_000 });

  // 6. Approve and promote draft to canon through the LangGraph resume flow
  await page.getByRole("button", { name: "Approve & Promote to Canon" }).click();
  await expect(page.getByTestId("universe-status-badge")).toContainText("Canonical Approved", {
    timeout: 25_000,
  });

  // 7. Verify World Rules, Locations, Characters & Relationships, and Version History tabs
  await page.getByRole("tab", { name: /World Rules \(2\)/i }).click();
  await expect(page.getByText("Quartz Resonance Ceiling")).toBeVisible();
  await expect(page.getByText("Dead Tide Silence")).toBeVisible();

  await page.getByRole("tab", { name: /Locations \(1\)/i }).click();
  await expect(page.getByText("North Spire Lighthouse")).toBeVisible();

  await page.getByRole("tab", { name: /Characters & Relationships \(2\)/i }).click();
  await expect(page.getByRole("heading", { name: "Cora Vance" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Maren Sato" })).toBeVisible();
  await expect(page.getByText(/reluctant_allies/i)).toBeVisible();

  await page.getByRole("tab", { name: /Versions \(/i }).click();
  await expect(page.getByText(/Approved generated universe canon/i)).toBeVisible();
});
