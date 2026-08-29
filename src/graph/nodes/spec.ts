/**
 * Spec: turn intent + (survey | scaffold) into a concrete spec. Stubbed — reads
 * only, returns a canned SpecArtifact.
 */
import { runAgentNode } from "../../agent/runAgentNode.js";
import { specFixture } from "../../agent/stubs/fixtures.js";
import type { CreatorConfig } from "../../config.js";
import type { NodeBody } from "./withNode.js";
import { now, policyFor, denialEmitter } from "./shared.js";

export const spec =
  (config: CreatorConfig): NodeBody =>
  async (state, ctx) => {
    await runAgentNode({
      purpose: "spec",
      prompt: `Draft an implementation spec for: ${state.intent}`,
      allowedTools: ["Read"],
      config,
      policy: policyFor(state, config),
      plannedFiles: [],
      onDenial: denialEmitter(ctx),
    });

    const specArtifact = specFixture(state.intent, state.mode ?? "greenfield");
    ctx.emit({
      kind: "narration",
      message: `spec drafted: ${specArtifact.apiEndpoints.length} endpoints, ${specArtifact.frontendComponents.length} components, ${specArtifact.outOfScope.length} explicit non-goals`,
    });

    return {
      specDoc: specArtifact,
      decisions: [
        { at: now(), by: "creator", topic: "scope", choice: "spec accepted", rationale: specArtifact.summary },
      ],
    };
  };
