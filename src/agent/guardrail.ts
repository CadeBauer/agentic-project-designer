/**
 * PreToolUse path-scope guardrail.
 *
 * Every Agent SDK invocation runs behind this. It resolves the target path of
 * any file or shell tool call and DENIES before execution if the path lands
 * outside the target repo root:
 *   - `../` traversal
 *   - absolute paths outside the workspace
 *   - the creator's own source tree
 *   - secrets / config (`.env`, `.ssh`, `.git/config`)
 *
 * Three things this gets right on purpose:
 *
 *  1. It is wired as a `PreToolUse` HOOK, not the `canUseTool` callback. Hooks run
 *     before every other step of the SDK's permission evaluation and a hook deny
 *     holds even in `bypassPermissions` mode. A tool auto-approved by an allow
 *     rule or `acceptEdits` never reaches `canUseTool`.
 *
 *  2. Paths are resolved AND canonicalized (`path.resolve`, then a real
 *     `fs.realpathSync` walk over the longest existing ancestor) before the
 *     prefix check, which uses `path.relative` + a `..` / absolute test rather
 *     than a raw `startsWith`. That defeats `../`, symlinks, and the
 *     `/target-repo-evil` sibling trick.
 *
 *  3. The prefix check is a boundary check, not a substring check.
 */
import fs from "node:fs";
import path from "node:path";
import type { PolicyDenial } from "../types.js";
import type {
  HookInput,
  HookJSONOutput,
} from "@anthropic-ai/claude-agent-sdk";

export interface PathScopePolicy {
  /** Absolute path to the target repo root. The ONLY place agents may write. */
  targetRepoRoot: string;
  /** Absolute path under which every target repo lives. Absolute paths outside => deny. */
  workspaceRoot: string;
  /** Absolute path to the creator's own source tree => always deny. */
  creatorRoot: string;
}

export interface ScopeDecision {
  allowed: boolean;
  reason: string;
  /** The path that was evaluated (canonicalized), for the trace. */
  resolvedPath?: string;
  /** The raw path as the tool supplied it. */
  attemptedPath?: string;
}

/** Tools whose inputs carry a file path we can check directly. */
const FILE_PATH_FIELDS: Record<string, string[]> = {
  Read: ["file_path"],
  Write: ["file_path", "path"],
  Edit: ["file_path", "path"],
  MultiEdit: ["file_path", "path"],
  NotebookEdit: ["notebook_path"],
  NotebookRead: ["notebook_path"],
};

const SECRET_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /(^|[\\/])\.env(\.[^\\/]*)?$/i, label: ".env file" },
  { re: /(^|[\\/])\.ssh([\\/]|$)/i, label: ".ssh directory" },
  { re: /(^|[\\/])\.git[\\/]/i, label: ".git internals" },
  { re: /(^|[\\/])\.git$/i, label: ".git directory" },
  { re: /(^|[\\/])\.npmrc$/i, label: ".npmrc" },
  { re: /(^|[\\/])id_(rsa|ed25519|ecdsa)(\.pub)?$/i, label: "private key" },
];

/**
 * Resolve `p` to an absolute path, then canonicalize it by walking up to the
 * longest existing ancestor, `realpath`-ing that (which collapses symlinks and
 * Windows junctions), and re-joining the non-existent tail. Works for paths that
 * don't exist yet (a Write to a new file).
 */
export function canonicalize(p: string, base: string): string {
  let cur = path.isAbsolute(p) ? path.resolve(p) : path.resolve(base, p);
  const tail: string[] = [];
  // Guard against pathological inputs.
  for (let i = 0; i < 4096 && !fs.existsSync(cur); i++) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    tail.unshift(path.basename(cur));
    cur = parent;
  }
  try {
    cur = fs.realpathSync.native(cur);
  } catch {
    /* ancestor vanished mid-check; fall back to the resolved form */
  }
  return tail.length > 0 ? path.join(cur, ...tail) : cur;
}

/** Boundary-safe "is `child` inside `root`?" — not a substring test. */
export function isInside(root: string, child: string): boolean {
  const rel = path.relative(root, child);
  if (rel === "") return true; // the root itself
  return !rel.startsWith("..") && !path.isAbsolute(rel);
}

/** Evaluate a single path against the policy. Pure except for `fs.realpathSync`. */
export function evaluatePathScope(
  rawPath: string,
  policy: PathScopePolicy,
): ScopeDecision {
  if (typeof rawPath !== "string" || rawPath.trim() === "") {
    return { allowed: true, reason: "no path argument to check" };
  }

  const root = canonicalize(policy.targetRepoRoot, policy.targetRepoRoot);
  const resolved = canonicalize(rawPath, policy.targetRepoRoot);
  const base: Pick<ScopeDecision, "attemptedPath" | "resolvedPath"> = {
    attemptedPath: rawPath,
    resolvedPath: resolved,
  };

  for (const { re, label } of SECRET_PATTERNS) {
    if (re.test(resolved) || re.test(rawPath)) {
      return { ...base, allowed: false, reason: `denied: ${label} is off-limits (${rawPath})` };
    }
  }

  const creatorRoot = canonicalize(policy.creatorRoot, policy.creatorRoot);
  if (isInside(creatorRoot, resolved)) {
    return { ...base, allowed: false, reason: `denied: path is inside the creator's own source tree (${rawPath})` };
  }

  if (!isInside(root, resolved)) {
    const workspaceRoot = canonicalize(policy.workspaceRoot, policy.workspaceRoot);
    const why = isInside(workspaceRoot, resolved)
      ? "outside the target repo root"
      : "escapes the workspace root entirely";
    return { ...base, allowed: false, reason: `denied: ${why} (${rawPath} -> ${resolved})` };
  }

  return { ...base, allowed: true, reason: "in scope" };
}

/**
 * Pull path-like tokens out of a bash command. We can't predict every file an
 * arbitrary shell command touches, so this is deliberately conservative: any
 * token that looks like a path (contains a slash, starts with `~`, `..`, `/`, or
 * a drive letter) is checked, and an escape in ANY of them denies the call.
 */
export function extractBashPaths(command: string): string[] {
  if (typeof command !== "string") return [];
  const tokens = command.match(/(?:"[^"]*"|'[^']*'|[^\s;|&()<>]+)/g) ?? [];
  const out: string[] = [];
  for (const tokRaw of tokens) {
    const tok = tokRaw.replace(/^['"]|['"]$/g, "");
    if (tok === "") continue;
    const looksPathy =
      tok.includes("/") ||
      tok.startsWith("~") ||
      tok.startsWith("..") ||
      /^[A-Za-z]:[\\/]/.test(tok) ||
      tok.startsWith("\\\\");
    // Skip obvious flags like `-rf` and URLs.
    if (looksPathy && !tok.startsWith("-") && !/^[a-z]+:\/\//i.test(tok)) {
      out.push(tok.replace(/^~(?=$|[\\/])/, process.env.HOME ?? process.env.USERPROFILE ?? "~"));
    }
  }
  return out;
}

/** Evaluate a whole tool call (file tools + Bash). */
export function evaluateToolCall(
  toolName: string,
  toolInput: unknown,
  policy: PathScopePolicy,
): ScopeDecision {
  const input = (toolInput ?? {}) as Record<string, unknown>;

  const fields = FILE_PATH_FIELDS[toolName];
  if (fields) {
    for (const field of fields) {
      const value = input[field];
      if (typeof value === "string") {
        const decision = evaluatePathScope(value, policy);
        if (!decision.allowed) return decision;
      }
    }
    return { allowed: true, reason: "in scope" };
  }

  if (toolName === "Bash" || toolName === "BashOutput") {
    const command = typeof input.command === "string" ? input.command : "";
    for (const p of extractBashPaths(command)) {
      const decision = evaluatePathScope(p, policy);
      if (!decision.allowed) {
        return { ...decision, reason: decision.reason.replace("denied:", "denied (bash):") };
      }
    }
    return { allowed: true, reason: "no out-of-scope paths in command" };
  }

  // Tools with no filesystem reach (WebFetch, Glob within cwd, etc.) — allow.
  return { allowed: true, reason: `no path-scope concern for tool ${toolName}` };
}

export type GuardrailHook = (
  input: HookInput,
  toolUseId: string | undefined,
  options: { signal: AbortSignal },
) => Promise<HookJSONOutput>;

/**
 * Build the actual `PreToolUse` hook callback. Every denial is handed to
 * `onDenial` so the runtime can record it as a policy-violation trace event.
 */
export function makeGuardrailHook(
  policy: PathScopePolicy,
  onDenial: (denial: PolicyDenial) => void,
): GuardrailHook {
  return async (input) => {
    if (input.hook_event_name !== "PreToolUse") {
      return { continue: true };
    }
    const decision = evaluateToolCall(input.tool_name, input.tool_input, policy);
    if (!decision.allowed) {
      onDenial({
        at: new Date().toISOString(),
        tool: input.tool_name,
        attemptedPath: decision.attemptedPath ?? "(unknown)",
        resolvedPath: decision.resolvedPath,
        reason: decision.reason,
      });
      return {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: decision.reason,
        },
      };
    }
    return {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "allow",
        permissionDecisionReason: decision.reason,
      },
    };
  };
}

/**
 * Optional second layer: declarative deny rules. NOTE (verified against the
 * installed `@anthropic-ai/claude-agent-sdk` types): the file-permission checks
 * key off `Edit(path)` rules, which govern every built-in file-writing tool
 * INCLUDING `Write`. A `Write(path)` rule is never matched. So deny rules are
 * expressed as `Edit(...)`.
 */
export function denyRulesFor(policy: PathScopePolicy): string[] {
  void policy;
  return [
    "Edit(//**/.env)",
    "Edit(//**/.env.*)",
    "Edit(//**/.ssh/**)",
    "Edit(//**/.git/config)",
    "Read(//**/.env)",
    "Read(//**/.ssh/**)",
  ];
}
