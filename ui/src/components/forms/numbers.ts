// Number entry shared by the builder and the registry: bounds, parsing and kg/lb.
import type { WeightUnit } from "@/api/types";

export const KG_PER_LB = 0.45359237;

export type Range = readonly [min: number, max: number];

/** The bounds the server enforces too. */
export const BOUNDS = {
  historyWindow: [1, 20],
  targetSets: [1, 20],
  reps: [1, 100],
  repPool: [1, 200],
  weeks: [0, 52],
  warmupSets: [1, 10],
  warmupReps: [1, 50],
  weightKg: [0, 2000],
  benchAngleDeg: [-90, 90],
} as const satisfies Record<string, Range>;

export const MAX_LOAD_INCREMENT_KG = 100;

export function parseWholeNumber(raw: string): number | null {
  const text = raw.trim();
  return /^\d{1,9}$/.test(text) ? Number(text) : null;
}

/** Accepts a decimal point or a decimal comma. */
export function parseDecimal(raw: string): number | null {
  const text = raw.trim().replace(",", ".");
  return /^-?(\d{1,9}(\.\d*)?|\.\d+)$/.test(text) ? Number(text) : null;
}

export function toKg(value: number, unit: WeightUnit): number {
  return unit === "lb" ? value * KG_PER_LB : value;
}

export function fromKg(kg: number, unit: WeightUnit): number {
  return unit === "lb" ? kg / KG_PER_LB : kg;
}

/** Rounded for display only. The stored value keeps every digit. */
export function formatWeight(kg: number | undefined, unit: WeightUnit): string {
  if (kg === undefined || !Number.isFinite(kg)) {
    return "";
  }
  return String(Number(fromKg(kg, unit).toFixed(unit === "lb" ? 2 : 3)));
}

/** An upper limit in the shown unit, rounded down so that typing it is accepted. */
export function formatWeightLimit(kg: number, unit: WeightUnit): string {
  return String(Math.floor(fromKg(kg, unit) * 100) / 100);
}
