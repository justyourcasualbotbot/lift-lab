import { expect, test } from "@playwright/test";

const MIN_TOUCH_TARGET_PX = 44;

function makeRunTag(projectName: string): string {
  const randomSuffix = Math.random().toString(36).slice(2, 7);
  return `${projectName.replace(/[^a-z0-9]/gi, "")}-${Date.now().toString(36)}-${randomSuffix}`;
}

test.describe
  .serial("Phase 1 desktop authoring: /registry & /programs E2E", () => {
    test("loads seeded 14 muscle groups & 32 master exercises, enforces append-only master archive, saves collapsed equipment profile & custom exercise across reload", async ({
      page,
    }, testInfo) => {
      const runTag = makeRunTag(testInfo.project.name);
      const profileName = `Home Rack ${runTag}`;
      const customExerciseName = `Single-Arm Lat Pulldown ${runTag}`;

      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      page.on("console", (msg) => {
        if (msg.type() === "error") {
          consoleErrors.push(msg.text());
        }
      });
      page.on("pageerror", (error) => {
        pageErrors.push(error.message);
      });

      await page.goto("/registry", { waitUntil: "domcontentloaded" });
      await expect(page.getByTestId("registry-view")).toBeVisible();
      await expect(page.getByTestId("registry-list")).toBeVisible();
      await expect(page.getByTestId("registry-source-badge")).toContainText("Live Catalog");

      // 14 seeded muscle groups + 1 "All" filter pill = 15 filter buttons.
      await expect(page.getByTestId("registry-muscle-filters").locator("button")).toHaveCount(15);

      // Exactly 32 seeded master exercises (independent of any custom exercises added in parallel).
      const masterBadges = page
        .locator('[data-testid^="exercise-tier-badge-"]')
        .filter({ hasText: /^Master$/ });
      await expect(masterBadges).toHaveCount(32);

      // Filter by Quads muscle group and search for Barbell Back Squat.
      await page.getByTestId("muscle-filter-quads").click();
      await page.getByTestId("registry-search-input").fill("Back Squat");

      const squatCard = page.getByTestId("exercise-row-ex-barbell-back-squat");
      await expect(squatCard).toBeVisible();
      await expect(squatCard).toContainText("Barbell Back Squat");
      await expect(page.getByTestId("exercise-row-ex-barbell-bench-press")).toHaveCount(0);

      // Append-only Master Registry invariant: Archive toggle present, ZERO Delete button.
      await expect(page.getByTestId("archive-toggle-ex-barbell-back-squat")).toHaveText("Archive");
      await expect(squatCard.getByRole("button", { name: /^delete$/i })).toHaveCount(0);

      // Equipment Setup Profile starts collapsed behind the exercise name.
      const setupToggle = page.getByTestId("equipment-toggle-ex-barbell-back-squat");
      await expect(setupToggle).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByTestId("equipment-panel-ex-barbell-back-squat")).toHaveCount(0);

      // Expand and save a default Equipment Setup Profile pessimistically.
      await setupToggle.click();
      await expect(setupToggle).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByTestId("equipment-panel-ex-barbell-back-squat")).toBeVisible();

      await page.getByTestId("profile-name-input-ex-barbell-back-squat").fill(profileName);
      await page.getByTestId("profile-increment-input-ex-barbell-back-squat").fill("2.5");
      await page.getByTestId("profile-jhook-input-ex-barbell-back-squat").fill("Hole 12");
      await page.getByTestId("profile-safety-input-ex-barbell-back-squat").fill("Hole 6");

      const defaultCheckbox = page.getByTestId("profile-default-checkbox-ex-barbell-back-squat");
      if (!(await defaultCheckbox.isChecked())) {
        await defaultCheckbox.check();
      }

      await page.getByTestId("save-profile-btn-ex-barbell-back-squat").click();
      await expect(page.getByTestId("equipment-panel-ex-barbell-back-squat")).toContainText(
        profileName,
      );
      await expect(page.getByTestId("equipment-panel-ex-barbell-back-squat")).toContainText(
        "Hole 12",
      );

      // Create a user-scoped custom exercise pessimistically.
      await page.getByTestId("toggle-custom-exercise-form").click();
      await expect(page.getByTestId("custom-exercise-form")).toBeVisible();
      await page.getByTestId("custom-exercise-name-input").fill(customExerciseName);
      await page.getByTestId("custom-exercise-primary-muscle-select").selectOption("lats");
      await page.getByTestId("custom-secondary-checkbox-biceps").check();
      await page.getByTestId("custom-exercise-submit").click();
      await expect(page.getByTestId("custom-exercise-form")).toHaveCount(0);

      // Reload page and confirm both the default equipment setup profile and custom exercise persisted in SQLite.
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByTestId("registry-list")).toBeVisible();

      await page.getByTestId("registry-search-input").fill(customExerciseName);
      await expect(page.getByTestId("registry-list")).toContainText(customExerciseName);
      await expect(page.getByTestId("registry-list")).toContainText("Custom");

      await page.getByTestId("registry-search-input").fill("Barbell Back Squat");
      await expect(page.getByTestId("default-profile-chip-ex-barbell-back-squat")).toContainText(
        "Default:",
      );
      await page.getByTestId("equipment-toggle-ex-barbell-back-squat").click();
      await expect(page.getByTestId("equipment-panel-ex-barbell-back-squat")).toContainText(
        profileName,
      );

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    });

    test("authors a program with muscle-group-first picker, auto-populated collapsed setup profile, blank startingWeightKg, live balance preview, SQLite reload persistence, and Initial -> Intense mesocycle advance", async ({
      page,
    }, testInfo) => {
      const runTag = makeRunTag(testInfo.project.name);
      const programName = `Phase 1 Block ${runTag}`;
      const programGoal = `Build quad volume & benchmark squat (${runTag})`;

      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      page.on("console", (msg) => {
        if (msg.type() === "error") {
          consoleErrors.push(msg.text());
        }
      });
      page.on("pageerror", (error) => {
        pageErrors.push(error.message);
      });

      await page.goto("/programs", { waitUntil: "domcontentloaded" });
      await expect(page.getByTestId("programs-view")).toBeVisible();

      // Open "+ New Program" builder.
      await page.getByTestId("toggle-new-program-builder").click();
      await expect(page.getByTestId("program-builder")).toBeVisible();

      await page.getByTestId("program-name-input").fill(programName);
      await page.getByTestId("program-goal-input").fill(programGoal);

      // Add a Split Day.
      await page.getByTestId("add-split-day-btn").click();
      await expect(page.getByTestId("split-day-card-0")).toBeVisible();
      await page.getByTestId("split-day-name-0").fill(`Lower A ${runTag}`);

      // Muscle-Group-First picker: choose Quads -> select Barbell Back Squat.
      await page.getByTestId("slot-muscle-select-0-0").selectOption("quads");
      await page.getByTestId("slot-exercise-select-0-0").selectOption("ex-barbell-back-squat");

      // Verify default EquipmentSetupProfile auto-populated and stays collapsed behind exercise name.
      const slotSetupToggle = page.getByTestId("slot-setup-toggle-0-0");
      await expect(slotSetupToggle).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByTestId("slot-setup-chip-0-0")).toContainText("Setup:");
      await expect(page.getByTestId("slot-setup-chip-0-0")).toContainText("Default");
      await expect(page.getByTestId("slot-setup-panel-0-0")).toHaveCount(0);

      // Confirm startingWeightKg stays blank (strictly optional).
      await expect(page.getByTestId("slot-starting-weight-0-0")).toHaveValue("");

      // Enable Benchmark toggle on eligible Standard + None slot.
      const benchmarkCheckbox = page.getByTestId("slot-benchmark-checkbox-0-0");
      await expect(benchmarkCheckbox).toBeEnabled();
      await benchmarkCheckbox.check();
      await expect(benchmarkCheckbox).toBeChecked();

      // Verify Live MuscleBalanceStrip updates with Quads (3.0 eff. sets) & Glutes (1.5 eff. sets) and receives Server Preview.
      const balanceStrip = page.getByTestId("muscle-balance-strip");
      await expect(balanceStrip).toBeVisible();
      await expect(page.getByTestId("balance-row-quads")).toBeVisible();
      await expect(page.getByTestId("balance-sets-quads")).toHaveText("3.0 eff. sets");
      await expect(page.getByTestId("balance-row-glutes")).toBeVisible();
      await expect(page.getByTestId("balance-sets-glutes")).toHaveText("1.5 eff. sets");
      await expect(page.getByTestId("balance-source-badge")).toContainText("Server Preview");

      // Save pessimistically to live C++23 server.
      await page.getByTestId("save-program-btn").click();
      await expect(page.getByTestId("program-created-banner")).toBeVisible();
      await expect(page.getByTestId("program-created-banner")).toContainText(programName);

      // Navigate to /programs/$programId and reload to prove SQLite persistence.
      await page.getByTestId("open-created-program-link").click();
      await expect(page).toHaveURL(/\/programs\/prog-/);
      await expect(page.getByTestId("program-detail-view")).toBeVisible();
      await expect(page.getByTestId("program-name-input")).toHaveValue(programName);

      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByTestId("program-detail-view")).toBeVisible();
      await expect(page.getByTestId("program-name-input")).toHaveValue(programName);
      await expect(page.getByTestId("program-goal-input")).toHaveValue(programGoal);
      await expect(page.getByTestId("slot-starting-weight-0-0")).toHaveValue("");
      await expect(page.getByTestId("slot-benchmark-checkbox-0-0")).toBeChecked();
      await expect(page.getByTestId("slot-setup-chip-0-0")).toContainText("Setup:");
      await expect(page.getByTestId("mesocycle-current-phase")).toContainText("Phase: Initial");

      // Advance mesocycle phase pessimistically: Initial -> Intense.
      const advanceBtn = page.getByTestId("advance-mesocycle-phase-btn");
      await expect(advanceBtn).toContainText("Advance to Intense");
      await advanceBtn.click();

      await expect(page.getByTestId("mesocycle-current-phase")).toContainText("Phase: Intense");
      await expect(advanceBtn).toContainText("Advance to Deload");

      // Reload once more to verify Intense phase persisted in SQLite.
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByTestId("mesocycle-current-phase")).toContainText("Phase: Intense");

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    });

    test("maintains zero console/page errors, zero horizontal overflow, and >= 44px targets across Light & Dark themes on /registry and /programs", async ({
      page,
    }) => {
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      page.on("console", (msg) => {
        if (msg.type() === "error") {
          consoleErrors.push(msg.text());
        }
      });
      page.on("pageerror", (error) => {
        pageErrors.push(error.message);
      });

      const routesToCheck = [
        {
          path: "/registry",
          rootTestId: "registry-view",
          primaryBtnTestId: "toggle-custom-exercise-form",
        },
        {
          path: "/programs",
          rootTestId: "programs-view",
          primaryBtnTestId: "toggle-new-program-builder",
        },
      ] as const;

      for (const route of routesToCheck) {
        await page.goto(route.path, { waitUntil: "domcontentloaded" });
        await expect(page.getByTestId(route.rootTestId)).toBeVisible();

        for (const expectedTheme of ["dark", "light"] as const) {
          const currentTheme = await page.evaluate(() => document.documentElement.dataset["theme"]);
          if (currentTheme !== expectedTheme) {
            await page.getByTestId("theme-toggle").click();
          }
          await expect
            .poll(async () => page.evaluate(() => document.documentElement.dataset["theme"]))
            .toBe(expectedTheme);

          const overflow = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }));
          expect(
            overflow.scrollWidth,
            `${route.path} in ${expectedTheme} theme must not overflow horizontally`,
          ).toBeLessThanOrEqual(overflow.innerWidth);

          const primaryBtnBox = await page.getByTestId(route.primaryBtnTestId).boundingBox();
          expect(primaryBtnBox).not.toBeNull();
          if (primaryBtnBox !== null) {
            expect(primaryBtnBox.height).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_PX);
          }
        }
      }

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    });
  });
