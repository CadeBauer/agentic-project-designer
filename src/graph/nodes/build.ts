/**
 * Build(slice n). Re-entered three ways, distinguished from prior state:
 *   - fresh slice           : no VerifyResult for the current slice yet
 *   - retry same slice      : last VerifyResult failed and the slice isn't safe-stopped
 *   - advance to next slice : last VerifyResult passed, or the slice was safe-stopped by rollback
 *
 * Every entry snapshots the WHOLE repo first (excluding node_modules/.git/.creator)
 * — we don't know which files the slice will touch — then runs the (stubbed)
 * agent behind `runAgentNode`, whose guardrail hook checks every write.
 */
import path from "node:path";
import { runAgentNode } from "../../agent/runAgentNode.js";
import { snapshotRepo } from "../../rollback/snapshot.js";
import { latestResultFor } from "../routing.js";
import type { CreatorConfig } from "../../config.js";
import type { NodeBody } from "./withNode.js";
import { policyFor, denialEmitter } from "./shared.js";

export const build =
  (config: CreatorConfig): NodeBody =>
  async (state, ctx) => {
    const planDoc = state.planDoc!;
    const priorIndex = state.currentSliceIndex;
    const priorSlice = planDoc.slices[priorIndex]!;
    const priorResult = latestResultFor(state, priorSlice.id);

    const advancing =
      !!priorResult && (priorResult.passed || priorSlice.status === "safe-stopped");
    const retrying =
      !!priorResult && !priorResult.passed && priorSlice.status !== "safe-stopped";

    const index = advancing ? priorIndex + 1 : priorIndex;
    const slice = planDoc.slices[index]!;

    let retries = state.retries;
    if (retrying) {
      const n = (retries[slice.id] ?? 0) + 1;
      retries = { ...retries, [slice.id]: n };
      ctx.emit({
        kind: "retry",
        message: `retry ${n}/${config.retryCap} for ${slice.id} — ${priorResult!.detail}`,
        data: { slice: slice.id, attempt: n },
      });
    }

    // Snapshot the whole repo ONCE per slice — before the first attempt. Retries
    // reuse that pre-image so a later rollback restores to the pre-slice state,
    // not to the state left by attempt N-1.
    const existing = state.snapshots[slice.id];
    const snap = retrying && existing ? existing : snapshotRepo(state.targetRepoRoot, slice.id);
    ctx.emit({
      kind: "snapshot",
      message:
        retrying && existing
          ? `reusing pre-slice snapshot for ${slice.id} (${snap.files.length} files) — retry`
          : `pre-slice snapshot for ${slice.id}: ${snap.files.length} files copied to ${path.relative(state.targetRepoRoot, snap.dir)}`,
      data: { slice: slice.id, files: snap.files.length, reused: Boolean(retrying && existing) },
    });

    const isFirstBuildOfRun = index === 0 && (retries[slice.id] ?? 0) === 0 && !advancing;
    const result = await runAgentNode({
      purpose: `build:${slice.id}`,
      prompt: `Implement slice ${slice.id} — ${slice.title}. Observable end state: ${slice.observableEndState}.`,
      allowedTools: ["Read", "Write", "Edit", "Bash"],
      config,
      policy: policyFor(state, config),
      plannedFiles: slice.files,
      onDenial: denialEmitter(ctx),
      simulateOutOfScopeWrite: isFirstBuildOfRun && Boolean(config.faults.outOfScopeWrite),
    });

    ctx.emit({
      kind: "narration",
      message: `build ${slice.id}: ${result.filesWritten.length} files written${
        result.denials.length ? `, ${result.denials.length} write(s) DENIED by guardrail` : ""
      }`,
      data: { slice: slice.id, written: result.filesWritten.map((f) => f.path) },
    });

    const slices = planDoc.slices.map((s, i) =>
      i === index ? { ...s, status: "building" as const } : s,
    );

    return {
      planDoc: { ...planDoc, slices },
      currentSliceIndex: index,
      retries,
      snapshots: { [slice.id]: snap },
      policyDenials: result.denials,
    };
  };
