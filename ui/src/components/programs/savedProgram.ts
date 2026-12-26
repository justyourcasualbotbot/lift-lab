import type { Program } from "@/api/types";

/** The program just saved in the editor, for the programs page to announce once. */
let justSaved: Program | null = null;

export function setJustSavedProgram(program: Program | null): void {
  justSaved = program;
}

export function peekJustSavedProgram(): Program | null {
  return justSaved;
}
