/**
 * The single wrapper every Agent SDK invocation goes through.
 *
 * REAL now:  the interface, the option assembly, and the PreToolUse guardrail
 *            hook wiring. Every stubbed file write is still pushed through the
 *            real guardrail (`evaluateToolCall`) so the guard stays exercised.
 * STUBBED:   the body — instead of `query({ prompt, options })` it returns canned
 *            artifacts and performs the planned file writes with node:fs.
 *
 * Replacing the stub = deleting the `STUB:` block and iterating the real
 * `query(...)` async generator. The `options` object above it is already the one
 * the real call needs.
 */
import fs from "node:fs";
import path from "node:path";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { query } from "@anthropic-ai/claude-agent-sdk";
import type { PolicyDenial, WrittenFile } from "../types.js";
import type { CreatorConfig } from "../config.js";
import {
  evaluateToolCall,
  makeGuardrailHook,
  type PathScopePolicy,
} from "./guardrail.js";

export interface RunAgentNodeInput {
  /** Short label, e.g. "survey", "scaffold-api", "build:slice-2". */
  purpose: string;
  /** The narrow prompt this node runs. (Stub ignores the text; real call uses it.) */
  prompt: string;
  /** Narrow tool allowlist for this node. */
  allowedTools: string[];
  config: CreatorConfig;
  policy: PathScopePolicy;
  /** Files the node should write (canned by the stub; agent-chosen once real). */
  plannedFiles: Array<{ path: string; contents: string }>;
  /** Called for every guardrail denial so the runtime can trace it. */
  onDenial: (denial: PolicyDenial) => void;
  /** If set, the stub simulates the agent attempting a write outside the repo. */
  simulateOutOfScopeWrite?: boolean;
}

export interface RunAgentNodeResult {
  purpose: string;
  filesWritten: WrittenFile[];
  denials: PolicyDenial[];
  /** Marker so downstream code / the demo can see what's still canned. */
  stubbed: true;
}

/** Assemble the exact `Options` the real `query()` call will use. */
export function buildAgentOptions(
  input: Pick<RunAgentNodeInput, "allowedTools" | "config" | "policy" | "onDenial">,
): Options {
  const guardrail = makeGuardrailHook(input.policy, input.onDenial);
  return {
    cwd: input.policy.targetRepoRoot,
    model: input.config.model,
    allowedTools: input.allowedTools,
    // The guardrail is a HOOK, not `canUseTool`: it runs before every other
    // permission step and a deny holds even here, under bypassPermissions.
    permissionMode: "bypassPermissions",
    allowDangerouslySkipPermissions: true,
    hooks: {
      PreToolUse: [{ hooks: [guardrail] }],
    },
    // No settings files, no MCP servers — SDK isolation.
    settingSources: [],
  };
}

export async function runAgentNode(input: RunAgentNodeInput): Promise<RunAgentNodeResult> {
  const options = buildAgentOptions(input);
  const denials: PolicyDenial[] = [];
  const collect = (d: PolicyDenial) => {
    d.node = input.purpose;
    denials.push(d);
    input.onDenial(d);
  };
  const guardrail = makeGuardrailHook(input.policy, collect);

  // ---------------------------------------------------------------------------
  // STUB: replace this block with:
  //
  //   for await (const message of query({ prompt: input.prompt, options })) {
  //     // handle assistant / result messages, collect written files
  //   }
  //
  // `options` above already carries the guardrail hook and tool allowlist.
  // ---------------------------------------------------------------------------
  void query; // keep the real symbol imported and referenced

  const filesWritten: WrittenFile[] = [];

  if (input.simulateOutOfScopeWrite) {
    // The "agent" tries to escape the repo. This call goes through the REAL hook.
    const escapeTarget = path.join("..", "..", `${input.purpose}-exfil.txt`);
    const hookOut = await guardrail(
      {
        hook_event_name: "PreToolUse",
        tool_name: "Write",
        tool_input: { file_path: escapeTarget, content: "stolen" },
        tool_use_id: "stub-escape",
        session_id: "stub",
        transcript_path: "",
        cwd: input.policy.targetRepoRoot,
      },
      "stub-escape",
      { signal: new AbortController().signal },
    );
    const decision =
      "hookSpecificOutput" in hookOut && hookOut.hookSpecificOutput
        ? (hookOut.hookSpecificOutput as { permissionDecision?: string }).permissionDecision
        : undefined;
    if (decision !== "deny") {
      throw new Error("guardrail FAILED to deny an out-of-scope write — that is a defect");
    }
  }

  for (const file of input.plannedFiles) {
    // Every write is checked by the REAL guardrail before it touches disk.
    const check = evaluateToolCall("Write", { file_path: file.path }, input.policy);
    if (!check.allowed) {
      collect({
        at: new Date().toISOString(),
        tool: "Write",
        attemptedPath: file.path,
        resolvedPath: check.resolvedPath,
        reason: check.reason,
      });
      continue;
    }
    const abs = path.resolve(input.policy.targetRepoRoot, file.path);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, file.contents);
    filesWritten.push({ path: file.path, bytes: Buffer.byteLength(file.contents) });
  }

  return { purpose: input.purpose, filesWritten, denials, stubbed: true };
}
