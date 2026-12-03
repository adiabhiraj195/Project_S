import { expect, test } from "@playwright/test";

test("creates and approves a universe, generates a story arc, edits roadmap item, and approves arc canon", async ({
  page,
}) => {
  const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const email = `e2e-arc-${uniqueSuffix}@storyengine.local`;

  // 1. Register user
  await page.goto("/register");
  await page.getByLabel("Display Name").fill("Arc Showrunner");
  await page.getByLabel("Email Address").fill(email);
  await page.getByLabel("Password").fill("E2ESecurePass123!");
  await page.getByRole("button", { name: "Create Account" }).click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 20_000 });

  // 2. Create & approve AI universe
  await page.getByRole("link", { name: "+ Create Universe" }).click();
  await expect(page).toHaveURL(/\/universes\/new$/, { timeout: 20_000 });
  await page.getByLabel("Universe Name").fill("Tideglass Archipelago");
  await page.getByLabel("Primary Genre").fill("Maritime Mystery");
  await page.getByLabel("Tone & Atmosphere").fill("Atmospheric audio noir");
  await page
    .getByLabel("High Concept & Premise")
    .fill("Signal keepers guard misty straits with harmonic beacons.");
  await page.getByRole("button", { name: "Generate Universe Bible" }).click();

  await expect(page.getByText("Universe Draft Ready for Review")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("link", { name: /Review & Edit Draft/i }).click();
  await expect(page).toHaveURL(/\/universes\/[0-9a-f-]+$/, { timeout: 20_000 });

  await page.getByRole("button", { name: "Approve & Promote to Canon" }).click();
  await expect(page.getByTestId("universe-status-badge")).toContainText("Canonical Approved", {
    timeout: 25_000,
  });

  // 3. Open Story Arcs tab & start Arc Creation Wizard
  await page.getByRole("tab", { name: /Story Arcs \(0\)/i }).click();
  await page.getByRole("link", { name: "+ Create Story Arc" }).click();
  await expect(page).toHaveURL(/\/universes\/[0-9a-f-]+\/arcs\/new$/, { timeout: 20_000 });

  await page.getByLabel("Arc Title").fill("The Phantom Signal");
  await page
    .getByLabel("Arc Concept & Conflict Premise")
    .fill("Uncover who hijacked dormant harmonic resonators along the outer straits.");
  await page.getByLabel("Target Episode Count (2–24)").fill("2");
  await page.getByRole("button", { name: "Generate Story Arc Plan" }).click();

  await expect(page.getByText("Story Arc Draft & Roadmap Ready for Review")).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("link", { name: /Review Story Arc Draft/i }).click();
  await expect(page).toHaveURL(/\/universes\/[0-9a-f-]+\/arcs\/[0-9a-f-]+$/, { timeout: 20_000 });

  await expect(page.getByTestId("arc-status-badge")).toContainText("Draft");
  await expect(page.getByRole("heading", { name: "The Phantom Signal" })).toBeVisible();

  // 4. Inspect Episode Roadmap tab, edit slot title, then approve Arc
  await page.getByRole("tab", { name: /Episode Roadmap \(2\)/i }).click();
  const ep1 = page.getByTestId("roadmap-item-1");
  await expect(ep1).toContainText("False Chime at Dusk");
  await ep1.getByRole("button", { name: "Edit" }).click();
  await ep1.getByLabel("Episode Title").fill("False Chime at Twilight");
  await ep1.getByRole("button", { name: "Save Episode Slot" }).click();
  await expect(ep1).toContainText("False Chime at Twilight", { timeout: 10_000 });

  // 5. Approve Story Arc
  await page.getByRole("button", { name: "Approve & Promote Arc" }).click();
  await expect(page.getByTestId("arc-status-badge")).toContainText("Approved Canon", {
    timeout: 25_000,
  });

  await page.getByRole("tab", { name: /Versions \(/i }).click();
  await expect(page.getByText(/Approved generated story arc canon/i)).toBeVisible();
});
