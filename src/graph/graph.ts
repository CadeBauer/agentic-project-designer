/**
 * Node + edge wiring — the ONE place transition logic lives. This file should
 * read like the diagram:
 *
 *   Intake → [repo exists in workspace?]
 *              ├─ no  → Scaffold ⇉ (api ‖ web) → join ─┐
 *              └─ yes → Survey ───────────────────────┤
 *                                                     ↓
 *   Spec → Plan → [Approval Gate] → Build(slice n) → Verify → …loop… → Handoff
 *
 * Layer boundary: this file decides WHAT happens next and WHY. The Claude Agent
 * SDK (making it happen on disk / in a terminal) is invoked only inside nodes,
 * via `runAgentNode`. No transition logic ever lives in an agent prompt.
 */
import { StateGraph, START, END, type MemorySaver } from "@langchain/langgraph";
import type { CreatorConfig } from "../config.js";
import type { PathScopePolicy } from "../agent/guardrail.js";
import { CreatorAnnotation, type CreatorState } from "./state.js";
import { withNode } from "./nodes/withNode.js";
import { intakeEdge, rollbackEdge, verifyEdge } from "./routing.js";

import { intake } from "./nodes/intake.js";
import { scaffold, scaffoldApi, scaffoldJoin, scaffoldWeb } from "./nodes/scaffold.js";
import { survey } from "./nodes/survey.js";
import { spec } from "./nodes/spec.js";
import { plan } from "./nodes/plan.js";
import { approval } from "./nodes/approval.js";
import { build } from "./nodes/build.js";
import { verify } from "./nodes/verify.js";
import { rollback } from "./nodes/rollback.js";
import { handoff } from "./nodes/handoff.js";

export interface GraphContext {
  config: CreatorConfig;
  checkpointer: MemorySaver;
}

export function buildGraph(ctx: GraphContext) {
  const cfg = ctx.config;
  const policy = (s: CreatorState): PathScopePolicy => ({
    targetRepoRoot: s.targetRepoRoot,
    workspaceRoot: cfg.workspaceRoot,
    creatorRoot: cfg.creatorRoot,
  });
  const N = (name: string, body: ReturnType<typeof intake>) => withNode(name, body, cfg, policy);

  const graph = new StateGraph(CreatorAnnotation)
    .addNode("intake", N("intake", intake(cfg)))
    .addNode("scaffold", N("scaffold", scaffold(cfg)))
    .addNode("scaffoldApi", N("scaffoldApi", scaffoldApi(cfg)))
    .addNode("scaffoldWeb", N("scaffoldWeb", scaffoldWeb(cfg)))
    .addNode("scaffoldJoin", N("scaffoldJoin", scaffoldJoin(cfg)))
    .addNode("survey", N("survey", survey(cfg)))
    .addNode("spec", N("spec", spec(cfg)))
    .addNode("plan", N("plan", plan(cfg)))
    .addNode("approval", N("approval", approval(cfg)))
    .addNode("build", N("build", build(cfg)))
    .addNode("verify", N("verify", verify(cfg)))
    .addNode("rollback", N("rollback", rollback(cfg)))
    .addNode("handoff", N("handoff", handoff(cfg)));

  graph.addEdge(START, "intake");

  // Intake's branch — driven purely by derived mode (never a flag).
  graph.addConditionalEdges("intake", (s: CreatorState) => intakeEdge(s), {
    scaffold: "scaffold",
    survey: "survey",
    handoff: "handoff",
  });

  // Greenfield: genuine fan-out into two concurrent branches + an explicit join.
  graph.addEdge("scaffold", "scaffoldApi");
  graph.addEdge("scaffold", "scaffoldWeb");
  graph.addEdge(["scaffoldApi", "scaffoldWeb"], "scaffoldJoin");
  graph.addEdge("scaffoldJoin", "spec");

  // Brownfield: straight to Spec.
  graph.addEdge("survey", "spec");

  graph.addEdge("spec", "plan");
  graph.addEdge("plan", "approval");

  // Approval is the only blocking gate; a rejected plan aborts to Handoff.
  graph.addConditionalEdges("approval", (s: CreatorState) => (s.planApproved ? "build" : "handoff"), {
    build: "build",
    handoff: "handoff",
  });

  graph.addEdge("build", "verify");

  // The four conditional edges out of Verify.
  graph.addConditionalEdges("verify", (s: CreatorState) => verifyEdge(s, cfg), {
    build: "build", // pass → next slice, OR fail+retries<cap → retry same slice
    rollback: "rollback", // fail, retries exhausted, code defect
    plan: "plan", // fail, retries exhausted, structural → re-plan
    handoff: "handoff", // pass, slices exhausted
  });

  // After a rollback, continue to the next slice (or Handoff if none remain).
  graph.addConditionalEdges("rollback", (s: CreatorState) => rollbackEdge(s), {
    build: "build",
    handoff: "handoff",
  });

  graph.addEdge("handoff", END);

  return graph.compile({ checkpointer: ctx.checkpointer });
}
