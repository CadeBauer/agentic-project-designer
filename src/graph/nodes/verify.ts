/**
 * Verify. Produces a two-claim VerifyResult for the current slice/attempt:
 *   claim 1 — the tests this slice added/changed pass
 *   claim 2 — the pre-existing suite still passes (brownfield; greenfield => n/a)
 * The two are reported SEPARATELY and never merged into one "tests pass".
 *
 * Stubbed: the pass/fail and its classification come from the fault config.
 */
import { compareRegression, toVerifyResult } from "../../verify/baseline.js";
import { currentSlice } from "../routing.js";
import { verifyFaultFor } from "../../agent/stubs/faults.js";
import type { CreatorConfig } from "../../config.js";
import type { NodeBody } from "./withNode.js";

export const verify =
  (config: CreatorConfig): NodeBody =>
  async (state, ctx) => {
    const slice = currentSlice(state)!;
    const attempt = (state.retries[slice.id] ?? 0) + 1;

    const fault = verifyFaultFor(config.faults, slice.id);
    // A plain code/structural fault fails the new tests. A baseline-regression
    // fault leaves the new tests passing but breaks the pre-existing suite.
    const newTestsPass = fault.fails ? fault.regressesBaseline : true;
    const baselineStillPasses = !(fault.fails && fault.regressesBaseline);

    const cmp = compareRegression({
      baseline: state.baseline,
      baselineStillPasses,
      newTestsPass,
    });
    const result = toVerifyResult(slice.id, attempt, cmp, fault.kind);

    ctx.emit({
      kind: "verify",
      message: `verify ${slice.id} attempt ${attempt}: ${cmp.verdict.toUpperCase()} — ${cmp.detail}`,
      data: {
        // Two separate claims — deliberately not collapsed.
        newTestsPass: result.newTestsPass,
        baselinePreserved: result.baselinePreserved,
        failureKind: result.failureKind,
      },
    });

    const slices = result.passed
      ? state.planDoc!.slices.map((s) => (s.id === slice.id ? { ...s, status: "passed" as const } : s))
      : state.planDoc!.slices;

    return { verifyResults: [result], planDoc: { ...state.planDoc!, slices } };
  };
