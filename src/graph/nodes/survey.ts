/**
 * Survey (brownfield only). Bounded repo read — dependency manifest, directory
 * tree, test config, and targeted intent-driven reads. NEVER whole-repo
 * ingestion. Also records the regression baseline: the pre-existing test suite's
 * result, captured before any slice runs.
 */
import { runAgentNode } from "../../agent/runAgentNode.js";
import { surveyFixture } from "../../agent/stubs/fixtures.js";
import { captureBaseline } from "../../verify/baseline.js";
import type { CreatorConfig } from "../../config.js";
import type { NodeBody } from "./withNode.js";
import { policyFor, denialEmitter } from "./shared.js";

export const survey =
  (config: CreatorConfig): NodeBody =>
  async (state, ctx) => {
    // Read-only tool allowlist — the bounded interface, even though stubbed.
    await runAgentNode({
      purpose: "survey",
      prompt:
        `Survey this repo for the intent "${state.intent}". Read ONLY: the dependency manifest, ` +
        `the directory tree, the test config, and files the intent points at. Do not ingest the whole repo.`,
      allowedTools: ["Read", "Glob", "Grep"],
      config,
      policy: policyFor(state, config),
      plannedFiles: [],
      onDenial: denialEmitter(ctx),
    });

    const surveyArtifact = surveyFixture(state.intent);
    ctx.emit({
      kind: "narration",
      message: `bounded survey: ${surveyArtifact.directoryTree.length} paths indexed, ${surveyArtifact.intentDrivenReads.length} targeted reads`,
    });

    const baseline = await captureBaseline({ targetRepoRoot: state.targetRepoRoot, mode: "brownfield" });
    ctx.emit({
      kind: "baseline",
      message: `regression baseline recorded — ${baseline.summary}`,
      data: { ran: baseline.ran, passed: baseline.passed, total: baseline.total, failed: baseline.failed },
    });

    return { surveyReport: surveyArtifact, baseline };
  };
