/**
 * Config module: the retry cap, slice-count guard, model name, timeouts, and
 * workspace root. Everything tunable lives here so the graph and nodes stay thin.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Fault-injection switches used to rehearse the live demo. First-class, not test scaffolding. */
export interface FaultConfig {
  /** Slice id whose Verify fails every attempt and is classified as a code defect => retry, then rollback + safe-stop. */
  codeDefectSlice?: string;
  /** Slice id whose Verify fails every attempt and is classified as structural => retry, then re-plan. */
  structuralSlice?: string;
  /** Agent attempts a write outside the target repo during the first Build => guardrail denies, run continues. */
  outOfScopeWrite?: boolean;
  /** Brownfield only: a slice trips the regression gate by breaking the pre-existing suite. */
  baselineRegressionSlice?: string;
}

export interface CreatorConfig {
  /** Max Verify retries for a single slice before rollback / re-plan. */
  retryCap: number;
  /** Hard cap on how many slices a plan (or re-plan) may contain. */
  sliceCountGuard: number;
  /** How many times the whole plan may be revised before we stop trying. */
  replanCap: number;
  /** Model the Agent SDK nodes will use once the stubs are replaced. */
  model: string;
  /** Per Agent SDK invocation timeout. */
  agentTimeoutMs: number;
  /** Absolute path under which every target repo must live. */
  workspaceRoot: string;
  /** Absolute path to the creator's own source tree — always denied to agents. */
  creatorRoot: string;
  faults: FaultConfig;
}

export const DEFAULT_SLICE_ID = "slice-1";

export interface ConfigOverrides {
  workspaceRoot?: string;
  faults?: FaultConfig;
  model?: string;
}

export function loadConfig(overrides: ConfigOverrides = {}): CreatorConfig {
  // `src/` — the creator's own source tree, which agents must never touch.
  const creatorRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
  return {
    retryCap: 2,
    sliceCountGuard: 12,
    replanCap: 1,
    model: overrides.model ?? "claude-sonnet-4-5",
    agentTimeoutMs: 120_000,
    workspaceRoot: path.resolve(overrides.workspaceRoot ?? path.join(process.cwd(), "out")),
    creatorRoot,
    faults: overrides.faults ?? {},
  };
}
