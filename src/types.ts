/**
 * Shared domain types for the Agentic Project Creator.
 *
 * These describe the *artifacts* that flow through graph state. The graph state
 * channels themselves live in `src/graph/state.ts`.
 */

export type Mode = "greenfield" | "brownfield";

export type SliceStatus = "pending" | "building" | "passed" | "safe-stopped";

/** A single unit of work in the plan. */
export interface Slice {
  id: string;
  title: string;
  /** The observable end state that makes this slice "done" — checked at Verify. */
  observableEndState: string;
  status: SliceStatus;
  /**
   * Files this slice is expected to write. In the stub these are canned; when the
   * stub is replaced with a real Agent SDK call the agent decides the file set.
   */
  files: PlannedFile[];
}

export interface PlannedFile {
  /** Repo-relative path. */
  path: string;
  contents: string;
}

export interface Plan {
  revision: number;
  slices: Slice[];
  /** Why each re-plan happened, most recent last. */
  replanReasons: string[];
}

/** Bounded survey of an existing repo. Never whole-repo ingestion. */
export interface SurveyArtifact {
  dependencyManifest: Record<string, string>;
  directoryTree: string[];
  testConfig: { runner: string; testScript: string; testGlobs: string[] };
  /** Reads targeted by the intent, not an index of everything. */
  intentDrivenReads: Array<{ path: string; why: string; excerpt: string }>;
}

export interface SpecArtifact {
  summary: string;
  apiEndpoints: Array<{ method: string; path: string; purpose: string }>;
  frontendComponents: Array<{ name: string; purpose: string }>;
  nonFunctional: string[];
  outOfScope: string[];
}

export interface Decision {
  at: string;
  by: "creator" | "operator";
  topic: string;
  choice: string;
  rationale: string;
}

export interface BaselineResult {
  /** Did the pre-existing suite actually run? (Greenfield: false — nothing to run.) */
  ran: boolean;
  passed: boolean;
  total: number;
  failed: number;
  summary: string;
  capturedAt: string;
}

/**
 * The two regression claims are reported SEPARATELY and never merged into one
 * "tests pass".
 */
export interface VerifyResult {
  sliceId: string;
  attempt: number;
  /** Claim 1: the tests this slice added/changed pass. */
  newTestsPass: boolean;
  /** Claim 2: the pre-existing suite still passes (brownfield only; greenfield => true/n-a). */
  baselinePreserved: boolean;
  /** Overall verdict derived from the two claims above. */
  passed: boolean;
  /**
   * Only meaningful when `passed` is false. "code" => defect in this slice's
   * changes (=> rollback). "structural" => the plan itself was wrong (=> re-plan).
   */
  failureKind: "code" | "structural" | null;
  detail: string;
}

export interface FileSnapshot {
  /** Repo-relative path. */
  path: string;
  sha256: string;
  /** Distinguishes the three restore cases: modified / created / deleted. */
  existedBefore: boolean;
}

export interface SliceSnapshot {
  sliceId: string;
  /** Absolute path to `.creator/snapshots/<sliceId>/` where pre-image bytes live. */
  dir: string;
  files: FileSnapshot[];
  takenAt: string;
}

export interface RestoreReport {
  restored: string[];
  deleted: string[];
  unchanged: string[];
}

export interface RollbackRecord {
  sliceId: string;
  reason: string;
  report: RestoreReport;
  at: string;
}

export interface PolicyDenial {
  at: string;
  tool: string;
  attemptedPath: string;
  resolvedPath?: string;
  reason: string;
  /** Where in the run it happened, for the trace. */
  node?: string;
}

export interface WrittenFile {
  path: string;
  bytes: number;
}

/** One line in run-trace.jsonl. The trace is the durable record; state is live. */
export interface TraceEvent {
  seq: number;
  ts: string;
  elapsedMs: number;
  kind: TraceEventKind;
  node?: string;
  message: string;
  data?: Record<string, unknown>;
}

export type TraceEventKind =
  | "run:start"
  | "run:end"
  | "stage:enter"
  | "stage:exit"
  | "condition"
  | "branch:selected"
  | "decision"
  | "approval:requested"
  | "approval:resolved"
  | "retry"
  | "rollback"
  | "replan"
  | "policy-violation"
  | "verify"
  | "baseline"
  | "snapshot"
  | "metrics"
  | "narration"
  | "reject";

export interface Metrics {
  totalElapsedMs: number;
  perStageMs: Record<string, number>;
  retryCount: number;
  rollbackCount: number;
  replanCount: number;
  denialCount: number;
  slicesTotal: number;
  slicesPassed: number;
  slicesSafeStopped: number;
}
