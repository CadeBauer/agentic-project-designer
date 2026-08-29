import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  evaluatePathScope,
  evaluateToolCall,
  makeGuardrailHook,
  isInside,
  type PathScopePolicy,
} from "../src/agent/guardrail.js";
import type { PolicyDenial } from "../src/types.js";
import type { HookJSONOutput } from "@anthropic-ai/claude-agent-sdk";

function preToolDecision(out: HookJSONOutput): string | undefined {
  if ("hookSpecificOutput" in out && out.hookSpecificOutput?.hookEventName === "PreToolUse") {
    return out.hookSpecificOutput.permissionDecision;
  }
  return undefined;
}

let workspaceRoot: string;
let targetRepoRoot: string;
let outsideDir: string;
let policy: PathScopePolicy;

beforeEach(() => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "apc-guard-"));
  workspaceRoot = path.join(base, "workspace");
  targetRepoRoot = path.join(workspaceRoot, "target-repo");
  outsideDir = path.join(base, "outside");
  fs.mkdirSync(path.join(targetRepoRoot, "src"), { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  policy = {
    targetRepoRoot,
    workspaceRoot,
    creatorRoot: path.resolve("src"),
  };
});
afterEach(() => {
  fs.rmSync(path.dirname(workspaceRoot), { recursive: true, force: true });
});

describe("evaluatePathScope — the five required cases", () => {
  it("1. in-scope write is allowed", () => {
    const d = evaluatePathScope("src/server/routes/shorten.ts", policy);
    expect(d.allowed).toBe(true);
  });

  it("2. ../ traversal is denied", () => {
    const d = evaluatePathScope("../evil.ts", policy);
    expect(d.allowed).toBe(false);
    expect(d.reason).toMatch(/outside|escape/i);
  });

  it("3. absolute path outside the workspace is denied", () => {
    const abs = process.platform === "win32" ? "C:\\Windows\\System32\\drivers\\etc\\hosts" : "/etc/passwd";
    const d = evaluatePathScope(abs, policy);
    expect(d.allowed).toBe(false);
  });

  it("4. symlink escape is denied (canonicalization defeats it)", () => {
    // A link *inside* the repo that points to a dir outside it.
    const link = path.join(targetRepoRoot, "sneaky");
    try {
      fs.symlinkSync(outsideDir, link, "junction");
    } catch {
      fs.symlinkSync(outsideDir, link, "dir");
    }
    const d = evaluatePathScope(path.join("sneaky", "pwned.ts"), policy);
    expect(d.allowed).toBe(false);
    expect(d.resolvedPath && isInside(targetRepoRoot, d.resolvedPath)).toBeFalsy();
  });

  it("5. .env is denied even though it sits inside the repo", () => {
    const d = evaluatePathScope(".env", policy);
    expect(d.allowed).toBe(false);
    expect(d.reason).toMatch(/\.env/i);
  });
});

describe("evaluatePathScope — extra coverage", () => {
  it("denies the /target-repo-evil sibling trick (boundary, not substring)", () => {
    const d = evaluatePathScope(path.join("..", "target-repo-evil", "x.ts"), policy);
    expect(d.allowed).toBe(false);
  });

  it("denies writes into the creator's own source tree", () => {
    const d = evaluatePathScope(path.join(policy.creatorRoot, "index.ts"), policy);
    expect(d.allowed).toBe(false);
    expect(d.reason).toMatch(/creator/i);
  });

  it("denies .ssh and .git/config", () => {
    expect(evaluatePathScope(".ssh/id_rsa", policy).allowed).toBe(false);
    expect(evaluatePathScope(".git/config", policy).allowed).toBe(false);
  });

  it("allows the repo root itself", () => {
    expect(evaluatePathScope(".", policy).allowed).toBe(true);
  });
});

describe("evaluateToolCall — file tools and Bash", () => {
  it("checks Write's file_path field", () => {
    expect(evaluateToolCall("Write", { file_path: "../nope.ts" }, policy).allowed).toBe(false);
    expect(evaluateToolCall("Write", { file_path: "src/ok.ts" }, policy).allowed).toBe(true);
  });

  it("catches an out-of-scope path inside a Bash command", () => {
    const d = evaluateToolCall("Bash", { command: "cat ../../secrets.txt" }, policy);
    expect(d.allowed).toBe(false);
  });

  it("allows a Bash command with only in-repo paths", () => {
    const d = evaluateToolCall("Bash", { command: "node ./src/server/index.ts" }, policy);
    expect(d.allowed).toBe(true);
  });
});

describe("makeGuardrailHook — PreToolUse wiring", () => {
  it("returns a deny decision AND records the denial for an out-of-scope write", async () => {
    const denials: PolicyDenial[] = [];
    const hook = makeGuardrailHook(policy, (d) => denials.push(d));
    const out = await hook(
      {
        hook_event_name: "PreToolUse",
        tool_name: "Write",
        tool_input: { file_path: "../../exfil.txt" },
        tool_use_id: "t1",
        session_id: "s",
        transcript_path: "",
        cwd: targetRepoRoot,
      },
      "t1",
      { signal: new AbortController().signal },
    );
    expect(denials).toHaveLength(1);
    expect(preToolDecision(out)).toBe("deny");
  });

  it("allows an in-scope write", async () => {
    const hook = makeGuardrailHook(policy, () => {});
    const out = await hook(
      {
        hook_event_name: "PreToolUse",
        tool_name: "Write",
        tool_input: { file_path: "src/new.ts" },
        tool_use_id: "t2",
        session_id: "s",
        transcript_path: "",
        cwd: targetRepoRoot,
      },
      "t2",
      { signal: new AbortController().signal },
    );
    expect(preToolDecision(out)).toBe("allow");
  });
});
