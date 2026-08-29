# Agentic Project Creator — skeleton

Takes an `{ intent, workspace }` and drives a running, tested, documented codebase in
a target repo, with a human approving the plan at one blocking gate. This repo is the
**orchestration spine only**: the graph is wired end to end and runnable; the
agent-executed work is stubbed behind a real interface.

## Two layers, kept separate

| Layer | Owns | Where it lives |
| --- | --- | --- |
| **LangGraph (JS)** | what happens next and why — nodes, gates, conditional edges for retry / rollback / re-plan, the parallel scaffold branch, graph state | `src/graph/**` |
| **Claude Agent SDK (TS)** | making it happen on disk / in a terminal — file IO + bash, scoped to a narrow prompt and tool allowlist | invoked only inside nodes, via `src/agent/runAgentNode.ts` |

Transition logic never lives in an agent prompt. `src/graph/graph.ts` is the one place edges are defined and reads like the diagram.

## The graph

```
Intake → [repo exists in workspace?]
           ├─ no  → Scaffold ⇉ (scaffoldApi ‖ scaffoldWeb) → scaffoldJoin ─┐
           └─ yes → Survey ──────────────────────────────────────────────┤
                                                                         ↓
        Spec → Plan → [Approval Gate: interrupt()] → Build(slice n) → Verify → …loop… → Handoff
```

Conditional edges out of **Verify** (`src/graph/routing.ts` — `routeAfterVerify`, four branches):

- `advance` — pass → next slice, or **Handoff** when slices are exhausted
- `retry` — fail, retries `< 2` → back to **Build**, retry count incremented
- `rollback` — fail, retries exhausted, **code defect** → byte-restore the slice, mark it
  **safe-stopped** (surfaced as a known gap in the handoff), continue to the next slice
- `replan` — fail, retries exhausted, **structural** → back to **Plan**, revise the breakdown,
  record why, continue (does **not** re-block at Approval)

Mode is **derived** from the workspace (`src/mode.ts`), never passed as a flag. Greenfield
is brownfield where the repo doesn't exist yet. Scaffold's entry condition is "target repo
does not exist"; Survey's is "target repo exists" — one is always skipped by the graph, and
the condition check emits a `condition` trace event you can point at on screen.

## Run it

```bash
npm install

# greenfield — Intake → Scaffold → … → Handoff, exits 0
npm run dev -- "Build a URL shortener with click analytics"

# brownfield — needs an existing repo on the fixed stack (TS + Express + React, with a test script)
npm run dev -- "Build a URL shortener with click analytics" --workspace ./out/url-shortener   # seed one
npm run dev -- "Add rate limiting to the shorten endpoint" --workspace ./out/url-shortener    # Intake → Survey → … → Handoff, exits 0
```

### Fault injection (first-class — how the demo is rehearsed)

```bash
npm run dev -- "<intent>" --workspace ./out/x --fault code:slice-2         # retry ×2 → rollback → safe-stop
npm run dev -- "<intent>" --workspace ./out/x --fault structural:slice-2   # retry ×2 → re-plan
npm run dev -- "<intent>" --workspace ./out/x --fault guardrail            # out-of-scope write → PreToolUse deny
npm run dev -- "<intent>" --workspace ./out/brown --fault baseline:slice-1 # brownfield regression gate trips
```

`--reject` makes the operator reject at the approval gate (aborts to Handoff). `--fault` is repeatable.

## The guardrail (`src/agent/guardrail.ts`)

Every Agent SDK invocation runs behind a **`PreToolUse` hook** (not `canUseTool` — a hook
deny holds even under `bypassPermissions`, and auto-approved tools never reach `canUseTool`).
It resolves + canonicalizes the target path (`path.resolve`, then `fs.realpathSync` over the
longest existing ancestor) and denies with a `path.relative` boundary check — not a raw
`startsWith` — when the path lands outside the target repo: `../` traversal, absolute paths
outside the workspace, the creator's own source tree, and `.env` / `.ssh` / `.git/*`. Every
denial becomes a `policy-violation` trace event.

`denyRulesFor()` documents the declarative second layer: `Edit(path)` rules govern every
built-in file-writing tool including `Write`; a `Write(path)` rule is never matched.

## Snapshot / rollback (`src/rollback/snapshot.ts`)

Deterministic byte restore — no Agent SDK anywhere in the path. The whole repo is copied to
`.creator/snapshots/<sliceId>/` before a slice's first attempt (excluding `node_modules`,
`.git`, `.creator`); only `{ path, sha256, existedBefore }` per file goes into graph state.
`existedBefore` distinguishes the three restore cases: modified → restore bytes, created →
delete, deleted → restore bytes. Not git-based.

## Trace & metrics (`src/trace/**`)

`emit(event)` appends to `.creator/run-trace.jsonl` **and** prints a human-readable line.
`.creator/run-trace.md` is rendered at the end. Metrics (elapsed, per-stage, retry / rollback
/ replan / denial counts) are **computed from the trace**, not estimated. The trace is the
durable record; the LangGraph `MemorySaver` checkpointer is live state — kept separate.

## Tests

```bash
npm test
```

Covers: mode derivation (3 outcomes), the guardrail (in-scope allow, `../`, absolute-outside,
symlink escape, `.env`, plus Bash + creator-tree), `routeAfterVerify` (4 branches), baseline
regression comparison, trace round-trip, metrics arithmetic, snapshot/rollback across all
three restore cases (modified asserts byte-identical), and full graph traversal in both modes
plus every fault path.

## What's real vs stubbed

**Real:** the whole LangGraph graph and every transition; mode derivation; typed state;
`MemorySaver` + `interrupt()`/`Command` resume driven from the CLI; the `PreToolUse`
guardrail (function + hook wiring); snapshot/rollback file ops; the regression baseline
comparison; the trace writer, metrics roll-up, and event bus; the config module; fault
injection.

**Stubbed (real signature, real state mutations):** every Agent SDK call sits behind
`runAgentNode({ prompt, allowedTools, ... })` whose `buildAgentOptions()` already assembles
the real `query()` options (guardrail hook attached, `cwd`, allowlist) — the body just
returns canned artifacts from `src/agent/stubs/` and performs the planned file writes
(each pushed through the real guardrail). `captureBaseline` returns a fixture instead of
running `npm test`. Survey returns a fixture instead of reading the repo (the real interface
is bounded: manifest + tree + test config + intent-driven reads, never whole-repo).

**Not built:** real agent prompts, the actual generated URL shortener, any creator UI,
resume-across-sessions, stack detection beyond the fixed stack, auth, deployment.
