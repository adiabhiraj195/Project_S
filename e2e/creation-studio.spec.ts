import { expect, test } from "@playwright/test";

test("full conversational Story Creation Studio lifecycle from idea spark to Universe, Arc, auto Episode 1, publish, reload persistence, and Story Director", async ({
  page,
}) => {
  const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const email = `e2e-studio-${uniqueSuffix}@storyengine.local`;

  // 1. Register creator
  await page.goto("/register");
  await page.getByLabel("Display Name").fill("Studio Creator");
  await page.getByLabel("Email Address").fill(email);
  await page.getByLabel("Password").fill("E2ESecurePass123!");
  await page.getByRole("button", { name: "Create Account" }).click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 20_000 });

  // Verify both conversational Studio and legacy manual link exist on Dashboard
  await expect(page.getByRole("link", { name: "+ Create Universe" })).toBeVisible();
  await page.getByRole("link", { name: "Story Creation Studio" }).click();
  await expect(page).toHaveURL(/\/studio$/, { timeout: 20_000 });

  // 2. Submit natural-language story spark directly in Studio launcher
  await page
    .getByLabel(/Start with your story spark/i)
    .fill(
      "Lighthouse keepers guard mist-veiled volcanic islands using brass acoustic beacons until an ancient sunken bell rings beneath Tower Four.",
    );
  await page.getByRole("button", { name: "Start Studio with Idea" }).click();
  await expect(page).toHaveURL(/\/studio\/[0-9a-f-]+$/, { timeout: 20_000 });

  // 3. Concept review appears
  await expect(
    page.getByRole("button", { name: "Approve Concept & Prepare Universe Brief" }),
  ).toBeVisible({
    timeout: 30_000,
  });

  // 4. Inline direct edit on Story Concept
  await page.getByRole("button", { name: "Edit Directly" }).click();
  await page.getByLabel("Title").fill("Tideglass Chronicle");
  await page.getByRole("button", { name: "Save Direct Edit" }).click();
  await expect(page.getByText("Rev 2")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("mixed", { exact: true })).toBeVisible();

  // 5. Chat revision feedback updates Concept without losing edited title
  await page
    .getByLabel("Message the Creative Director")
    .fill("Make the tone even darker and more suspenseful");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Rev 3")).toBeVisible({ timeout: 25_000 });
  await expect(page.getByRole("heading", { level: 2, name: /Tideglass Chronicle/i })).toBeVisible();

  // 6. Approve Concept -> Universe Creation Brief confirmation step (NO Universe built yet!)
  await page.getByRole("button", { name: "Approve Concept & Prepare Universe Brief" }).click();
  await expect(page.getByText("Are you ready for me to build this universe?").first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("button", { name: "Build this universe" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Approve World Foundation & Review Cast" }),
  ).toHaveCount(0);

  // 6b. Explicitly authorize Universe build -> Universe workflow runs -> World Foundation review appears
  await page.getByRole("button", { name: "Build this universe" }).click();
  await expect(
    page.getByRole("button", { name: "Approve World Foundation & Review Cast" }),
  ).toBeVisible({ timeout: 35_000 });

  // 7. Approve World Foundation -> Character review appears
  await page.getByRole("button", { name: "Approve World Foundation & Review Cast" }).click();
  await expect(page.getByRole("button", { name: "Approve Cast & Finalize Universe" })).toBeVisible({
    timeout: 20_000,
  });

  // 8. Approve Cast -> Final Universe review appears -> Approve Universe -> Story Arc builds
  await page.getByRole("button", { name: "Approve Cast & Finalize Universe" }).click();
  await expect(page.getByRole("button", { name: "Approve Universe & Generate Arc" })).toBeVisible({
    timeout: 20_000,
  });

  await page.getByRole("button", { name: "Approve Universe & Generate Arc" }).click();

  // 9. Arc & Roadmap review appears automatically
  await expect(page.getByRole("button", { name: "Approve Arc & Build Episode 1" })).toBeVisible({
    timeout: 35_000,
  });

  // 10. Approve Arc -> Format dialog asks before generating Episode 1 (Novel-style prose default)
  await page.getByRole("button", { name: "Approve Arc & Build Episode 1" }).click();
  await expect(
    page.getByRole("heading", { name: "Choose Episode Format for This Arc" }),
  ).toBeVisible();
  await expect(page.getByRole("radio", { name: /Novel-style prose/i })).toBeChecked();
  await page.getByRole("dialog").getByRole("button", { name: "Approve Arc & Build Episode 1" }).click();
  await expect(page.getByRole("button", { name: "Approve & Publish Episode" })).toBeVisible({
    timeout: 45_000,
  });

  // 11. Test Audio Playback button & verify Memory Proposals block is visible and unapproved by default
  await page.getByRole("button", { name: "Play Episode Audio" }).click();
  await expect(page.getByRole("button", { name: /Pause Audio/i })).toBeVisible();
  await page.getByRole("button", { name: /Pause Audio/i }).click();
  await expect(page.getByText(/Proposed Memory Updates/i)).toBeVisible();

  // 12. Approve & Publish Episode 1 -> Onboarding complete
  await page.getByRole("button", { name: "Approve & Publish Episode" }).click();
  await expect(page.getByText(/completed/i).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/are approved and published/i)).toBeVisible({ timeout: 30_000 });

  // 13. Refresh persistence
  await page.reload();
  await expect(page.getByText(/are approved and published/i)).toBeVisible({ timeout: 20_000 });

  // 14. Arrive at canonical Universe Home and verify Story Director entry
  await page.getByRole("link", { name: "Universe Home" }).click();
  await expect(page).toHaveURL(/\/universes\/[0-9a-f-]+$/, { timeout: 20_000 });
  await expect(page.getByTestId("universe-status-badge")).toContainText("Canonical Approved");
  await expect(page.getByRole("link", { name: "Story Director Chat" })).toBeVisible();
  await page.getByRole("link", { name: "Story Director Chat" }).click();
  await expect(page).toHaveURL(/\/studio\/[0-9a-f-]+$/, { timeout: 20_000 });
});
