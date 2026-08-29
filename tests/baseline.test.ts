import { describe, it, expect } from "vitest";
import { compareRegression, toVerifyResult } from "../src/verify/baseline.js";
import type { BaselineResult } from "../src/types.js";

const brownfieldBaseline: BaselineResult = {
  ran: true,
  passed: true,
  total: 7,
  failed: 0,
  summary: "7 passed",
  capturedAt: "2026-08-28T00:00:00.000Z",
};

describe("compareRegression — two claims, never merged", () => {
  it("brownfield: baseline preserved + new tests pass → pass", () => {
    const c = compareRegression({ baseline: brownfieldBaseline, baselineStillPasses: true, newTestsPass: true });
    expect(c.verdict).toBe("pass");
    expect(c.baselinePreserved).toBe(true);
    expect(c.newTestsPass).toBe(true);
  });

  it("brownfield: baseline REGRESSED but new tests pass → fail (regression gate)", () => {
    const c = compareRegression({ baseline: brownfieldBaseline, baselineStillPasses: false, newTestsPass: true });
    expect(c.verdict).toBe("fail");
    expect(c.baselinePreserved).toBe(false);
    expect(c.newTestsPass).toBe(true);
    expect(c.detail).toMatch(/regress/i);
  });

  it("brownfield: baseline preserved but new tests fail → fail", () => {
    const c = compareRegression({ baseline: brownfieldBaseline, baselineStillPasses: true, newTestsPass: false });
    expect(c.verdict).toBe("fail");
    expect(c.baselinePreserved).toBe(true);
    expect(c.newTestsPass).toBe(false);
  });

  it("brownfield: both broken → fail, detail mentions both", () => {
    const c = compareRegression({ baseline: brownfieldBaseline, baselineStillPasses: false, newTestsPass: false });
    expect(c.verdict).toBe("fail");
    expect(c.detail).toMatch(/AND/);
  });

  it("greenfield: no baseline → collapses to 'do the new tests pass?'", () => {
    expect(compareRegression({ baseline: null, baselineStillPasses: false, newTestsPass: true }).verdict).toBe("pass");
    expect(compareRegression({ baseline: null, baselineStillPasses: true, newTestsPass: false }).verdict).toBe("fail");
  });

  it("greenfield baseline that did not run is treated as no baseline", () => {
    const notRun: BaselineResult = { ...brownfieldBaseline, ran: false };
    const c = compareRegression({ baseline: notRun, baselineStillPasses: false, newTestsPass: true });
    expect(c.verdict).toBe("pass");
    expect(c.baselinePreserved).toBe(true);
  });
});

describe("toVerifyResult", () => {
  it("keeps failureKind only when the verdict failed", () => {
    const pass = toVerifyResult("slice-1", 1, compareRegression({ baseline: null, baselineStillPasses: true, newTestsPass: true }), "code");
    expect(pass.passed).toBe(true);
    expect(pass.failureKind).toBeNull();

    const fail = toVerifyResult("slice-1", 2, compareRegression({ baseline: null, baselineStillPasses: true, newTestsPass: false }), "structural");
    expect(fail.passed).toBe(false);
    expect(fail.failureKind).toBe("structural");
  });
});
