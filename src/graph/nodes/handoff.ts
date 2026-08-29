/**
 * Handoff: compute the metrics roll-up from the trace (not estimated), render a
 * summary that surfaces every safe-stopped slice as a known gap, and report the
 * two regression claims separately.
 */
import { bus } from "../../trace/emit.js";
import { computeMetrics } from "../../trace/metrics.js";
import type { Metrics } from "../../types.js";
import type { CreatorConfig } from "../../config.js";
import type { CreatorState } from "../state.js";
import type { NodeBody } from "./withNode.js";

export const handoff =
  (_config: CreatorConfig): NodeBody =>
  async (state, ctx) => {
    const slices = state.planDoc?.slices ?? [];
    const passed = slices.filter((s) => s.status === "passed").length;
    const safeStopped = slices.filter((s) => s.status === "safe-stopped").length;

    // Emit slice counts first so computeMetrics (trace-derived) can read them.
    ctx.emit({
      kind: "metrics",
      message: `slices: ${passed} passed / ${safeStopped} safe-stopped / ${slices.length} total`,
      data: { slicesTotal: slices.length, slicesPassed: passed, slicesSafeStopped: safeStopped },
    });

    const metrics = computeMetrics(bus.all());
    const summary = renderHandoff(state, metrics);
    ctx.emit({ kind: "narration", message: "handoff summary ready" });

    return { handoffSummary: summary };
  };

export function renderHandoff(state: CreatorState, metrics: Metrics): string {
  const L: string[] = [];
  const slices = state.planDoc?.slices ?? [];
  const gaps = slices.filter((s) => s.status === "safe-stopped");

  L.push("═══════════════════════════════════════════════════════════════");
  L.push("  HANDOFF");
  L.push("═══════════════════════════════════════════════════════════════");
  L.push(`  Intent      : ${state.intent}`);
  L.push(`  Mode        : ${state.mode ?? "(rejected)"}`);
  L.push(`  Target repo : ${state.targetRepoRoot}`);
  if (state.rejection) {
    L.push(`  REJECTED    : ${state.rejection.reason}`);
    return L.join("\n");
  }

  L.push("");
  L.push("  Plan slices:");
  for (const s of slices) {
    const tag =
      s.status === "passed" ? "✓ passed" : s.status === "safe-stopped" ? "⚠ SAFE-STOPPED (known gap)" : s.status;
    L.push(`    - ${s.id}  ${tag}`);
    L.push(`        ${s.title}`);
    L.push(`        end state: ${s.observableEndState}`);
  }

  L.push("");
  L.push("  Regression claims (reported separately):");
  const lastPerSlice = new Map<string, (typeof state.verifyResults)[number]>();
  for (const r of state.verifyResults) lastPerSlice.set(r.sliceId, r);
  for (const r of lastPerSlice.values()) {
    L.push(
      `    - ${r.sliceId}: new tests ${r.newTestsPass ? "PASS" : "FAIL"}  |  ` +
        `pre-existing suite ${r.baselinePreserved ? "PRESERVED" : "REGRESSED"}`,
    );
  }
  if (state.baseline) {
    L.push(`    - baseline @ Survey: ${state.baseline.summary}`);
  }

  if (gaps.length > 0) {
    L.push("");
    L.push("  ⚠ KNOWN GAPS:");
    for (const g of gaps) {
      const why = state.rollbacks.find((rb) => rb.sliceId === g.id)?.reason ?? "safe-stopped";
      L.push(`    - ${g.id}: ${why}`);
    }
  }

  if (state.policyDenials.length > 0) {
    L.push("");
    L.push(`  ⛔ Guardrail denials: ${state.policyDenials.length}`);
    for (const d of state.policyDenials) {
      L.push(`    - [${d.node ?? "?"}] ${d.tool} ${d.attemptedPath} — ${d.reason}`);
    }
  }

  L.push("");
  L.push("  Metrics (computed from run-trace.jsonl):");
  L.push(`    total elapsed : ${metrics.totalElapsedMs} ms`);
  L.push(`    retries       : ${metrics.retryCount}`);
  L.push(`    rollbacks     : ${metrics.rollbackCount}`);
  L.push(`    re-plans      : ${metrics.replanCount}`);
  L.push(`    policy denials: ${metrics.denialCount}`);
  L.push(`    per-stage     : ${Object.entries(metrics.perStageMs).map(([k, v]) => `${k}=${v}ms`).join("  ")}`);
  L.push("");
  L.push(`  Decisions recorded: ${state.decisions.length}`);
  L.push("═══════════════════════════════════════════════════════════════");
  return L.join("\n");
}
