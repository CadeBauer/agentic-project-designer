import { describe, it, expect } from "vitest";
import { routeAfterVerify, verifyEdge, hasMoreSlices } from "../src/graph/routing.js";
import { loadConfig, type CreatorConfig } from "../src/config.js";
import type { CreatorState } from "../src/graph/state.js";
import type { Plan, VerifyResult } from "../src/types.js";

const cfg: CreatorConfig = loadConfig();

function plan(ids: string[]): Plan {
  return {
    revision: 0,
    replanReasons: [],
    slices: ids.map((id) => ({ id, title: id, observableEndState: "does a thing", status: "pending", files: [] })),
  };
}

function vr(sliceId: string, passed: boolean, failureKind: VerifyResult["failureKind"] = null): VerifyResult {
  return {
    sliceId,
    attempt: 1,
    newTestsPass: passed,
    baselinePreserved: true,
    passed,
    failureKind: passed ? null : failureKind,
    detail: passed ? "ok" : "boom",
  };
}

function state(over: Partial<CreatorState>): CreatorState {
  return {
    planDoc: plan(["slice-1", "slice-2", "slice-3"]),
    currentSliceIndex: 0,
    verifyResults: [],
    retries: {},
    replans: 0,
    replannedSlices: [],
    ...over,
  } as CreatorState;
}

describe("routeAfterVerify — the four branches", () => {
  it("branch 1 — pass → advance", () => {
    const s = state({ currentSliceIndex: 0, verifyResults: [vr("slice-1", true)] });
    expect(routeAfterVerify(s, cfg)).toBe("advance");
  });

  it("branch 2 — fail, retries < cap → retry", () => {
    const s = state({
      currentSliceIndex: 1,
      verifyResults: [vr("slice-2", false, "code")],
      retries: { "slice-2": 1 }, // cap is 2, so one retry left
    });
    expect(routeAfterVerify(s, cfg)).toBe("retry");
  });

  it("branch 3 — fail, retries exhausted, code defect → rollback", () => {
    const s = state({
      currentSliceIndex: 1,
      verifyResults: [vr("slice-2", false, "code")],
      retries: { "slice-2": 2 },
    });
    expect(routeAfterVerify(s, cfg)).toBe("rollback");
  });

  it("branch 4 — fail, retries exhausted, structural → replan", () => {
    const s = state({
      currentSliceIndex: 1,
      verifyResults: [vr("slice-2", false, "structural")],
      retries: { "slice-2": 2 },
    });
    expect(routeAfterVerify(s, cfg)).toBe("replan");
  });

  it("structural but already re-planned for this slice → falls through to rollback", () => {
    const s = state({
      currentSliceIndex: 1,
      verifyResults: [vr("slice-2", false, "structural")],
      retries: { "slice-2": 2 },
      replannedSlices: ["slice-2"],
    });
    expect(routeAfterVerify(s, cfg)).toBe("rollback");
  });

  it("structural but replan cap already spent → rollback", () => {
    const s = state({
      currentSliceIndex: 1,
      verifyResults: [vr("slice-2", false, "structural")],
      retries: { "slice-2": 2 },
      replans: cfg.replanCap,
    });
    expect(routeAfterVerify(s, cfg)).toBe("rollback");
  });
});

describe("verifyEdge — verdict → concrete next node", () => {
  it("advance with slices remaining → build", () => {
    const s = state({ currentSliceIndex: 0, verifyResults: [vr("slice-1", true)] });
    expect(verifyEdge(s, cfg)).toBe("build");
  });

  it("advance on the last slice → handoff", () => {
    const s = state({ currentSliceIndex: 2, verifyResults: [vr("slice-3", true)] });
    expect(verifyEdge(s, cfg)).toBe("handoff");
  });

  it("retry → build", () => {
    const s = state({ currentSliceIndex: 0, verifyResults: [vr("slice-1", false, "code")], retries: {} });
    expect(verifyEdge(s, cfg)).toBe("build");
  });

  it("rollback → rollback, replan → plan", () => {
    const rb = state({ currentSliceIndex: 0, verifyResults: [vr("slice-1", false, "code")], retries: { "slice-1": 2 } });
    expect(verifyEdge(rb, cfg)).toBe("rollback");
    const rp = state({ currentSliceIndex: 0, verifyResults: [vr("slice-1", false, "structural")], retries: { "slice-1": 2 } });
    expect(verifyEdge(rp, cfg)).toBe("plan");
  });
});

describe("hasMoreSlices", () => {
  it("is true mid-plan and false on the last slice", () => {
    expect(hasMoreSlices(state({ currentSliceIndex: 0 }))).toBe(true);
    expect(hasMoreSlices(state({ currentSliceIndex: 2 }))).toBe(false);
  });
});
