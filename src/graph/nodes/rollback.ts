/**
 * Rollback: a slice failed past the retry cap and the failure looks like a code
 * defect. Deterministically restore that slice's file changes from the pre-slice
 * snapshot (byte restore, no Agent SDK anywhere in this path), mark the slice
 * safe-stopped, and continue to the next slice. A safe-stopped slice is a KNOWN
 * GAP surfaced in the handoff — never a silent pass.
 */
import { restoreSnapshot } from "../../rollback/snapshot.js";
import { currentSlice, latestResultFor } from "../routing.js";
import type { CreatorConfig } from "../../config.js";
import type { NodeBody } from "./withNode.js";
import { now } from "./shared.js";

export const rollback =
  (_config: CreatorConfig): NodeBody =>
  async (state, ctx) => {
    const slice = currentSlice(state)!;
    const snap = state.snapshots[slice.id];
    const failure = latestResultFor(state, slice.id);
    if (!snap) throw new Error(`rollback: no snapshot recorded for ${slice.id}`);

    const report = restoreSnapshot(state.targetRepoRoot, snap);

    ctx.emit({
      kind: "rollback",
      message:
        `rolled back ${slice.id}: restored ${report.restored.length}, deleted ${report.deleted.length}, ` +
        `left ${report.unchanged.length} untouched — slice marked SAFE-STOPPED (known gap)`,
      data: {
        slice: slice.id,
        restored: report.restored,
        deleted: report.deleted,
        reason: failure?.detail ?? "code defect past retry cap",
      },
    });

    const slices = state.planDoc!.slices.map((s) =>
      s.id === slice.id ? { ...s, status: "safe-stopped" as const } : s,
    );

    return {
      planDoc: { ...state.planDoc!, slices },
      rollbacks: [
        { sliceId: slice.id, reason: failure?.detail ?? "code defect past retry cap", report, at: now() },
      ],
      decisions: [
        {
          at: now(),
          by: "creator",
          topic: `slice ${slice.id}`,
          choice: "safe-stop + byte rollback",
          rationale: failure?.detail ?? "code defect past retry cap",
        },
      ],
    };
  };
