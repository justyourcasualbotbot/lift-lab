// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ok } from "ws-error-typescript";
import type { MuscleGroup, Program, WorkoutSplitDay } from "@/api/types";
import { ProgramBuilder } from "@/components/programs/ProgramBuilder";
import {
  dayCardLine,
  featuredProgram,
  formatSetTarget,
  formatStartingWeight,
  splitDayName,
} from "@/components/programs/planSummary";
import { createBlankExerciseSlot } from "@/components/programs/SplitDayEditor";
import { useViewportClass } from "@/components/shell/viewportClass";
import { peekGap } from "@/components/ui/peekGap";
import { ProgramsView } from "@/routes/programs";
import { useCatalogStore } from "@/stores/catalogStore";
import { useShellStore } from "@/stores/shellStore";

const MUSCLES: readonly MuscleGroup[] = [
  {
    id: "chest",
    name: "Chest",
    regionCategory: "push",
    defaultMinFreqPerWeek: 2,
    defaultMaxFreqPerWeek: 4,
  } as unknown as MuscleGroup,
];

function day(id: string, index: number, name: string, sets: number): WorkoutSplitDay {
  return {
    id,
    programId: "prog-1",
    dayIndex: index,
    name,
    targetMuscleGroupIds: [],
    slots: [
      {
        ...createBlankExerciseSlot(id, 0, "kg"),
        id: `${id}-slot`,
        exerciseRefId: "ex-bench",
        targetSets: sets,
        startingWeightKg: 40,
      },
    ],
  };
}

function program(id: string, overrides: Partial<Program> = {}): Program {
  return {
    id,
    userId: "u",
    name: `Program ${id}`,
    goal: "",
    status: "active",
    historyWindowX: 6,
    createdAtEpochMs: 1,
    updatedAtEpochMs: 1,
    splitDays: [day("a", 0, "Upper A — Push Focus", 4), day("b", 1, "Lower A", 3)],
    version: 1,
    ...overrides,
  };
}

/** A window that can be resized: jsdom has no matchMedia. */
function stubWidth(initial: number): (width: number) => void {
  let width = initial;
  const listeners = new Set<() => void>();
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return width >= Number(/min-width: (\d+)px/.exec(query)?.[1] ?? 0);
    },
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  }));
  return (next) => {
    width = next;
    act(() => {
      for (const listener of listeners) {
        listener();
      }
    });
  };
}

beforeEach(() => {
  useCatalogStore.setState(useCatalogStore.getInitialState(), true);
  useShellStore.getState().reset();
  useCatalogStore.setState({
    catalogStatus: "ready",
    catalogSource: "live",
    programsStatus: "ready",
    programsSource: "live",
    muscleGroups: MUSCLES,
  });
  useCatalogStore.getState().setApiClient({
    previewProgramBalance: vi.fn(async () => ok([])),
  } as never);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Probe() {
  return <output>{useViewportClass()}</output>;
}

describe("useViewportClass", () => {
  it("follows the 640 and 1024 px limits", () => {
    const resize = stubWidth(639);
    render(<Probe />);
    const shown = () => screen.getByRole("status").textContent;
    expect(shown()).toBe("mobile");
    resize(640);
    expect(shown()).toBe("split");
    resize(1023);
    expect(shown()).toBe("split");
    resize(1024);
    expect(shown()).toBe("desktop");
  });
});

describe("peekGap", () => {
  it("leaves items that all fit alone", () => {
    expect(peekGap([90, 90, 90], 300, 0)).toBe(4);
    expect(peekGap([], 300, 0)).toBe(4);
  });

  it("cuts through the text of an item at every width", () => {
    const widths = [98, 104, 86, 90, 82, 96, 102, 80, 110, 80, 98, 88];
    for (const inset of [0, 16, 20]) {
      for (let visible = 280; visible <= 1100; visible += 1) {
        const gap = peekGap(widths, visible, inset);
        let start = inset;
        const cut = widths.some((width) => {
          const shown = visible - start;
          start += width + gap;
          // Text starts at 14 px and ends 14 px before the end.
          return shown >= 40 && shown <= width - 22;
        });
        expect(cut, `${visible}px, inset ${inset}, gap ${gap}`).toBe(true);
        expect(gap).toBeLessThanOrEqual(32);
      }
    }
  });
});

describe("plan summary", () => {
  it("formats targets, weights and day names", () => {
    const slot = day("a", 0, "x", 4).slots[0];
    if (slot === undefined) {
      throw new Error("no slot");
    }
    expect(formatSetTarget(slot)).toBe("4 × 6–10");
    expect(
      formatSetTarget({ ...slot, targetRepSpec: { kind: "total_rep_pool", totalRepPool: 30 } }),
    ).toBe("4 × 30 total");
    expect(
      formatSetTarget({ ...slot, targetRepSpec: { kind: "rep_range", minReps: 5, maxReps: 5 } }),
    ).toBe("4 × 5");
    expect(formatStartingWeight(slot, "kg")).toBe("40 kg");
    expect(formatStartingWeight(slot, "lb")).toBe("88.18 lb");
    expect(formatStartingWeight({ ...slot, startingWeightKg: undefined }, "kg")).toBe("");

    expect(splitDayName("Upper A — Push Focus")).toEqual({ title: "Upper A", focus: "Push Focus" });
    expect(splitDayName("Push-Pull")).toEqual({ title: "Push-Pull", focus: "" });
    expect(splitDayName("  ").title).toBe("No name");
    expect(dayCardLine("Upper A — Push Focus", [slot])).toBe("4 sets · Push Focus");
  });

  it("features the active program that changed last", () => {
    const old = program("old", { updatedAtEpochMs: 1 });
    const recent = program("recent", { updatedAtEpochMs: 5 });
    const draft = program("draft", { updatedAtEpochMs: 9, status: "draft" });
    expect(featuredProgram([old, draft, recent])?.id).toBe("recent");
    expect(featuredProgram([draft])).toBeUndefined();
  });
});

describe("ProgramsView preview", () => {
  it("shows the active program, switches day, and views another program", async () => {
    const user = userEvent.setup();
    useCatalogStore.setState({
      programs: [
        program("draft", { status: "draft", updatedAtEpochMs: 9, splitDays: [] }),
        program("main"),
      ],
    });
    render(<ProgramsView />);
    const preview = () => screen.getByTestId("program-preview");
    expect(preview().textContent).toContain("Program main");
    expect(screen.queryByTestId("view-program-main")).toBeNull();
    expect(screen.getByTestId("preview-slots").textContent).toContain("4 × 6–10");

    await user.click(screen.getByTestId("preview-day-1"));
    expect(screen.getByTestId("preview-day-1").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("preview-slots").textContent).toContain("3 × 6–10");

    await user.click(screen.getByTestId("view-program-draft"));
    expect(preview().textContent).toContain("Program draft");
    expect(preview().textContent).toContain("no split days yet");
    expect(document.activeElement).toBe(
      within(preview()).getByRole("heading", { name: "Program draft" }),
    );
  });
});

describe("ProgramBuilder split days", () => {
  const shownDay = () =>
    [...document.querySelectorAll<HTMLElement>("[data-day-id]")]
      .filter((panel) => !panel.hidden)
      .map((panel) => panel.dataset["dayId"]);

  it("shows one day at a time and keeps what was typed in the other", async () => {
    const user = userEvent.setup();
    render(<ProgramBuilder mode="edit" initialProgram={program("prog-1")} />);
    expect(shownDay()).toEqual(["a"]);
    const sets = screen.getByTestId<HTMLInputElement>("slot-target-sets-0-0");
    await user.clear(sets);
    await user.type(sets, "7");

    await user.click(screen.getByTestId("day-tab-1"));
    expect(shownDay()).toEqual(["b"]);
    await user.click(screen.getByTestId("day-tab-0"));
    expect(screen.getByTestId<HTMLInputElement>("slot-target-sets-0-0").value).toBe("7");
    expect(screen.getByTestId("day-tab-0").textContent).toContain("7 sets");
  });

  it("opens the day that holds the first error, and marks it", async () => {
    const user = userEvent.setup();
    render(<ProgramBuilder mode="edit" initialProgram={program("prog-1")} />);
    await user.click(screen.getByTestId("day-tab-1"));
    const sets = screen.getByTestId<HTMLInputElement>("slot-target-sets-1-0");
    await user.clear(sets);
    await user.type(sets, "99");
    await user.click(screen.getByTestId("day-tab-0"));
    expect(shownDay()).toEqual(["a"]);

    await user.click(screen.getByTestId("save-program-btn"));
    await waitFor(() => expect(document.activeElement).toBe(sets));
    expect(shownDay()).toEqual(["b"]);
    expect(within(screen.getByTestId("day-tab-1")).getByText("Has a problem")).toBeDefined();
    expect(within(screen.getByTestId("day-tab-0")).queryByText("Has a problem")).toBeNull();

    // The link in the summary does the same.
    await user.click(screen.getByTestId("day-tab-0"));
    await user.click(within(screen.getByTestId("program-builder-error")).getByRole("link"));
    expect(shownDay()).toEqual(["b"]);
    expect(document.activeElement).toBe(sets);
  });

  it("goes to the muscle group when the missing exercise cannot be picked yet", async () => {
    const user = userEvent.setup();
    render(<ProgramBuilder mode="edit" initialProgram={program("prog-1")} />);
    await user.click(screen.getByTestId("add-split-day-btn"));
    expect(screen.getByTestId<HTMLSelectElement>("slot-exercise-select-2-0").disabled).toBe(true);
    await user.click(screen.getByTestId("day-tab-0"));
    await user.click(screen.getByTestId("save-program-btn"));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByTestId("slot-muscle-select-2-0")),
    );
  });

  it("opens a new day, and a neighbour after a removal", async () => {
    const user = userEvent.setup();
    render(<ProgramBuilder mode="edit" initialProgram={program("prog-1")} />);
    await user.click(screen.getByTestId("add-split-day-btn"));
    expect(screen.getByTestId("day-tab-2").getAttribute("aria-pressed")).toBe("true");
    await user.click(screen.getByTestId("remove-day-btn-2"));
    expect(shownDay()).toEqual(["b"]);
  });

  it("steps the history window within its limits", async () => {
    const user = userEvent.setup();
    render(
      <ProgramBuilder mode="edit" initialProgram={program("prog-1", { historyWindowX: 19 })} />,
    );
    const more = screen.getByRole("button", { name: "More: History Window (Sessions)" });
    const field = screen.getByTestId<HTMLInputElement>("program-history-window-input");
    await user.click(more);
    await user.click(more);
    expect(field.value).toBe("20");
    await user.click(screen.getByRole("button", { name: "Less: History Window (Sessions)" }));
    expect(field.value).toBe("19");
  });

  it("keeps the draft when the window changes its layout", async () => {
    const resize = stubWidth(1440);
    const user = userEvent.setup();
    render(<ProgramBuilder mode="edit" initialProgram={program("prog-1")} />);
    await user.type(screen.getByTestId("program-name-input"), " v2");
    resize(390);
    expect(screen.getByTestId<HTMLInputElement>("program-name-input").value).toBe(
      "Program prog-1 v2",
    );
    expect(screen.getByTestId("program-live-summary").textContent).toContain("Program prog-1 v2");
  });
});
