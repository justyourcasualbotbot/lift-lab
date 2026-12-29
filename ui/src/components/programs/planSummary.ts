// Short texts and totals of a planned program, shared by the overview and the programs page.
import type { Program, ProgramExerciseSlot, TargetRepSpec, WeightUnit } from "@/api/types";
import { formatWeight } from "@/components/forms/numbers";

export function formatRepTarget(spec: TargetRepSpec): string {
  if (spec.kind === "total_rep_pool") {
    return `${spec.totalRepPool} total`;
  }
  return spec.minReps === spec.maxReps ? String(spec.minReps) : `${spec.minReps}–${spec.maxReps}`;
}

/** e.g. "4 × 8–10". */
export function formatSetTarget(slot: ProgramExerciseSlot): string {
  return `${slot.targetSets} × ${formatRepTarget(slot.targetRepSpec)}`;
}

/** e.g. "34 kg", or empty while no starting weight is planned. */
export function formatStartingWeight(slot: ProgramExerciseSlot, unit: WeightUnit): string {
  const weight = formatWeight(slot.startingWeightKg, unit);
  return weight.length > 0 ? `${weight} ${unit}` : "";
}

export function countSets(slots: readonly ProgramExerciseSlot[]): number {
  return slots.reduce((sum, slot) => sum + slot.targetSets, 0);
}

export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** The program to show first: the active one, the last changed when there are several. */
export function featuredProgram(programs: readonly Program[]): Program | undefined {
  const byChange = [...programs].sort((a, b) => b.updatedAtEpochMs - a.updatedAtEpochMs);
  return byChange.find((program) => program.status === "active");
}

/** "Upper A — Push Focus" in two parts, so that a narrow card shows the name whole. */
export function splitDayName(name: string): { readonly title: string; readonly focus: string } {
  const [title = "", ...rest] = name.trim().split(/\s+[—–-]\s+/);
  return { title: title.length > 0 ? title : "No name", focus: rest.join(" — ") };
}

/** The line under a day's name on its card, e.g. "14 sets · Push Focus". */
export function dayCardLine(name: string, slots: readonly ProgramExerciseSlot[]): string {
  const { focus } = splitDayName(name);
  return [plural(countSets(slots), "set"), ...(focus.length > 0 ? [focus] : [])].join(" · ");
}
