/**
 * Mode derivation: inspect a workspace and decide whether this run is greenfield
 * or brownfield — or reject it with a reason.
 *
 * Greenfield is just brownfield where the repo doesn't exist yet. The mode is
 * NEVER passed as a flag; it is always derived here from what's on disk.
 */
import fs from "node:fs";
import path from "node:path";
import type { Mode } from "./types.js";

export type ModeResult =
  | { kind: Mode; targetRepoRoot: string; reason: string }
  | { kind: "reject"; targetRepoRoot: string; reason: string };

/** Deps the fixed target stack must declare (TypeScript + Node + Express API + React frontend). */
const REQUIRED_STACK_DEPS = ["express", "react", "typescript"] as const;

export function deriveMode(workspace: string, opts: { cwd?: string } = {}): ModeResult {
  const cwd = opts.cwd ?? process.cwd();
  const targetRepoRoot = path.resolve(cwd, workspace);
  const pkgPath = path.join(targetRepoRoot, "package.json");

  // Absent workspace, or a workspace with no package.json => nothing to survey,
  // so this is a greenfield run and the repo will be scaffolded.
  if (!fs.existsSync(targetRepoRoot) || !fs.existsSync(pkgPath)) {
    return {
      kind: "greenfield",
      targetRepoRoot,
      reason: fs.existsSync(targetRepoRoot)
        ? "workspace exists but has no package.json — scaffold a new repo"
        : "workspace does not exist — scaffold a new repo",
    };
  }

  let pkg: Record<string, unknown>;
  try {
    pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as Record<string, unknown>;
  } catch (err) {
    return {
      kind: "reject",
      targetRepoRoot,
      reason: `package.json is present but not valid JSON (${(err as Error).message})`,
    };
  }

  const scripts = (pkg.scripts ?? {}) as Record<string, string>;
  if (typeof scripts.test !== "string" || scripts.test.trim() === "") {
    return {
      kind: "reject",
      targetRepoRoot,
      reason: 'brownfield repo has no "test" script — cannot establish a regression baseline',
    };
  }

  const deps = {
    ...((pkg.dependencies ?? {}) as Record<string, string>),
    ...((pkg.devDependencies ?? {}) as Record<string, string>),
  };
  const missing = REQUIRED_STACK_DEPS.filter((d) => !(d in deps));
  if (missing.length > 0) {
    return {
      kind: "reject",
      targetRepoRoot,
      reason: `brownfield repo is not the supported stack — missing ${missing.join(", ")} (expected TypeScript + Node/Express API + React frontend)`,
    };
  }

  return {
    kind: "brownfield",
    targetRepoRoot,
    reason: "workspace holds an existing repo on the supported stack — survey it",
  };
}
