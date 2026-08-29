/**
 * Metrics roll-up — computed from the trace, never estimated.
 */
import type { Metrics, TraceEvent } from "../types.js";

export function computeMetrics(events: TraceEvent[]): Metrics {
  const start = events.find((e) => e.kind === "run:start");
  const end = [...events].reverse().find((e) => e.kind === "run:end");
  const first = events[0];
  const last = events[events.length - 1];

  const totalElapsedMs =
    start && end
      ? end.elapsedMs - start.elapsedMs
      : first && last
        ? last.elapsedMs - first.elapsedMs
        : 0;

  const perStageMs: Record<string, number> = {};
  const openEnters = new Map<string, number>();
  for (const e of events) {
    if (!e.node) continue;
    if (e.kind === "stage:enter") {
      openEnters.set(e.node, e.elapsedMs);
    } else if (e.kind === "stage:exit") {
      const enteredAt = openEnters.get(e.node);
      if (enteredAt !== undefined) {
        perStageMs[e.node] = (perStageMs[e.node] ?? 0) + (e.elapsedMs - enteredAt);
        openEnters.delete(e.node);
      }
    }
  }

  const count = (kind: TraceEvent["kind"]) => events.filter((e) => e.kind === kind).length;

  const metricsEvent = [...events].reverse().find((e) => e.kind === "metrics");
  const slicesTotal = Number(metricsEvent?.data?.slicesTotal ?? 0);
  const slicesPassed = Number(metricsEvent?.data?.slicesPassed ?? 0);
  const slicesSafeStopped = Number(metricsEvent?.data?.slicesSafeStopped ?? 0);

  return {
    totalElapsedMs,
    perStageMs,
    retryCount: count("retry"),
    rollbackCount: count("rollback"),
    replanCount: count("replan"),
    denialCount: count("policy-violation"),
    slicesTotal,
    slicesPassed,
    slicesSafeStopped,
  };
}
