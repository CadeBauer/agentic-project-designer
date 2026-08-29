/**
 * The regression baseline.
 *
 * At Survey (brownfield) we record the pre-existing test suite's result. A
 * brownfield slice cannot pass Verify unless BOTH: its new tests pass AND the
 * baseline still passes. The two are reported as SEPARATE claims — never merged
 * into one "tests pass".
 *
 * REAL later:  `captureBaseline` runs `npm test` in the target repo and parses
 *              the result. STUBBED now: returns a passing baseline (or a marked
 *              "n/a" for greenfield).
 */
import type { BaselineResult, VerifyResult } from "../types.js";

export interface CaptureBaselineInput {
  targetRepoRoot: string;
  mode: "greenfield" | "brownfield";
}

export async function captureBaseline(input: CaptureBaselineInput): Promise<BaselineResult> {
  void input.targetRepoRoot;
  if (input.mode === "greenfield") {
    return {
      ran: false,
      passed: true,
      total: 0,
      failed: 0,
      summary: "greenfield — no pre-existing suite to baseline",
      capturedAt: new Date().toISOString(),
    };
  }
  // STUB: replace with a real `npm test` run + parse.
  return {
    ran: true,
    passed: true,
    total: 7,
    failed: 0,
    summary: "pre-existing suite: 7 passed, 0 failed (stubbed capture)",
    capturedAt: new Date().toISOString(),
  };
}

export interface RegressionInput {
  baseline: BaselineResult | null;
  /** Did the pre-existing suite still pass after this slice's changes? */
  baselineStillPasses: boolean;
  /** Did the tests this slice added/changed pass? */
  newTestsPass: boolean;
}

export interface RegressionComparison {
  /** Claim 1, reported on its own. */
  newTestsPass: boolean;
  /** Claim 2, reported on its own. (Greenfield: always true — nothing to preserve.) */
  baselinePreserved: boolean;
  verdict: "pass" | "fail";
  detail: string;
}

/**
 * Compare against the baseline. Greenfield (baseline null or not run) collapses
 * to "do the new tests pass?". Brownfield requires BOTH claims.
 */
export function compareRegression(input: RegressionInput): RegressionComparison {
  const isBrownfield = input.baseline?.ran === true;
  const baselinePreserved = isBrownfield ? input.baselineStillPasses : true;
  const verdict: "pass" | "fail" =
    input.newTestsPass && baselinePreserved ? "pass" : "fail";

  let detail: string;
  if (verdict === "pass") {
    detail = isBrownfield
      ? "new tests pass; pre-existing suite still passes"
      : "new tests pass (no baseline to preserve)";
  } else if (!input.newTestsPass && !baselinePreserved) {
    detail = "new tests fail AND the pre-existing suite regressed";
  } else if (!baselinePreserved) {
    detail = "new tests pass BUT this slice regressed the pre-existing suite";
  } else {
    detail = "pre-existing suite intact BUT this slice's new tests fail";
  }
  return { newTestsPass: input.newTestsPass, baselinePreserved, verdict, detail };
}

/** Convenience: fold a comparison into the two-claim VerifyResult shape. */
export function toVerifyResult(
  sliceId: string,
  attempt: number,
  cmp: RegressionComparison,
  failureKind: "code" | "structural" | null,
): VerifyResult {
  return {
    sliceId,
    attempt,
    newTestsPass: cmp.newTestsPass,
    baselinePreserved: cmp.baselinePreserved,
    passed: cmp.verdict === "pass",
    failureKind: cmp.verdict === "pass" ? null : failureKind,
    detail: cmp.detail,
  };
}
