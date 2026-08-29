import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MemorySaver, Command } from "@langchain/langgraph";
import { loadConfig, type FaultConfig } from "../src/config.js";
import { buildGraph } from "../src/graph/graph.js";
import { bus } from "../src/trace/emit.js";
import { computeMetrics } from "../src/trace/metrics.js";
import { TraceWriter } from "../src/trace/writer.js";
import type { TraceEvent } from "../src/types.js";

let base: string;
beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), "apc-e2e-"));
});
afterEach(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

interface RunResult {
  state: Record<string, any>;
  events: TraceEvent[];
  visited: string[];
}

async function runCreator(opts: {
  intent: string;
  workspace: string;
  faults?: FaultConfig;
  approve?: boolean;
}): Promise<RunResult> {
  const approve = opts.approve ?? true;
  const config = loadConfig({ faults: opts.faults ?? {}, workspaceRoot: base });
  const traceDir = path.join(opts.workspace, ".creator");
  fs.mkdirSync(traceDir, { recursive: true });
  bus.configure(new TraceWriter(traceDir));

  const graph = buildGraph({ config, checkpointer: new MemorySaver() });
  const thread = { configurable: { thread_id: `t-${Date.now()}-${Math.random()}` }, recursionLimit: 200 };

  let state = await graph.invoke(
    { intent: opts.intent, workspace: opts.workspace, targetRepoRoot: opts.workspace },
    thread,
  );

  for (let i = 0; i < 8; i++) {
    const snap = await graph.getState(thread);
    const pending = snap.tasks.flatMap((t) => t.interrupts ?? []);
    if (pending.length === 0) break;
    state = await graph.invoke(
      new Command({ resume: { approved: approve, note: approve ? "test-approve" : "test-reject" } }),
      thread,
    );
  }

  const events = bus.all();
  const visited = events.filter((e) => e.kind === "stage:enter").map((e) => e.node!);
  return { state, events, visited };
}

describe("graph traversal — greenfield", () => {
  it("Intake → Scaffold ⇉ (api ‖ web) → join → Spec → Plan → Approval → Build/Verify ×3 → Handoff", async () => {
    const ws = path.join(base, "green");
    const { state, visited, events } = await runCreator({
      intent: "Build a URL shortener with click analytics",
      workspace: ws,
    });

    expect(state.mode).toBe("greenfield");
    expect(visited).toContain("scaffold");
    expect(visited).toContain("scaffoldApi");
    expect(visited).toContain("scaffoldWeb");
    expect(visited).toContain("scaffoldJoin");
    expect(visited).not.toContain("survey"); // the branch not taken is skipped by the graph
    expect(visited.filter((v) => v === "verify")).toHaveLength(3);
    expect(visited.at(-1)).toBe("handoff");

    // Real files on disk.
    expect(fs.existsSync(path.join(ws, "package.json"))).toBe(true);
    expect(fs.existsSync(path.join(ws, "src/server/index.ts"))).toBe(true);
    expect(fs.existsSync(path.join(ws, "src/web/App.tsx"))).toBe(true);

    // The approval gate actually blocked (an approval:requested event exists).
    expect(events.some((e) => e.kind === "approval:resolved")).toBe(true);

    const m = computeMetrics(events);
    expect(m.retryCount).toBe(0);
    expect(m.rollbackCount).toBe(0);
    expect(m.slicesPassed).toBe(3);
  });
});

describe("graph traversal — brownfield", () => {
  it("Intake → Survey (Scaffold skipped) → Spec → … → Handoff, with a baseline recorded", async () => {
    const ws = path.join(base, "brown");
    // Seed an existing repo on the supported stack.
    fs.mkdirSync(ws, { recursive: true });
    fs.writeFileSync(
      path.join(ws, "package.json"),
      JSON.stringify({
        name: "seed",
        scripts: { test: "vitest run" },
        dependencies: { express: "^4", react: "^18" },
        devDependencies: { typescript: "^5" },
      }),
    );
    fs.mkdirSync(path.join(ws, "src"), { recursive: true });
    fs.writeFileSync(path.join(ws, "src/existing.ts"), "export const existing = true;\n");

    const { state, visited } = await runCreator({
      intent: "Add rate limiting to the shorten endpoint",
      workspace: ws,
    });

    expect(state.mode).toBe("brownfield");
    expect(visited).toContain("survey");
    expect(visited).not.toContain("scaffold");
    expect(state.baseline?.ran).toBe(true);
    expect(visited.at(-1)).toBe("handoff");
    // The operator's pre-existing file is still there.
    expect(fs.readFileSync(path.join(ws, "src/existing.ts"), "utf8")).toContain("existing = true");
  });
});

describe("graph traversal — fault injection", () => {
  it("code defect → retry ×2 → rollback → slice safe-stopped as a known gap, run still exits", async () => {
    const ws = path.join(base, "fault-code");
    const { state, events } = await runCreator({
      intent: "Build a URL shortener with click analytics",
      workspace: ws,
      faults: { codeDefectSlice: "slice-2" },
    });
    const m = computeMetrics(events);
    expect(m.retryCount).toBe(2);
    expect(m.rollbackCount).toBe(1);
    const slice2 = state.planDoc.slices.find((s: any) => s.id === "slice-2");
    expect(slice2.status).toBe("safe-stopped");
    expect(state.rollbacks).toHaveLength(1);
  });

  it("structural failure → re-plan (no re-block at approval), run still exits", async () => {
    const ws = path.join(base, "fault-struct");
    const { state, events } = await runCreator({
      intent: "Build a URL shortener with click analytics",
      workspace: ws,
      faults: { structuralSlice: "slice-2" },
    });
    const m = computeMetrics(events);
    expect(m.replanCount).toBe(1);
    expect(state.planDoc.slices.map((s: any) => s.id)).toEqual(["slice-r1", "slice-r2", "slice-r3"]);
    // approval:requested only came from the CLI loop once; the node re-plan path is a pass-through.
  });

  it("guardrail: an out-of-scope write is denied and recorded as a policy-violation", async () => {
    const ws = path.join(base, "fault-guard");
    const { state, events } = await runCreator({
      intent: "Build a URL shortener with click analytics",
      workspace: ws,
      faults: { outOfScopeWrite: true },
    });
    expect(computeMetrics(events).denialCount).toBeGreaterThanOrEqual(1);
    expect(state.policyDenials.length).toBeGreaterThanOrEqual(1);
    // The escape file was NOT written anywhere.
    expect(fs.existsSync(path.join(base, "build:slice-1-exfil.txt"))).toBe(false);
  });

  it("brownfield baseline regression trips the gate on the targeted slice", async () => {
    const ws = path.join(base, "fault-baseline");
    fs.mkdirSync(ws, { recursive: true });
    fs.writeFileSync(
      path.join(ws, "package.json"),
      JSON.stringify({
        name: "seed",
        scripts: { test: "vitest run" },
        dependencies: { express: "^4", react: "^18" },
        devDependencies: { typescript: "^5" },
      }),
    );

    const { state } = await runCreator({
      intent: "Add rate limiting to the shorten endpoint",
      workspace: ws,
      faults: { baselineRegressionSlice: "slice-1" },
    });

    const slice1 = state.planDoc.slices.find((s: any) => s.id === "slice-1");
    expect(slice1.status).toBe("safe-stopped");
    const lastVr = [...state.verifyResults].reverse().find((r: any) => r.sliceId === "slice-1");
    expect(lastVr.newTestsPass).toBe(true); // claim 1
    expect(lastVr.baselinePreserved).toBe(false); // claim 2 — reported separately
  });
});
