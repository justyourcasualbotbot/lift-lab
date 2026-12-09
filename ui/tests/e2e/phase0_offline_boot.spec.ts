import { expect, test } from "@playwright/test";

const OFFLINE_BOOT_BUDGET_MS = 1500;
const MIN_TOUCH_TARGET_PX = 44;

test.describe("Phase 0 offline PWA shell", () => {
  test("boots online, activates Service Worker, persists Dexie v1 prefs, and reloads cleanly in Airplane Mode (< 1500 ms)", async ({
    page,
    context,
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

    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("shell-dashboard")).toBeVisible();
    await expect(page.getByTestId("config-error-banner")).toHaveCount(0);
    await expect(page.getByTestId("runtime-config-card")).toContainText("v1");
    await expect(page.getByTestId("pwa-readiness-card")).toContainText("lift-lab-shell-v1");

    // Wait for custom Service Worker to install, activate, and claim this page.
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await expect
      .poll(async () => {
        return page.evaluate(() => navigator.serviceWorker.controller !== null);
      })
      .toBe(true);
    await expect(page.getByTestId("sw-status-value")).toHaveText("ready");

    // Toggle theme (dark -> light) and weight unit (kg -> lb) and confirm Dexie v1 persistence.
    await page.getByTestId("theme-toggle").click();
    await page.getByTestId("unit-toggle").click();

    await expect
      .poll(async () => page.evaluate(() => document.documentElement.dataset["theme"]))
      .toBe("light");
    await expect(page.getByTestId("unit-toggle")).toHaveText("lb");
    await expect(page.getByTestId("persisted-preferences-value")).toHaveText("light / lb");

    // Ensure Dexie v1 wrote both appMeta (preferences) and cachedConfigs before offline reload.
    await expect
      .poll(async () => {
        const text = await page.getByTestId("dexie-storage-card").textContent();
        return text ?? "";
      })
      .toMatch(/1 \/ 1 \/ 0/);

    // Switch browser context to Airplane Mode (offline) and verify cold reload.
    try {
      await context.setOffline(true);

      const startMs = Date.now();
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByTestId("shell-dashboard")).toBeVisible();
      const offlineBootMs = Date.now() - startMs;

      expect(offlineBootMs).toBeLessThan(OFFLINE_BOOT_BUDGET_MS);
      await expect(page.getByTestId("connection-status-badge")).toContainText("Offline");
      await expect(page.getByTestId("config-error-banner")).toHaveCount(0);

      // Verify Dexie v1 persisted preferences survived cold offline reload.
      await expect
        .poll(async () => page.evaluate(() => document.documentElement.dataset["theme"]))
        .toBe("light");
      await expect(page.getByTestId("unit-toggle")).toHaveText("lb");
      await expect(page.getByTestId("persisted-preferences-value")).toHaveText("light / lb");

      // Verify client-side navigation works cleanly offline.
      const isMobile = (page.viewportSize()?.width ?? 1440) < 768;
      if (isMobile) {
        await page.getByTestId("mobile-bottom-nav").getByRole("link", { name: "Today" }).click();
      } else {
        await page
          .getByRole("navigation", { name: "Primary" })
          .getByRole("link", { name: "Today" })
          .click();
      }
      await expect(page.getByTestId("module-placeholder")).toContainText("Today's Workout");
    } finally {
      await context.setOffline(false);
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("maintains zero horizontal overflow in Light and Dark themes and >= 44x44 px mobile touch targets", async ({
    page,
  }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("shell-dashboard")).toBeVisible();

    const viewportWidth = page.viewportSize()?.width ?? 1440;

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
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);

      if (viewportWidth < 768) {
        const mobileNav = page.getByTestId("mobile-bottom-nav");
        await expect(mobileNav).toBeVisible();

        const navLinks = mobileNav.locator("a");
        const linkCount = await navLinks.count();
        expect(linkCount).toBe(6);

        for (let idx = 0; idx < linkCount; idx += 1) {
          const box = await navLinks.nth(idx).boundingBox();
          expect(box).not.toBeNull();
          if (box !== null) {
            expect(box.width).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_PX);
            expect(box.height).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_PX);
          }
        }

        for (const testId of ["theme-toggle", "unit-toggle"] as const) {
          const box = await page.getByTestId(testId).boundingBox();
          expect(box).not.toBeNull();
          if (box !== null) {
            expect(box.width).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_PX);
            expect(box.height).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_PX);
          }
        }
      }
    }
  });

  test("fails loud with alert banner when /config/ui contains an unknown key", async ({ page }) => {
    await page.route("**/config/ui", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          schema_version: 1,
          app_name: "Lift Lab",
          default_theme: "dark",
          default_weight_unit: "kg",
          offline_cache_version: "lift-lab-shell-v1",
          api_base_path: "/api",
          ws_path: "/ws",
          history_window_x: 6,
          features: {
            offline_pwa: true,
            live_ws_sync: false,
            adaptive_micro_policy: false,
          },
          rogue_key: true,
        }),
      });
    });

    await page.goto("/", { waitUntil: "domcontentloaded" });

    const banner = page.getByTestId("config-error-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toHaveAttribute("role", "alert");
    await expect(banner).toContainText("UnknownConfigKey");
    await expect(banner).toContainText("rogue_key");
  });
});
