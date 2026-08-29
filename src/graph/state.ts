/**
 * Typed graph state channels.
 *
 * Reducer channels are used wherever more than one node (or a parallel branch)
 * can contribute — LangGraph throws on concurrent writes to a plain LastValue.
 */
import { Annotation } from "@langchain/langgraph";
import type {
  BaselineResult,
  Decision,
  Mode,
  Plan,
  PolicyDenial,
  RollbackRecord,
  SliceSnapshot,
  SpecArtifact,
  SurveyArtifact,
  TraceEvent,
  VerifyResult,
} from "../types.js";

const appendUnique = <T>(key: (x: T) => string) => ({
  reducer: (a: T[], b: T[]) => {
    const seen = new Set(a.map(key));
    return [...a, ...b.filter((x) => !seen.has(key(x)))];
  },
  default: (): T[] => [],
});

const concat = <T>() => ({
  reducer: (a: T[], b: T[]) => a.concat(b),
  default: (): T[] => [],
});

const merge = <V>() => ({
  reducer: (a: Record<string, V>, b: Record<string, V>) => ({ ...a, ...b }),
  default: (): Record<string, V> => ({}),
});

export const CreatorAnnotation = Annotation.Root({
  // --- inputs --------------------------------------------------------------
  intent: Annotation<string>,
  workspace: Annotation<string>,
  targetRepoRoot: Annotation<string>,

  // --- derived mode (never passed as a flag) -----------------------------
  mode: Annotation<Mode | null>({ reducer: (_a, b) => b, default: () => null }),
  rejection: Annotation<{ reason: string } | null>({ reducer: (_a, b) => b, default: () => null }),

  // --- artifacts --------------------------------------------------------
  clarifications: Annotation<Array<{ q: string; a: string }>>(concat()),
  // Named with suffixes because LangGraph forbids a channel and a node sharing a
  // name (there are `survey` / `spec` / `plan` NODES).
  surveyReport: Annotation<SurveyArtifact | null>({ reducer: (_a, b) => b, default: () => null }),
  baseline: Annotation<BaselineResult | null>({ reducer: (_a, b) => b, default: () => null }),
  specDoc: Annotation<SpecArtifact | null>({ reducer: (_a, b) => b, default: () => null }),
  decisions: Annotation<Decision[]>(concat()),

  // Scaffold's two parallel branches each write here.
  scaffoldArtifacts: Annotation<Array<{ branch: string; summary: string; files: string[] }>>(concat()),

  // --- plan & slice progress ------------------------------------------
  planDoc: Annotation<Plan | null>({ reducer: (_a, b) => b, default: () => null }),
  currentSliceIndex: Annotation<number>({ reducer: (_a, b) => b, default: () => 0 }),
  retries: Annotation<Record<string, number>>(merge<number>()),
  replans: Annotation<number>({ reducer: (_a, b) => b, default: () => 0 }),
  replannedSlices: Annotation<string[]>({
    reducer: (a: string[], b: string[]) => [...new Set([...a, ...b])],
    default: () => [],
  }),

  // --- approval gate -------------------------------------------------
  planApproved: Annotation<boolean>({ reducer: (_a, b) => b, default: () => false }),
  approvalDecision: Annotation<{ approved: boolean; note?: string } | null>({
    reducer: (_a, b) => b,
    default: () => null,
  }),

  // --- verification & recovery ----------------------------------------
  verifyResults: Annotation<VerifyResult[]>(concat()),
  rollbacks: Annotation<RollbackRecord[]>(concat()),
  // Pre-slice snapshots — REFERENCES ONLY (path/sha/existedBefore). Bytes live on
  // disk under .creator/snapshots/. Never put file contents in state.
  snapshots: Annotation<Record<string, SliceSnapshot>>(merge<SliceSnapshot>()),

  // --- guardrail & trace -------------------------------------------
  policyDenials: Annotation<PolicyDenial[]>(concat()),
  traceEvents: Annotation<TraceEvent[]>(appendUnique((e: TraceEvent) => `${e.seq}`)),
  timings: Annotation<Record<string, number>>(merge<number>()),

  // Terminal summary, filled by handoff.
  handoffSummary: Annotation<string | null>({ reducer: (_a, b) => b, default: () => null }),
});

export type CreatorState = typeof CreatorAnnotation.State;
export type CreatorUpdate = typeof CreatorAnnotation.Update;
