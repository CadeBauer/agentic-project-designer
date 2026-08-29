/**
 * Runtime wrapper around every node:
 *   - checks the node's DATA-defined entry condition (emits a `condition` event)
 *   - emits `stage:enter`
 *   - runs the thin node body with a scoped context
 *   - emits `stage:exit` with a real duration
 *   - checks the exit condition against the merged state
 *   - folds per-node trace events and timings into the returned state update
 *
 * A `GraphInterrupt` thrown by `interrupt()` inside a body propagates untouched
 * (never caught here) so LangGraph can pause the graph.
 */
import { isGraphBubbleUp } from "@langchain/langgraph";
import type { CreatorConfig } from "../../config.js";
import { bus } from "../../trace/emit.js";
import type { TraceEvent } from "../../types.js";
import type { PathScopePolicy } from "../../agent/guardrail.js";
import { nodeConditions } from "../conditions.js";
import type { CreatorState, CreatorUpdate } from "../state.js";

export interface NodeContext {
  node: string;
  config: CreatorConfig;
  policy: (s: CreatorState) => PathScopePolicy;
  emit: (e: Omit<Parameters<typeof bus.emit>[0], "node">) => TraceEvent;
  events: TraceEvent[];
}

export type NodeBody = (state: CreatorState, ctx: NodeContext) => Promise<CreatorUpdate>;

export class ConditionViolation extends Error {}

function makeCtx(node: string, config: CreatorConfig, policy: NodeContext["policy"]): NodeContext {
  const events: TraceEvent[] = [];
  const emit: NodeContext["emit"] = (e) => {
    const evt = bus.emit({ ...e, node });
    events.push(evt);
    return evt;
  };
  return { node, config, policy, emit, events };
}

export function withNode(node: string, body: NodeBody, config: CreatorConfig, policy: NodeContext["policy"]) {
  const conditions = nodeConditions[node];

  return async function wrapped(state: CreatorState): Promise<CreatorUpdate> {
    const ctx = makeCtx(node, config, policy);

    if (conditions) {
      const ok = conditions.entry.check(state);
      ctx.emit({
        kind: "condition",
        message: `entry ${ok ? "MET" : "NOT MET"}: ${conditions.entry.describe}`,
        data: { phase: "entry", ok },
        quiet: ok,
      });
      if (!ok) {
        throw new ConditionViolation(`[${node}] entry condition not met: ${conditions.entry.describe}`);
      }
    }

    ctx.emit({ kind: "stage:enter", message: `→ ${node}` });
    const t0 = Date.now();

    let update: CreatorUpdate;
    try {
      update = await body(state, ctx);
    } catch (err) {
      if (isGraphBubbleUp(err)) throw err; // interrupt() / Command bubbling — leave it alone
      throw err;
    }

    const durationMs = Date.now() - t0;
    ctx.emit({ kind: "stage:exit", message: `✓ ${node} (${durationMs}ms)`, data: { durationMs } });

    if (conditions) {
      const merged = { ...state, ...update } as CreatorState;
      const ok = conditions.exit.check(merged);
      ctx.emit({
        kind: "condition",
        message: `exit ${ok ? "MET" : "NOT MET"}: ${conditions.exit.describe}`,
        data: { phase: "exit", ok },
        quiet: ok,
      });
      if (!ok) {
        throw new ConditionViolation(`[${node}] exit condition not met: ${conditions.exit.describe}`);
      }
    }

    return {
      ...update,
      traceEvents: ctx.events,
      timings: { [node]: (state.timings[node] ?? 0) + durationMs },
    };
  };
}
