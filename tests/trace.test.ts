import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TraceWriter, renderMarkdown } from "../src/trace/writer.js";
import { computeMetrics } from "../src/trace/metrics.js";
import type { TraceEvent } from "../src/types.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "apc-trace-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function ev(over: Partial<TraceEvent>): TraceEvent {
  return { seq: 0, ts: "2026-08-28T00:00:00.000Z", elapsedMs: 0, kind: "narration", message: "m", ...over };
}

describe("trace round-trip", () => {
  it("every appended event reads back byte-for-byte equal after JSON.parse", () => {
    const writer = new TraceWriter(dir);
    const events: TraceEvent[] = [
      ev({ seq: 0, kind: "run:start", message: "start", elapsedMs: 0, data: { intent: "x", nested: { a: [1, 2, 3] } } }),
      ev({ seq: 1, kind: "stage:enter", node: "intake", message: "→ intake", elapsedMs: 5 }),
      ev({ seq: 2, kind: "policy-violation", node: "build", message: "denied", elapsedMs: 12, data: { tool: "Write" } }),
      ev({ seq: 3, kind: "run:end", message: "done", elapsedMs: 99 }),
    ];
    for (const e of events) writer.append(e);

    const back = writer.read();
    expect(back).toEqual(events);
  });

  it("the run can be reconstructed from the jsonl file alone", () => {
    const writer = new TraceWriter(dir);
    writer.append(ev({ seq: 0, kind: "run:start", message: "s", elapsedMs: 0 }));
    writer.append(ev({ seq: 1, kind: "retry", message: "r", elapsedMs: 10 }));
    writer.append(ev({ seq: 2, kind: "run:end", message: "e", elapsedMs: 20 }));

    const raw = fs.readFileSync(writer.jsonlPath, "utf8").trim().split("\n");
    expect(raw).toHaveLength(3);
    expect(JSON.parse(raw[1]!).kind).toBe("retry");
  });

  it("markdown render includes the metrics table and timeline", () => {
    const events = [
      ev({ seq: 0, kind: "run:start", message: "s", elapsedMs: 0, data: { intent: "build x", workspace: "out/x" } }),
      ev({ seq: 1, kind: "stage:enter", node: "intake", message: "e", elapsedMs: 1 }),
      ev({ seq: 2, kind: "stage:exit", node: "intake", message: "x", elapsedMs: 4 }),
      ev({ seq: 3, kind: "run:end", message: "e", elapsedMs: 10, data: { mode: "greenfield" } }),
    ];
    const md = renderMarkdown(events, computeMetrics(events));
    expect(md).toMatch(/# Run Trace/);
    expect(md).toMatch(/## Metrics/);
    expect(md).toMatch(/## Timeline/);
    expect(md).toMatch(/intake/);
  });
});

describe("metrics arithmetic — computed from the trace, not estimated", () => {
  const events: TraceEvent[] = [
    ev({ seq: 0, kind: "run:start", elapsedMs: 0, message: "s" }),
    ev({ seq: 1, kind: "stage:enter", node: "build", elapsedMs: 100, message: "e" }),
    ev({ seq: 2, kind: "stage:exit", node: "build", elapsedMs: 250, message: "x" }), // 150ms
    ev({ seq: 3, kind: "retry", node: "build", elapsedMs: 260, message: "r" }),
    ev({ seq: 4, kind: "stage:enter", node: "build", elapsedMs: 260, message: "e" }),
    ev({ seq: 5, kind: "stage:exit", node: "build", elapsedMs: 300, message: "x" }), // +40ms => 190
    ev({ seq: 6, kind: "stage:enter", node: "verify", elapsedMs: 300, message: "e" }),
    ev({ seq: 7, kind: "stage:exit", node: "verify", elapsedMs: 310, message: "x" }), // 10ms
    ev({ seq: 8, kind: "policy-violation", node: "build", elapsedMs: 305, message: "d" }),
    ev({ seq: 9, kind: "rollback", node: "rollback", elapsedMs: 320, message: "rb" }),
    ev({ seq: 10, kind: "replan", node: "plan", elapsedMs: 330, message: "rp" }),
    ev({ seq: 11, kind: "metrics", elapsedMs: 340, message: "m", data: { slicesTotal: 3, slicesPassed: 2, slicesSafeStopped: 1 } }),
    ev({ seq: 12, kind: "run:end", elapsedMs: 350, message: "e" }),
  ];

  it("sums per-stage durations across re-entries", () => {
    const m = computeMetrics(events);
    expect(m.perStageMs.build).toBe(190);
    expect(m.perStageMs.verify).toBe(10);
  });

  it("counts retries, rollbacks, replans, denials", () => {
    const m = computeMetrics(events);
    expect(m.retryCount).toBe(1);
    expect(m.rollbackCount).toBe(1);
    expect(m.replanCount).toBe(1);
    expect(m.denialCount).toBe(1);
  });

  it("total elapsed is run:end - run:start", () => {
    expect(computeMetrics(events).totalElapsedMs).toBe(350);
  });

  it("reads slice counts from the metrics event", () => {
    const m = computeMetrics(events);
    expect(m.slicesTotal).toBe(3);
    expect(m.slicesPassed).toBe(2);
    expect(m.slicesSafeStopped).toBe(1);
  });
});
