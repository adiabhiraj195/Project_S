import { expect, test } from "@playwright/test";

test("drafts an arc-linked episode, reviews quality and selective memory proposals, publishes, and persists reader playback progress", async ({
  page,
}) => {
  const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const email = `e2e-ep-${uniqueSuffix}@storyengine.local`;

  // 1. Register user
  await page.goto("/register");
  await page.getByLabel("Display Name").fill("Episode Showrunner");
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

  // 3. Create & approve Story Arc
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

  await page.getByRole("button", { name: "Approve & Promote Arc" }).click();
  await expect(page.getByTestId("arc-status-badge")).toContainText("Approved Canon", {
    timeout: 25_000,
  });

  // 4. Open Episode Roadmap tab -> Ep 1 eligible, Ep 2 blocked -> click Draft Episode -> Format prompt asks once
  await page.getByRole("tab", { name: /Episode Roadmap \(2\)/i }).click();
  const rm1 = page.getByTestId("roadmap-item-1");
  const rm2 = page.getByTestId("roadmap-item-2");
  await expect(rm2).toContainText("Blocked until prerequisite episodes are approved or published");
  await rm1.getByRole("button", { name: /Draft Episode/i }).click();
  await expect(
    page.getByRole("heading", { name: "Choose Episode Format for This Arc" }),
  ).toBeVisible();
  await expect(page.getByRole("radio", { name: /Novel-style prose/i })).toBeChecked();
  await page.getByRole("dialog").getByRole("button", { name: "Continue to Episode Studio" }).click();

  await expect(page).toHaveURL(/\/universes\/[0-9a-f-]+\/episodes\/new/, { timeout: 20_000 });

  // 5. Generate Ep 1
  await page.getByLabel("Target Duration (minutes)").fill("2");
  await page.getByRole("button", { name: "Generate Episode Draft" }).click();

  await expect(page.getByText("Episode Draft Ready for Review")).toBeVisible({ timeout: 35_000 });
  await page.getByRole("link", { name: /Open Episode Review Studio/i }).click();
  await expect(page).toHaveURL(/\/episodes\/[0-9a-f-]+\/review$/, { timeout: 20_000 });

  await expect(page.getByTestId("episode-status-badge")).toContainText("In Review");
  await expect(page.getByRole("heading", { name: "Echoes Across the Narrows" })).toBeVisible();

  // 6. Inspect 12-dimension quality scorecard
  await page.getByRole("tab", { name: "Quality & Continuity" }).click();
  await expect(page.getByText("12-Dimension Quality Scorecard")).toBeVisible();
  await expect(page.getByText("Overall 8.7 / 10")).toBeVisible();
  await expect(page.getByText(/Zero continuity blockers or warnings flagged/i)).toBeVisible();

  // 7. Review Memory Proposals -> Approve first, Reject second
  await page.getByRole("tab", { name: /Memory Proposals \(2\)/i }).click();
  const propCards = page.locator("article[data-testid^='proposal-card-']");
  await expect(propCards).toHaveCount(2);
  await propCards
    .nth(0)
    .getByRole("button", { name: /Approve/i })
    .click();
  await propCards
    .nth(1)
    .getByRole("button", { name: /Reject/i })
    .click();

  // 8. Publish Episode
  await page.getByRole("button", { name: "Approve & Publish Episode" }).click();
  await expect(page.getByTestId("episode-status-badge")).toContainText("Published", {
    timeout: 20_000,
  });

  // 9. Open Reader & Audio Player -> check unconfigured TTS notice & persist bookmark across reload
  await page.getByRole("link", { name: /Open Reader & Audio Player/i }).click();
  await expect(page).toHaveURL(/\/episodes\/[0-9a-f-]+$/, { timeout: 20_000 });
  await expect(
    page.getByText("Server TTS provider not configured (TTS_PROVIDER=none)"),
  ).toBeVisible();

  const scrubber = page.getByLabel("Position:", { exact: false });
  await scrubber.fill("35");
  await page.getByRole("button", { name: "Save Bookmark" }).click();
  await expect(page.getByTestId("saved-playback-badge")).toContainText("35s", { timeout: 10_000 });

  await page.reload();
  await expect(page.getByTestId("saved-playback-badge")).toContainText("35s", { timeout: 15_000 });
});
