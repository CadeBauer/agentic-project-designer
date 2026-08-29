/**
 * Intake: derive the run mode from the workspace (never a flag), resolve the
 * clarifying Q&A, and select the greenfield/brownfield branch. Brownfield input
 * that isn't the supported stack is rejected here with a clear reason.
 */
import { deriveMode } from "../../mode.js";
import { clarificationFixture } from "../../agent/stubs/fixtures.js";
import type { CreatorConfig } from "../../config.js";
import type { NodeBody } from "./withNode.js";
import { now } from "./shared.js";

export const intake =
  (_config: CreatorConfig): NodeBody =>
  async (state, ctx) => {
    const res = deriveMode(state.workspace, { cwd: process.cwd() });
    ctx.emit({
      kind: "decision",
      message: `mode derived by inspecting the workspace: ${res.kind}`,
      data: { kind: res.kind, reason: res.reason },
    });

    if (res.kind === "reject") {
      ctx.emit({ kind: "reject", message: `run REJECTED at Intake: ${res.reason}` });
      return { rejection: { reason: res.reason }, targetRepoRoot: res.targetRepoRoot, planApproved: false };
    }

    const clarifications = clarificationFixture(state.intent, res.kind);
    ctx.emit({ kind: "narration", message: `clarifying Q&A resolved (${clarifications.length} exchanges)` });
    ctx.emit({
      kind: "branch:selected",
      message:
        res.kind === "greenfield"
          ? "greenfield → Scaffold  (Survey is skipped by the graph this run)"
          : "brownfield → Survey  (Scaffold is skipped by the graph this run)",
      data: { taken: res.kind === "greenfield" ? "scaffold" : "survey" },
    });

    return {
      mode: res.kind,
      targetRepoRoot: res.targetRepoRoot,
      clarifications,
      decisions: [
        { at: now(), by: "creator", topic: "run mode", choice: res.kind, rationale: res.reason },
      ],
    };
  };
