/**
 * Entry / exit conditions, encoded as DATA on each node and checked by the
 * runtime (`withNode` in ./nodes/withNode.ts).
 *
 * The greenfield/brownfield branch is expressed here: `scaffold`'s entry
 * condition is "target repo does not exist", `survey`'s is "target repo exists".
 * On any given run one of the two is skipped by the graph, and the condition
 * check emits a `condition` trace event you can point at on screen.
 */
import fs from "node:fs";
import path from "node:path";
import type { CreatorState } from "./state.js";

export interface Condition {
  describe: string;
  check: (s: CreatorState) => boolean;
}

export interface NodeConditions {
  entry: Condition;
  exit: Condition;
}

const repoExists = (s: CreatorState): boolean =>
  fs.existsSync(path.join(s.targetRepoRoot, "package.json"));

const currentSlice = (s: CreatorState) => s.planDoc?.slices[s.currentSliceIndex];

export const nodeConditions: Record<string, NodeConditions> = {
  intake: {
    entry: { describe: "run invoked with an intent and a workspace", check: (s) => !!s.intent && !!s.workspace },
    exit: {
      describe: "mode derived (greenfield | brownfield) or run rejected with a reason",
      check: (s) => s.mode !== null || s.rejection !== null,
    },
  },

  scaffold: {
    entry: { describe: "target repo does NOT exist yet (greenfield)", check: (s) => s.mode === "greenfield" && !repoExists(s) },
    exit: { describe: "repo root created with a root package.json", check: repoExists },
  },
  scaffoldApi: {
    entry: { describe: "greenfield scaffold in progress", check: (s) => s.mode === "greenfield" },
    exit: {
      describe: "Express API scaffold branch recorded",
      check: (s) => s.scaffoldArtifacts.some((a) => a.branch === "api"),
    },
  },
  scaffoldWeb: {
    entry: { describe: "greenfield scaffold in progress", check: (s) => s.mode === "greenfield" },
    exit: {
      describe: "React web scaffold branch recorded",
      check: (s) => s.scaffoldArtifacts.some((a) => a.branch === "web"),
    },
  },
  scaffoldJoin: {
    entry: {
      describe: "both scaffold branches (api, web) have completed",
      check: (s) =>
        s.scaffoldArtifacts.some((a) => a.branch === "api") &&
        s.scaffoldArtifacts.some((a) => a.branch === "web"),
    },
    exit: { describe: "scaffold joined; ready for Spec", check: (s) => s.scaffoldArtifacts.length >= 2 },
  },

  survey: {
    entry: { describe: "target repo EXISTS (brownfield)", check: (s) => s.mode === "brownfield" && repoExists(s) },
    exit: {
      describe: "bounded survey captured AND regression baseline recorded",
      check: (s) => !!s.surveyReport && !!s.baseline,
    },
  },

  spec: {
    entry: {
      describe: "repo is ready (scaffolded or surveyed)",
      check: (s) => (s.mode === "greenfield" ? s.scaffoldArtifacts.length >= 2 : !!s.surveyReport),
    },
    exit: { describe: "spec produced", check: (s) => !!s.specDoc },
  },

  plan: {
    entry: { describe: "a spec exists to plan against", check: (s) => !!s.specDoc },
    exit: {
      describe: "plan has 1..sliceCountGuard slices, each with an observable end state",
      check: (s) => !!s.planDoc && s.planDoc.slices.length > 0 && s.planDoc.slices.every((sl) => !!sl.observableEndState),
    },
  },

  approval: {
    entry: { describe: "a plan is waiting for a human decision", check: (s) => !!s.planDoc },
    exit: { describe: "plan approved (blocking gate cleared, or re-plan passthrough)", check: (s) => s.planApproved },
  },

  build: {
    entry: {
      describe: "plan approved and a current slice is selected",
      check: (s) => s.planApproved && !!currentSlice(s),
    },
    exit: {
      describe: "current slice has a pre-slice snapshot and its files were attempted",
      check: (s) => {
        const sl = currentSlice(s);
        return !!sl && (sl.status === "building" || sl.status === "passed" || sl.status === "safe-stopped");
      },
    },
  },

  verify: {
    entry: { describe: "a slice has just been built", check: (s) => !!currentSlice(s) },
    exit: {
      describe: "a two-claim VerifyResult was recorded for the current attempt",
      check: (s) => {
        const sl = currentSlice(s);
        return !!sl && s.verifyResults.some((r) => r.sliceId === sl.id);
      },
    },
  },

  rollback: {
    entry: {
      describe: "current slice failed past the retry cap and looks like a code defect",
      check: (s) => {
        const sl = currentSlice(s);
        return !!sl && s.verifyResults.some((r) => r.sliceId === sl.id && !r.passed);
      },
    },
    exit: {
      describe: "slice's file changes restored and it is marked safe-stopped",
      check: (s) => s.rollbacks.length > 0,
    },
  },

  handoff: {
    entry: { describe: "no slices remain, or the run is being wrapped up", check: () => true },
    exit: { describe: "handoff summary rendered", check: (s) => !!s.handoffSummary },
  },
};
