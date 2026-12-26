// @vitest-environment jsdom
// Exercises the L2 stack (Testing Library + fake IndexedDB) on the preference flow.
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_UI_CONFIG, type UiRuntimeConfig } from "@/config/uiConfig";
import { loadShellPreferences } from "@/storage/db";
import { useShellStore } from "@/stores/shellStore";
import { clearLocalDb } from "./setup_db";

const SERVER_CONFIG: UiRuntimeConfig = {
  ...DEFAULT_UI_CONFIG,
  default_theme: "dark",
  default_weight_unit: "lb",
};

function Toggles(): ReactElement {
  const theme = useShellStore((state) => state.theme);
  const unit = useShellStore((state) => state.weightUnit);
  const toggleTheme = useShellStore((state) => state.toggleTheme);
  return (
    <button type="button" onClick={toggleTheme}>
      {theme} / {unit}
    </button>
  );
}

async function savedPreferences() {
  const result = await loadShellPreferences();
  return result.ok && result.value !== null
    ? `${result.value.theme} / ${result.value.weightUnit}`
    : null;
}

describe("shell preferences against config defaults", () => {
  beforeEach(async () => {
    await clearLocalDb();
    useShellStore.getState().reset();
  });

  it("keeps a theme picked before the first config arrived, and saves it with the server unit", async () => {
    render(<Toggles />);
    await userEvent.click(screen.getByRole("button"));

    act(() => useShellStore.getState().applyConfigDefaults(SERVER_CONFIG));

    await waitFor(() => expect(screen.getByRole("button").textContent).toBe("light / lb"));
    await waitFor(async () => expect(await savedPreferences()).toBe("light / lb"));
  });

  it("applies config defaults on a first run without saving them as a choice", async () => {
    useShellStore.getState().applyConfigDefaults(SERVER_CONFIG);

    expect(useShellStore.getState().weightUnit).toBe("lb");
    expect(await savedPreferences()).toBeNull();
  });

  it("lets saved preferences win, except over a choice made while they loaded", async () => {
    useShellStore.getState().toggleWeightUnit();
    useShellStore.getState().markHydrated({ theme: "light", weightUnit: "kg", updatedAt: 1 });
    useShellStore.getState().applyConfigDefaults(SERVER_CONFIG);

    expect(useShellStore.getState().theme).toBe("light");
    expect(useShellStore.getState().weightUnit).toBe("lb");
    await waitFor(async () => expect(await savedPreferences()).toBe("light / lb"));
  });
});
