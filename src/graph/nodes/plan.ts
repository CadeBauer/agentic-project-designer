/**
 * Plan: break the spec into slices, each with an observable end state. Entered
 * fresh once, and again on a re-plan (Verify decided the plan itself was wrong) —
 * on re-plan it revises the breakdown and records why. The re-plan gate emits an
 * operator-visible event and continues; it does NOT re-block at Approval.
 */
import { planFixture, replanFixture } from "../../agent/stubs/fixtures.js";
import { currentSlice } from "../routing.js";
import type { CreatorConfig } from "../../config.js";
import type { NodeBody } from "./withNode.js";
import { now } from "./shared.js";

export const plan =
  (config: CreatorConfig): NodeBody =>
  async (state, ctx) => {
    const isReplan = state.planDoc !== null;

    if (!isReplan) {
      const fresh = planFixture(state.mode ?? "greenfield", state.intent);
      guardSliceCount(fresh.slices.length, config);
      ctx.emit({
        kind: "narration",
        message: `plan v0: ${fresh.slices.length} slices — ${fresh.slices.map((s) => s.id).join(", ")}`,
      });
      return {
        planDoc: fresh,
        currentSliceIndex: 0,
        decisions: [{ at: now(), by: "creator", topic: "plan", choice: `${fresh.slices.length} slices`, rationale: "initial breakdown" }],
      };
    }

    const failed = currentSlice(state);
    const failedResult = [...state.verifyResults].reverse().find((r) => r.sliceId === failed?.id);
    const reason = `slice ${failed?.id ?? "?"} failed structurally past the retry cap: ${failedResult?.detail ?? "plan mismatch"}`;
    const revised = replanFixture(state.planDoc!, reason);
    guardSliceCount(revised.slices.length, config);

    ctx.emit({
      kind: "replan",
      message: `RE-PLAN (revision ${revised.revision}): ${reason}`,
      data: { revision: revised.revision, newSlices: revised.slices.map((s) => s.id) },
    });

    return {
      planDoc: revised,
      currentSliceIndex: 0,
      replans: state.replans + 1,
      replannedSlices: failed?.id ? [failed.id] : [],
      decisions: [{ at: now(), by: "creator", topic: "re-plan", choice: `${revised.slices.length} slices`, rationale: reason }],
    };
  };

function guardSliceCount(count: number, config: CreatorConfig): void {
  if (count > config.sliceCountGuard) {
    throw new Error(`plan has ${count} slices, exceeding the slice-count guard (${config.sliceCountGuard})`);
  }
}
