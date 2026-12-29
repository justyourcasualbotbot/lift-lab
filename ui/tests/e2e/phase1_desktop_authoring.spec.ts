import { expect, type Page, test } from "@playwright/test";

/** Smallest control height of the UI guidelines: for a finger, and for a mouse. */
const MIN_TARGET_PX = { touch: 44, mouse: 34 } as const;

function minTargetPx(page: Page): Promise<number> {
  return page.evaluate(
    ({ touch, mouse }) =>
      window.innerWidth < 640 || window.matchMedia("(pointer: coarse)").matches ? touch : mouse,
    MIN_TARGET_PX,
  );
}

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

      // Exactly 32 seeded master exercises, counting any that a parallel test has archived.
      await page.getByTestId("registry-show-archived").check();
      const masterRows = page
        .locator('[data-testid^="exercise-row-"]')
        .filter({ hasNotText: "Custom" });
      await expect(masterRows).toHaveCount(32);

      // Filter by Quads muscle group and search for Barbell Back Squat.
      await page.getByTestId("muscle-filter-quads").click();
      await page.getByTestId("registry-search-input").fill("Back Squat");

      const squatCard = page.getByTestId("exercise-row-ex-barbell-back-squat");
      await expect(squatCard).toBeVisible();
      await expect(squatCard).toContainText("Barbell Back Squat");
      await expect(page.getByTestId("exercise-row-ex-barbell-bench-press")).toHaveCount(0);

      // The first exercise is open beside the list on the desktop, and closed on a phone.
      const setupToggle = page.getByTestId("equipment-toggle-ex-barbell-back-squat");
      const phone = (page.viewportSize()?.width ?? 1440) < 640;
      await expect(setupToggle).toHaveAttribute("aria-expanded", String(!phone));
      if (phone) {
        await expect(page.getByTestId("equipment-panel-ex-barbell-back-squat")).toHaveCount(0);
        await setupToggle.click();
      }

      // Append-only Master Registry invariant: Archive toggle present, ZERO Delete button.
      await expect(page.getByTestId("archive-toggle-ex-barbell-back-squat")).toHaveText("Archive");
      await expect(squatCard.getByRole("button", { name: /^delete$/i })).toHaveCount(0);

      // Save a default Equipment Setup Profile pessimistically.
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
      await expect(page.getByTestId("balance-sets-quads")).toHaveText("3.0");
      await expect(page.getByTestId("balance-row-glutes")).toBeVisible();
      await expect(page.getByTestId("balance-sets-glutes")).toHaveText("1.5");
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

    test("maintains zero console/page errors, zero horizontal overflow, and >= 44px touch targets across Light & Dark themes on /registry and /programs", async ({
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
            expect(primaryBtnBox.height).toBeGreaterThanOrEqual(await minTargetPx(page));
          }
        }
      }

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    });
  });

// -----------------------------------------------------------------------------
// Stage 1.4: authoring fixes. Every test makes its own data, so the tests can run
// in parallel and again against the same database.
// -----------------------------------------------------------------------------

/** A master exercise per project, so parallel projects never touch the same row. */
const ARCHIVE_TARGETS: Readonly<Record<string, string>> = {
  "desktop-chromium": "ex-farmers-carry",
  "mobile-chromium": "ex-standing-calf-raise",
};

/** Creates a one-slot program through the UI and opens it. Returns its path. */
async function createProgram(page: Page, name: string): Promise<string> {
  await page.goto("/programs", { waitUntil: "domcontentloaded" });
  await page.getByTestId("toggle-new-program-builder").click();
  await page.getByTestId("program-name-input").fill(name);
  await page.getByTestId("add-split-day-btn").click();
  await page.getByTestId("slot-muscle-select-0-0").selectOption("quads");
  await page.getByTestId("slot-exercise-select-0-0").selectOption("ex-barbell-back-squat");
  await page.getByTestId("save-program-btn").click();
  await expect(page.getByTestId("program-created-banner")).toContainText(name);
  await page.getByTestId("open-created-program-link").click();
  await expect(page.getByTestId("program-detail-view")).toBeVisible();
  return new URL(page.url()).pathname;
}

/** Saves an open program, which leads back to the programs page, and opens it again. */
async function save(page: Page): Promise<void> {
  await page.getByTestId("save-program-btn").click();
  await expect(page).toHaveURL(/\/programs$/);
  await expect(page.getByTestId("program-created-banner")).toBeInViewport();
  await page.getByTestId("open-created-program-link").click();
  await expect(page.getByTestId("program-detail-view")).toBeVisible();
}

/** Controls that are too small, too small to read, or a page that scrolls sideways. */
async function layoutProblems(page: Page): Promise<readonly string[]> {
  return page.evaluate(
    (minTarget) => {
      const problems: string[] = [];
      // The 16px rule is for phones and touch screens, where small text makes iOS zoom.
      const phone = window.innerWidth < 640 || window.matchMedia("(pointer: coarse)").matches;
      if (document.documentElement.scrollWidth > window.innerWidth) {
        problems.push(`overflow ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
      }
      const controls = document.querySelectorAll<HTMLElement>(
        'main button, main input, main select, [role="alertdialog"] button, [data-testid="program-builder-error"] a',
      );
      for (const control of controls) {
        const box = control.getBoundingClientRect();
        if (box.width === 0 || control.getAttribute("type") === "checkbox") {
          continue;
        }
        const label = control.dataset["testid"] ?? control.textContent?.trim().slice(0, 40) ?? "";
        if (Math.round(box.height) < minTarget) {
          problems.push(`${control.tagName} ${label} is ${box.height}px high`);
        }
        if (
          phone &&
          control.matches("input, select") &&
          Number.parseFloat(getComputedStyle(control).fontSize) < 16
        ) {
          problems.push(`${control.tagName} ${label} has text under 16px`);
        }
      }
      return problems;
    },
    await minTargetPx(page),
  );
}

test.describe("Stage 1.4 authoring fixes", () => {
  test("archives and restores a master exercise and a custom exercise", async ({
    page,
  }, testInfo) => {
    const masterId = ARCHIVE_TARGETS[testInfo.project.name] ?? "ex-farmers-carry";
    const customName = `Archive Me ${makeRunTag(testInfo.project.name)}`;

    await page.goto("/registry", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("registry-list")).toBeVisible();
    await page.getByTestId("toggle-custom-exercise-form").click();
    await page.getByTestId("custom-exercise-name-input").fill(customName);
    await page.getByTestId("custom-exercise-primary-muscle-select").selectOption("abs");
    await page.getByTestId("custom-exercise-submit").click();
    await expect(page.getByTestId("custom-exercise-form")).toHaveCount(0);

    await page.getByTestId("registry-show-archived").check();
    const master = page.getByTestId(`archive-toggle-${masterId}`);
    const masterRow = page.getByTestId(`equipment-toggle-${masterId}`);
    await masterRow.click();
    await expect(master).toBeVisible();
    // Left archived by an interrupted run.
    if ((await master.textContent()) === "Restore") {
      await master.click();
    }
    await expect(master).toHaveText("Archive");
    const customItem = page
      .locator('[data-testid^="exercise-row-"]')
      .filter({ hasText: customName });
    const custom = customItem.locator('[data-testid^="archive-toggle-"]');
    const customRow = customItem.locator('[data-testid^="equipment-toggle-"]');
    const both = [
      { row: masterRow, toggle: master },
      { row: customRow, toggle: custom },
    ];

    for (const { row, toggle } of both) {
      // One exercise is open at a time.
      if ((await toggle.count()) === 0) {
        await row.click();
      }
      await toggle.click();
      await expect(toggle).toHaveText("Restore");
    }
    await page.reload({ waitUntil: "domcontentloaded" });
    // Archived rows are hidden until asked for.
    await expect(page.getByTestId("registry-list")).toBeVisible();
    await expect(masterRow).toHaveCount(0);
    await page.getByTestId("registry-show-archived").check();
    for (const { row, toggle } of both) {
      await row.click();
      await expect(toggle).toHaveText("Restore");
      await toggle.click();
      await expect(toggle).toHaveText("Archive");
    }
    await page.reload({ waitUntil: "domcontentloaded" });
    await masterRow.click();
    await expect(master).toHaveText("Archive");
  });

  test("never overwrites a change made in another tab", async ({ page, context }, testInfo) => {
    const name = `Two Tabs ${makeRunTag(testInfo.project.name)}`;
    const path = await createProgram(page, name);
    const other = await context.newPage();
    await other.goto(path, { waitUntil: "domcontentloaded" });
    await expect(other.getByTestId("program-detail-view")).toBeVisible();

    await page.getByTestId("program-name-input").fill(`${name} from tab one`);
    await save(page);

    await other.getByTestId("program-name-input").fill(`${name} from tab two`);
    await other.getByTestId("save-program-btn").click();
    await expect(other.getByTestId("version-conflict-panel")).toContainText(
      "changed somewhere else",
    );
    await expect(other.getByTestId("program-name-input")).toHaveValue(`${name} from tab two`);

    await other.getByTestId("load-latest-btn").click();
    await other.getByTestId("discard-cancel-btn").click();
    await expect(other.getByTestId("program-name-input")).toHaveValue(`${name} from tab two`);
    await other.getByTestId("load-latest-btn").click();
    await other.getByTestId("discard-confirm-btn").click();
    await expect(other.getByTestId("program-name-input")).toHaveValue(`${name} from tab one`);

    await other.getByTestId("program-name-input").fill(`${name} merged`);
    await save(other);
  });

  test("archives, restores and deletes a program", async ({ page }, testInfo) => {
    const name = `Retire ${makeRunTag(testInfo.project.name)}`;
    const path = await createProgram(page, name);
    const id = path.split("/").at(-1) ?? "";
    await page.goto("/programs", { waitUntil: "domcontentloaded" });
    const card = page.getByTestId(`program-card-${id}`);
    const archive = page.getByTestId(`archive-program-${id}`);

    await archive.click();
    await expect(page.getByTestId("program-action-notice")).toContainText(`Archived: ${name}`);
    await expect(card).toHaveCount(0);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(card).toHaveCount(0);
    await page.getByTestId("programs-show-archived").check();
    await expect(archive).toHaveText("Restore");
    await archive.click();
    await expect(archive).toHaveText("Archive");
    await archive.click();
    await expect(archive).toHaveText("Restore");
    expect(await layoutProblems(page)).toEqual([]);

    await page.getByTestId(`delete-program-${id}`).click();
    await page.getByTestId("discard-confirm-btn").click();
    await expect(page.getByTestId("program-action-notice")).toContainText(`Deleted: ${name}`);
    await expect(card).toHaveCount(0);
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("program-detail-not-found")).toBeVisible();
  });

  test("runs a full mesocycle into cycle 2", async ({ page }, testInfo) => {
    await createProgram(page, `Loop ${makeRunTag(testInfo.project.name)}`);
    const advance = page.getByTestId("advance-mesocycle-phase-btn");
    const phase = page.getByTestId("mesocycle-current-phase");

    for (const next of ["Intense", "Deload", "Benchmark"]) {
      await advance.click();
      await expect(phase).toHaveText(`Phase: ${next}`);
    }
    await advance.click();
    await expect(page.getByTestId("program-saved-banner")).toContainText(
      "Cycle 1 finished. Cycle 2 started in the Initial phase.",
    );

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("mesocycle-cycle-number")).toHaveText("Cycle 2");
    await expect(phase).toHaveText("Phase: Initial");
    await expect(page.getByTestId("mesocycle-cycle-1")).toContainText(" to ");
    await expect(page.getByTestId("mesocycle-cycle-2")).toContainText("Current");
    // The new cycle can be edited and saved.
    await page.getByTestId("meso-intense-weeks").fill("5");
    await save(page);
  });

  test("keeps typed numbers, 'No setup profile', supersets and lb entry after saving", async ({
    page,
  }, testInfo) => {
    const tag = makeRunTag(testInfo.project.name);
    const exerciseName = `Own Squat ${tag}`;

    // An exercise of our own with a default profile.
    await page.goto("/registry", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("registry-list")).toBeVisible();
    await page.getByTestId("toggle-custom-exercise-form").click();
    await page.getByTestId("custom-exercise-name-input").fill(exerciseName);
    await page.getByTestId("custom-exercise-primary-muscle-select").selectOption("quads");
    await page.getByTestId("custom-exercise-submit").click();
    await expect(page.getByTestId("custom-exercise-form")).toHaveCount(0);
    await page.getByTestId("registry-search-input").fill(exerciseName);
    await page.locator('[data-testid^="equipment-toggle-"]').click();
    await page.locator('[data-testid^="profile-name-input-"]').fill("Rack");
    await page.locator('[data-testid^="save-profile-btn-"]').click();
    await expect(page.locator('[data-testid^="default-profile-chip-"]')).toContainText(
      "Default: Rack",
    );

    await page.goto("/programs", { waitUntil: "domcontentloaded" });
    await page.getByTestId("toggle-new-program-builder").click();
    await page.getByTestId("program-name-input").fill(`Fixes ${tag}`);
    await page.getByTestId("add-split-day-btn").click();
    await page.getByTestId("slot-muscle-select-0-0").selectOption("quads");
    await page.getByTestId("slot-exercise-select-0-0").selectOption({ label: exerciseName });
    await expect(page.getByTestId("slot-setup-chip-0-0")).toContainText("Rack");
    await page.getByTestId("slot-setup-toggle-0-0").click();
    await page.getByTestId("slot-profile-select-0-0").selectOption("");

    const weeks = page.getByTestId("meso-intense-weeks");
    await weeks.press("ControlOrMeta+a");
    await weeks.pressSequentially("9");
    await expect(weeks).toHaveValue("9");
    const minReps = page.getByTestId("slot-min-reps-0-0");
    await minReps.press("End");
    await minReps.press("Backspace");
    await minReps.pressSequentially("8");
    await expect(minReps).toHaveValue("8");
    await expect(page.getByTestId("slot-max-reps-0-0")).toHaveValue("10");

    await page.getByTestId("unit-toggle").click();
    await page.getByTestId("slot-starting-weight-0-0").fill("225");

    // A lone superset blocks saving until a neighbour joins it.
    await page.getByTestId("slot-structural-select-0-0").selectOption("superset");
    await page.getByTestId("save-program-btn").click();
    await expect(page.getByTestId("slot-superset-group-0-0")).toBeFocused();
    await page.getByTestId("add-slot-btn-0").click();
    await page.getByTestId("slot-muscle-select-0-1").selectOption("quads");
    await page.getByTestId("slot-exercise-select-0-1").selectOption("ex-barbell-back-squat");
    await page.getByTestId("slot-structural-select-0-1").selectOption("superset");
    await expect(page.getByTestId("slot-superset-badge-0-1")).toContainText("Paired (2)");

    await page.getByTestId("save-program-btn").click();
    await page.getByTestId("open-created-program-link").click();
    await expect(page.getByTestId("program-detail-view")).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });

    await expect(page.getByTestId("slot-setup-chip-0-0")).toContainText("No setup profile");
    await expect(page.getByTestId("meso-intense-weeks")).toHaveValue("9");
    await expect(page.getByTestId("slot-min-reps-0-0")).toHaveValue("8");
    await expect(page.getByTestId("slot-starting-weight-0-0")).toHaveValue("225");
    await page.getByTestId("unit-toggle").click();
    await expect(page.getByTestId("slot-starting-weight-0-0")).toHaveValue("102.058");
    // Changing the unit is not a change to the program.
    await expect(page.getByTestId("advance-mesocycle-phase-btn")).toBeEnabled();

    // The order inside the superset is picked, and kept by a save.
    await expect(page.getByTestId("slot-number-0-1")).toHaveText("#1.2");
    const order = page.getByTestId("slot-superset-order-0-0");
    await order.focus();
    await order.selectOption({ label: "1.2" });
    // The dropdown moves down with its exercise and keeps the keyboard focus.
    await expect(page.getByTestId("slot-superset-order-0-1")).toBeFocused();
    await expect(page.getByTestId("slot-exercise-select-0-0")).toHaveValue("ex-barbell-back-squat");
    expect(await layoutProblems(page)).toEqual([]);
    await save(page);
    await expect(page.getByTestId("slot-exercise-select-0-0")).toHaveValue("ex-barbell-back-squat");
    await expect(page.getByTestId("slot-superset-badge-0-0")).toContainText("Paired (2)");
  });

  test("asks before a link, Back or reload drops unsaved changes", async ({ page }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("shell-dashboard")).toBeVisible();
    const registryLink = page.locator('nav a[href="/registry"]:visible');
    await page.locator('nav a[href="/programs"]:visible').click();
    await page.getByTestId("toggle-new-program-builder").click();
    const name = page.getByTestId("program-name-input");
    await name.fill("Not saved yet");

    await registryLink.click();
    await expect(page.getByTestId("discard-dialog")).toBeVisible();
    await expect(page.getByTestId("discard-cancel-btn")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("discard-dialog")).toHaveCount(0);
    await expect(name).toHaveValue("Not saved yet");

    await page.evaluate(() => window.history.back());
    await page.getByTestId("discard-cancel-btn").click();
    await expect(page).toHaveURL(/\/programs\/new$/);
    await expect(name).toHaveValue("Not saved yet");

    const warning = page.waitForEvent("dialog");
    await page.evaluate(() => {
      window.setTimeout(() => window.location.reload(), 0);
    });
    const dialog = await warning;
    expect(dialog.type()).toBe("beforeunload");
    await dialog.dismiss();
    await expect(name).toHaveValue("Not saved yet");

    await registryLink.click();
    await page.getByTestId("discard-confirm-btn").click();
    await expect(page.getByTestId("registry-view")).toBeVisible();
    // Nothing left to lose: a reload asks nothing.
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("registry-view")).toBeVisible();
  });

  test("asks before replacing a setup profile saved in another tab", async ({
    page,
    context,
  }, testInfo) => {
    const exerciseName = `Two Racks ${makeRunTag(testInfo.project.name)}`;
    await page.goto("/registry", { waitUntil: "domcontentloaded" });
    await page.getByTestId("toggle-custom-exercise-form").click();
    await page.getByTestId("custom-exercise-name-input").fill(exerciseName);
    await page.getByTestId("custom-exercise-primary-muscle-select").selectOption("quads");
    await page.getByTestId("custom-exercise-submit").click();
    await expect(page.getByTestId("custom-exercise-form")).toHaveCount(0);

    const name = (tab: Page) => tab.locator('[data-testid^="profile-name-input-"]');
    const saveProfile = (tab: Page) => tab.locator('[data-testid^="save-profile-btn-"]').click();
    const chip = (tab: Page) => tab.locator('[data-testid^="default-profile-chip-"]');
    const openRow = async (tab: Page): Promise<void> => {
      await tab.getByTestId("registry-search-input").fill(exerciseName);
      await tab.locator('[data-testid^="equipment-toggle-"]').click();
    };
    await openRow(page);
    await name(page).fill("Rack");
    await saveProfile(page);
    await expect(chip(page)).toContainText("Default: Rack");

    const other = await context.newPage();
    await other.goto("/registry", { waitUntil: "domcontentloaded" });
    await openRow(other);
    for (const tab of [page, other]) {
      await tab.locator('[data-testid^="edit-profile-btn-"]').click();
      await expect(name(tab)).toHaveValue("Rack");
    }
    await name(page).fill("Rack 1");
    await saveProfile(page);
    await expect(chip(page)).toContainText("Default: Rack 1");

    await name(other).fill("Rack 2");
    await saveProfile(other);
    await expect(other.getByTestId("discard-dialog")).toContainText('saved as "Rack 1"');
    await other.getByTestId("discard-cancel-btn").click();
    await expect(chip(other)).toContainText("Default: Rack 1");
    await saveProfile(other);
    await other.getByTestId("discard-confirm-btn").click();
    await expect(chip(other)).toContainText("Default: Rack 2");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId("registry-search-input").fill(exerciseName);
    await expect(chip(page)).toContainText("Default: Rack 2");
  });

  test("shows one border on a wrong field, clear buttons, and actions on the right", async ({
    page,
  }, testInfo) => {
    await createProgram(page, `Looks ${makeRunTag(testInfo.project.name)}`);
    const color = (token: string) =>
      page.evaluate((name) => {
        const probe = document.createElement("span");
        probe.style.color = `var(${name})`;
        document.body.append(probe);
        const value = getComputedStyle(probe).color;
        probe.remove();
        return value;
      }, token);

    const sets = page.getByTestId("slot-target-sets-0-0");
    await sets.fill("25");
    await sets.press("Enter");
    await expect(sets).not.toBeFocused();
    await expect(page).toHaveURL(/\/programs\/prog-/);
    await expect(sets).toHaveCSS("border-top-color", await color("--danger"));
    await sets.click();
    await expect(sets).toHaveCSS("border-top-color", await color("--focus-ring"));
    await expect(sets).toHaveCSS("outline-color", "rgba(0, 0, 0, 0)");
    await expect(sets).toHaveAccessibleDescription(/whole number from 1 to 20/);
    await sets.press("Tab");
    await expect(sets).toHaveCSS("border-top-color", await color("--danger"));

    await expect(page.getByTestId("slot-setup-toggle-0-0")).toHaveCSS("cursor", "pointer");
    const advance = page.getByTestId("advance-mesocycle-phase-btn");
    await expect(advance).toBeDisabled();
    await expect(advance).toHaveCSS("cursor", "not-allowed");
    await expect(advance).toHaveCSS("opacity", "1");
    await expect(page.getByTestId("slot-structural-select-0-0")).toHaveCSS("cursor", "pointer");
    const shades = new Set<string>();
    for (let theme = 0; theme < 2; theme += 1) {
      const shade = await color("--disabled-bg");
      await expect(advance).toHaveCSS("background-color", shade);
      shades.add(shade);
      await page.getByTestId("theme-toggle").click();
    }
    expect(shades.size).toBe(2);

    await page.setViewportSize({ width: 360, height: 740 });
    const saveBox = await page.getByTestId("save-program-btn").boundingBox();
    expect((saveBox?.x ?? 0) + (saveBox?.width ?? 0)).toBeGreaterThan(300);
  });

  test("shows the registry and programs as cached when offline", async ({
    page,
    context,
  }, testInfo) => {
    const name = `Offline ${makeRunTag(testInfo.project.name)}`;
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await expect
      .poll(async () => page.evaluate(() => navigator.serviceWorker.controller !== null))
      .toBe(true);

    const path = await createProgram(page, name);
    await page.goto("/registry", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("registry-source-badge")).toContainText("Live Catalog");
    await page.goto("/programs", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("programs-source-badge")).toContainText("Live Programs");
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("program-detail-view")).toBeVisible();

    await context.setOffline(true);
    await page.goto("/registry", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("registry-source-badge")).toContainText("Cached Snapshot");
    await page.goto("/programs", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("programs-source-badge")).toContainText("Cached Snapshot");
    await expect(page.getByTestId("programs-list")).toContainText(name);
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("detail-cached-badge")).toBeVisible();
    await expect(page.getByTestId("builder-catalog-cached")).toBeVisible();
    await expect(page.getByTestId("save-program-btn")).toBeDisabled();
    await expect(page.getByTestId("save-program-btn")).toHaveAccessibleDescription(
      /You cannot save a saved copy/,
    );
    await expect(page.getByTestId("advance-mesocycle-phase-btn")).toBeDisabled();
    const retryBox = await page.getByTestId("reload-program-btn").boundingBox();
    const viewport = page.viewportSize();
    expect((retryBox?.x ?? 0) + (retryBox?.width ?? 0)).toBeGreaterThan((viewport?.width ?? 0) / 2);
    await page.getByTestId("reload-program-btn").click();
    await expect(page.getByTestId("reload-program-failed")).toBeVisible();

    await expect(page.getByTestId("connection-status-badge")).toHaveText("Offline • No network");

    // Back online, the live program replaces the saved copy without a click.
    await context.setOffline(false);
    await expect(page.getByTestId("detail-cached-badge")).toHaveCount(0);
    await expect(page.getByTestId("builder-catalog-cached")).toHaveCount(0);
    await expect(page.getByTestId("connection-status-badge")).toContainText("Online");
    await expect(page.getByTestId("save-program-btn")).toBeEnabled();
  });

  test("fits a 360px phone in both themes", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await createProgram(page, `Narrow ${makeRunTag(testInfo.project.name)}`);
    await page.getByTestId("slot-add-warmup-0-0").click();
    await page.getByTestId("slot-setup-toggle-0-0").click();
    await page.getByTestId("slot-structural-select-0-0").selectOption("superset");
    await page.getByTestId("program-name-input").fill("");
    await page.getByTestId("save-program-btn").click();
    await expect(page.getByTestId("program-builder-error")).toBeVisible();

    for (const theme of ["dark", "light"] as const) {
      const current = await page.evaluate(() => document.documentElement.dataset["theme"]);
      if (current !== theme) {
        await page.getByTestId("theme-toggle").click();
      }
      expect(await layoutProblems(page), `builder, ${theme}`).toEqual([]);
    }
    await page.getByTestId("back-to-programs-link").click();
    await expect(page.getByTestId("discard-dialog")).toBeVisible();
    expect(await layoutProblems(page), "dialog").toEqual([]);
    await page.getByTestId("discard-confirm-btn").click();

    await page.goto("/registry", { waitUntil: "domcontentloaded" });
    await page.getByTestId("registry-search-input").fill("Barbell Back Squat");
    await page.getByTestId("equipment-toggle-ex-barbell-back-squat").click();
    await expect(page.getByTestId("equipment-panel-ex-barbell-back-squat")).toBeVisible();
    expect(await layoutProblems(page), "registry").toEqual([]);
  });
});

test.describe("Stage 1.4 rejected saves and a lost server", () => {
  // Routed requests are only seen reliably without a service worker.
  test.use({ serviceWorkers: "block" });

  test("says offline while the server cannot be reached, then recovers alone", async ({ page }) => {
    const toServer = /\/(health|api)(\/|$)/;
    await page.goto("/programs", { waitUntil: "domcontentloaded" });
    const badge = page.getByTestId("connection-status-badge");
    const source = page.getByTestId("programs-source-badge");
    await expect(source).toContainText("Live Programs");
    await expect(badge).toContainText("Online");

    // The device keeps its network: only the server is out of reach.
    await page.route(toServer, (route) => route.abort("connectionfailed"));
    await page.getByTestId("programs-refresh-btn").click();
    await expect(source).toContainText("Cached Snapshot");
    await expect(badge).toHaveText("Offline • Not connected to server");
    expect(await page.evaluate(() => navigator.onLine)).toBe(true);
    expect(await layoutProblems(page)).toEqual([]);

    await page.unroute(toServer);
    await expect(badge).toContainText("Online");
    await expect(source).toContainText("Live Programs");
  });

  test("keeps the draft and points at the field when a save is rejected", async ({
    page,
  }, testInfo) => {
    const name = `Rejected ${makeRunTag(testInfo.project.name)}`;
    await createProgram(page, name);

    // Rejected in the browser: an empty name never reaches the server.
    await page.getByTestId("program-name-input").fill("");
    await page.getByTestId("save-program-btn").click();
    await expect(page.getByTestId("program-name-input")).toBeFocused();
    await expect(page.getByTestId("program-builder-error")).toContainText("Enter a program name.");
    await page.getByTestId("program-name-input").fill(`${name} v2`);

    // Rejected by the server: the error lands on its field.
    await page.route("**/api/v1/programs", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            status: 422,
            contentType: "application/json",
            body: JSON.stringify({
              message: "target_sets must be within [1, 20]",
              field_errors: [
                {
                  field_path: "program.split_days[0].slots[0].target_sets",
                  code: "invalid_field",
                  message: "The server refused this value.",
                },
              ],
            }),
          })
        : route.fallback(),
    );
    await page.getByTestId("save-program-btn").click();
    const sets = page.getByTestId("slot-target-sets-0-0");
    await expect(sets).toHaveAttribute("aria-invalid", "true");
    await expect(sets).toBeFocused();
    await expect(sets).toHaveAccessibleDescription(/The server refused this value\./);
    await expect(page.getByTestId("program-name-input")).toHaveValue(`${name} v2`);
    expect(await layoutProblems(page)).toEqual([]);

    await page.unroute("**/api/v1/programs");
    await sets.fill("4");
    await save(page);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("slot-target-sets-0-0")).toHaveValue("4");
  });
});
