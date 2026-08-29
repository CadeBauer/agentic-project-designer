import type { CreatorConfig } from "../../config.js";
import type { PathScopePolicy } from "../../agent/guardrail.js";
import type { PolicyDenial } from "../../types.js";
import type { CreatorState } from "../state.js";
import type { NodeContext } from "./withNode.js";

export function policyFor(state: CreatorState, config: CreatorConfig): PathScopePolicy {
  return {
    targetRepoRoot: state.targetRepoRoot,
    workspaceRoot: config.workspaceRoot,
    creatorRoot: config.creatorRoot,
  };
}

export const now = () => new Date().toISOString();

/**
 * Every guardrail denial becomes a `policy-violation` trace event (and the
 * metrics roll-up counts those). Pass this as `onDenial` into `runAgentNode`.
 */
export function denialEmitter(ctx: NodeContext): (d: PolicyDenial) => void {
  return (d) =>
    ctx.emit({
      kind: "policy-violation",
      message: `guardrail DENIED ${d.tool} → ${d.attemptedPath}  (${d.reason})`,
      data: { tool: d.tool, attemptedPath: d.attemptedPath, resolvedPath: d.resolvedPath },
    });
}
