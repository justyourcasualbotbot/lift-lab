// The three layouts of docs/ui-blueprints/lift_lab_ui_guidelines.md, at the narrowest and
// widest size of each, in both themes.
import { expect, type Page, test } from "@playwright/test";

type Layout = "mobile" | "split" | "desktop";

const SIZES: readonly { width: number; height: number; layout: Layout }[] = [
  { width: 360, height: 800, layout: "mobile" },
  { width: 639, height: 900, layout: "mobile" },
  { width: 640, height: 900, layout: "split" },
  { width: 820, height: 1180, layout: "split" },
  { width: 1023, height: 768, layout: "split" },
  { width: 1024, height: 768, layout: "desktop" },
  { width: 1440, height: 900, layout: "desktop" },
  { width: 2560, height: 1080, layout: "desktop" },
];

const ROUTES = [
  { path: "/", nav: { mobile: "Home", split: "Overview", desktop: "Overview" } },
  { path: "/programs", nav: { mobile: "Plans", split: "Programs", desktop: "Programs & Splits" } },
  { path: "/registry", nav: { mobile: "Lifts", split: "Registry", desktop: "Exercise Registry" } },
  { path: "/programs/new", nav: { mobile: "Plans", split: "Create", desktop: "Create Program" } },
  { path: "/analytics", nav: { mobile: "Stats", split: "Analytics", desktop: "Analytics" } },
] as const;

test.beforeEach(({ page: _page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium", "sets its own sizes");
});

async function setTheme(page: Page, theme: "dark" | "light"): Promise<void> {
  const html = page.locator("html");
  if ((await html.getAttribute("data-theme")) !== theme) {
    await page.getByTestId("theme-toggle").click();
  }
  await expect(html).toHaveAttribute("data-theme", theme);
}

for (const route of ROUTES) {
  test(`${route.path} fits every layout, with one filled tab`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(route.path, { waitUntil: "domcontentloaded" });
    await expect(page.locator("main h1")).toBeVisible();

    for (const theme of ["dark", "light"] as const) {
      await setTheme(page, theme);
      for (const { width, height, layout } of SIZES) {
        const at = `${width}px ${theme}`;
        await page.setViewportSize({ width, height });
        await expect(page.getByTestId("app-shell")).toHaveAttribute("data-layout", layout);
        await expect(page.getByTestId("mobile-bottom-nav")).toHaveCount(
          layout === "mobile" ? 1 : 0,
        );

        const nav = page.getByRole("navigation", { name: "Primary" });
        const active = nav.locator('[aria-current="page"]');
        await expect(active, at).toHaveText(route.nav[layout]);

        const measured = await page.evaluate(() => {
          const shell = document.querySelector<HTMLElement>('[data-testid="app-shell"]');
          // Unclip the shell so that clipping cannot hide a too-wide child.
          shell?.style.setProperty("overflow-x", "visible");
          const overflow =
            document.documentElement.scrollWidth - document.documentElement.clientWidth;
          shell?.style.removeProperty("overflow-x");
          const tab = document.querySelector('nav [aria-current="page"]');
          const bar = tab?.parentElement;
          const box = tab?.getBoundingClientRect();
          const barBox = bar?.getBoundingClientRect();
          const probe = document.createElement("span");
          probe.style.color = "var(--accent)";
          document.body.append(probe);
          const accent = getComputedStyle(probe).color;
          probe.remove();
          return {
            overflow,
            // The fill reaches the edges of the bar (its height) or the sidebar (its width).
            fillsHeight:
              box !== undefined && barBox !== undefined && barBox.height - box.height <= 1,
            fillsWidth: box !== undefined && barBox !== undefined && barBox.width - box.width <= 1,
            accent,
          };
        });
        expect(measured.overflow, at).toBeLessThanOrEqual(0);
        expect(layout === "desktop" ? measured.fillsWidth : measured.fillsHeight, at).toBe(true);
        await expect(active, at).toHaveCSS("background-color", measured.accent);
        await expect(active, at).toHaveCSS("border-radius", "0px");
      }
    }
    expect(errors).toEqual([]);
  });
}

test("keeps the page and what was typed when the window changes its layout", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/registry", { waitUntil: "domcontentloaded" });
  await page.getByTestId("registry-search-input").fill("Bench Press");
  // Open by itself: the first exercise of the list.
  const panel = page.getByTestId("equipment-panel-ex-barbell-bench-press");
  const row = page.getByTestId("equipment-toggle-ex-barbell-bench-press");
  await page.getByTestId("profile-name-input-ex-barbell-bench-press").fill("Half typed");

  // Beside the list on the desktop, under its row below that.
  const panelBox = async () => (await panel.boundingBox()) ?? { x: 0, y: 0 };
  const rowBox = async () => (await row.boundingBox()) ?? { x: 0, y: 0, width: 0 };
  expect((await panelBox()).x).toBeGreaterThan((await rowBox()).x + (await rowBox()).width);

  for (const width of [720, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByTestId("profile-name-input-ex-barbell-bench-press")).toHaveValue(
      "Half typed",
    );
    await expect(row).toContainText("Unsaved changes");
    await expect(page.getByTestId("profile-name-input-ex-barbell-bench-press")).toBeFocused();
    if (width < 1024) {
      expect((await panelBox()).y).toBeGreaterThan((await rowBox()).y);
      expect((await panelBox()).x).toBeLessThan((await rowBox()).x + (await rowBox()).width);
    }
  }
});

test("a selector peeks past the edge, without arrows or a scrollbar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/registry", { waitUntil: "domcontentloaded" });
  const strip = page.getByTestId("registry-muscle-filters");
  await expect(strip.locator("button")).toHaveCount(15);

  const look = () =>
    strip.evaluate((element: HTMLElement) => {
      const items = [...element.querySelectorAll("button")].map((item) =>
        item.getBoundingClientRect(),
      );
      return {
        // Without the divider line below the items.
        bar:
          element.offsetHeight -
          element.clientHeight -
          Number.parseFloat(getComputedStyle(element).borderBottomWidth),
        cut: items.some((box) => box.left < window.innerWidth && box.right > window.innerWidth),
        fade: getComputedStyle(element.parentElement?.lastElementChild ?? element).opacity,
        left: element.scrollLeft,
      };
    });
  await expect.poll(async () => (await look()).fade).toBe("1");
  expect(await look()).toMatchObject({ bar: 0, cut: true, left: 0 });

  // Underlined, not filled: it must not look like a button.
  const [chosen, other] = [strip.locator("button").nth(0), strip.locator("button").nth(1)];
  for (const item of [chosen, other]) {
    await expect(item).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(item).toHaveCSS("border-bottom-width", "2px");
  }
  await expect(other).toHaveCSS("border-bottom-color", "rgba(0, 0, 0, 0)");
  await expect(chosen).not.toHaveCSS("border-bottom-color", "rgba(0, 0, 0, 0)");

  // The plain wheel scrolls the page, sideways it scrolls the strip; the fade goes at the end.
  await strip.hover();
  await page.mouse.wheel(0, 200);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  expect((await look()).left).toBe(0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await strip.hover();
  await page.mouse.wheel(5000, 0);
  await expect.poll(async () => (await look()).fade).toBe("0");

  // Choosing an item brings its neighbours into view.
  await strip.locator("button").first().click();
  await expect.poll(async () => (await look()).left).toBe(0);
});

test("the edge of a selector always cuts through a tab", async ({ page }) => {
  await page.goto("/registry", { waitUntil: "domcontentloaded" });
  const strip = page.getByTestId("registry-muscle-filters");
  await expect(strip.locator("button")).toHaveCount(15);
  await page.evaluate(() => document.fonts.ready);
  // How much of the tab at the right edge shows, and how much is hidden.
  const edge = () =>
    strip.evaluate((element) => {
      const end = element.getBoundingClientRect().right;
      const item = [...element.querySelectorAll("button")]
        .map((button) => button.getBoundingClientRect())
        .find((box) => box.left < end && box.right > end);
      return item === undefined ? null : Math.min(end - item.left - 39, item.right - end - 21);
    });
  for (let width = 360; width <= 1400; width += 26) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(edge, { message: `${width}px` }).toBeGreaterThan(0);
  }
});

test("a mouse drags a selector without choosing an item", async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 900 });
  await page.goto("/registry", { waitUntil: "domcontentloaded" });
  const strip = page.getByTestId("registry-muscle-filters");
  await expect(strip.locator("button")).toHaveCount(15);
  const left = () => strip.evaluate((element) => element.scrollLeft);
  const chosen = strip.locator('[aria-pressed="true"]');
  const box = (await strip.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  const y = box.y + box.height / 2;

  await page.mouse.move(500, y);
  await page.mouse.down();
  await page.mouse.move(400, y, { steps: 5 });
  // At once, with the pointer, and also outside the strip.
  expect(await left()).toBe(100);
  await page.mouse.move(300, y + 200, { steps: 5 });
  expect(await left()).toBe(200);
  await page.mouse.up();
  await expect(chosen).toHaveText(/All Lifts/);
  expect(await left()).toBeGreaterThan(100);

  // No longer held: moving does nothing. A plain click still chooses.
  const rest = await left();
  await page.mouse.move(500, y, { steps: 3 });
  await expect.poll(left).toBeGreaterThan(rest - 60);
  await strip.getByText("Glutes").click();
  await expect(chosen).toHaveText(/Glutes/);
});

test("a larger browser font keeps one layout", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.addStyleTag({ content: "html { font-size: 20px }" });
  await expect(page.getByTestId("app-shell")).toHaveAttribute("data-layout", "desktop");
  await expect(page.getByTestId("app-shell")).toHaveCSS("flex-direction", "row");
  expect((await page.locator("main").boundingBox())?.y).toBe(0);
  // Media queries follow the browser's own font size, which a page cannot set. So: no rem.
  const remQueries = await page.evaluate(() =>
    [...document.styleSheets]
      .flatMap((sheet) => {
        const rules: string[] = [];
        const walk = (list: CSSRuleList) => {
          for (const rule of list) {
            if (rule instanceof CSSMediaRule) {
              rules.push(rule.conditionText);
            }
            if ("cssRules" in rule) {
              walk(rule.cssRules as CSSRuleList);
            }
          }
        };
        walk(sheet.cssRules);
        return rules;
      })
      .filter((condition) => /width[^)]*rem/.test(condition)),
  );
  expect(remQueries).toEqual([]);
});

test("a rotated phone keeps its height for the form, and focus stays visible", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto("/programs/new", { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("shell-nav")).toHaveCSS("position", "static");
  await expect(page.getByTestId("save-program-btn").locator("../..")).toHaveCSS(
    "position",
    "static",
  );

  const active = page.locator('nav [aria-current="page"]');
  await page.keyboard.press("Tab");
  await active.focus();
  const colors = await active.evaluate((tab) => {
    const style = getComputedStyle(tab);
    return { ring: style.outlineColor, fill: style.backgroundColor, width: style.outlineWidth };
  });
  expect(colors.width).toBe("2px");
  expect(colors.ring).not.toBe(colors.fill);
});
