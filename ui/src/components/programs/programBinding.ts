import type { ProgramExerciseSlot, WeightUnit } from "@/api/types";

/** What the builder's sections need to show and edit fields. */
export interface ProgramFormBinding {
  readonly unit: WeightUnit;
  /** The typed text if there is one, else `shown`. */
  text(key: string, shown: string): string;
  setText(key: string, text: string, unit?: WeightUnit): void;
  blur(key: string): void;
  error(key: string): string | undefined;
  /** The slot as last loaded or saved. */
  savedSlot(slotId: string): ProgramExerciseSlot | undefined;
}
