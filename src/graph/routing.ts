/**
 * The Verify → build | plan | rollback | handoff decision.
 *
 * `routeAfterVerify` is the pure, unit-tested core with exactly four outcomes:
 *
 *   "advance"  pass  -> move on (next slice, or Handoff if slices are exhausted)
 *   "retry"    fail, retries < cap  -> back to Build for the same slice
 *   "rollback" fail, retries exhausted, failure looks like a code defect
 *   "replan"   fail, retries exhausted, failure looks structural (plan was wrong)
 *
 * The graph edge function (`verifyEdge`) maps these onto node names and decides
 * advance -> "build" vs "handoff" from whether slices remain.
 */
import type { CreatorConfig } from "../config.js";
import type { CreatorState } from "./state.js";
import type { VerifyResult } from "../types.js";

export type VerifyVerdict = "advance" | "retry" | "rollback" | "replan";

export function currentSlice(s: CreatorState) {
  return s.planDoc?.slices[s.currentSliceIndex];
}

export function latestResultFor(s: CreatorState, sliceId: string): VerifyResult | undefined {
  for (let i = s.verifyResults.length - 1; i >= 0; i--) {
    if (s.verifyResults[i]!.sliceId === sliceId) return s.verifyResults[i];
  }
  return undefined;
}

export function hasMoreSlices(s: CreatorState): boolean {
  if (!s.planDoc) return false;
  return s.currentSliceIndex + 1 < s.planDoc.slices.length;
}

export function routeAfterVerify(s: CreatorState, cfg: CreatorConfig): VerifyVerdict {
  const slice = currentSlice(s);
  if (!slice) return "advance"; // nothing to do -> handoff

  const result = latestResultFor(s, slice.id);
  if (!result) return "advance"; // defensive: verify should always have recorded

  if (result.passed) return "advance";

  const attempts = s.retries[slice.id] ?? 0;
  if (attempts < cfg.retryCap) return "retry";

  // Retries exhausted. Structural failure -> re-plan, but only once overall and
  // never twice for the same slice; otherwise treat as a code defect.
  const structural = result.failureKind === "structural";
  const replanAllowed = s.replans < cfg.replanCap && !s.replannedSlices.includes(slice.id);
  if (structural && replanAllowed) return "replan";

  return "rollback";
}

/** Graph-level edge: turn the verdict into a concrete next node. */
export function verifyEdge(s: CreatorState, cfg: CreatorConfig): "build" | "rollback" | "plan" | "handoff" {
  const verdict = routeAfterVerify(s, cfg);
  switch (verdict) {
    case "retry":
      return "build";
    case "rollback":
      return "rollback";
    case "replan":
      return "plan";
    case "advance":
      return hasMoreSlices(s) ? "build" : "handoff";
  }
}

/** After a rollback we continue to the next slice, or hand off if none remain. */
export function rollbackEdge(s: CreatorState): "build" | "handoff" {
  return hasMoreSlices(s) ? "build" : "handoff";
}

/** Intake's branch: the greenfield/brownfield split, driven by derived mode. */
export function intakeEdge(s: CreatorState): "scaffold" | "survey" | "handoff" {
  if (s.rejection) return "handoff";
  return s.mode === "brownfield" ? "survey" : "scaffold";
}
