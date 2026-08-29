/**
 * CLI entry. Drives the interrupt / resume cycle around the approval gate.
 *
 *   npm run dev -- "Build a URL shortener with click analytics"
 *   npm run dev -- "Add rate limiting to the shorten endpoint" --workspace ./out/url-shortener
 *
 * Flags:
 *   --workspace <path>   target repo location (default: ./out/<slug of intent>)
 *   --fault <spec>       repeatable — guardrail | code:<slice> | structural:<slice> | baseline:<slice>
 *   --reject             operator rejects the plan at the gate (default: approve)
 */
import path from "node:path";
import fs from "node:fs";
import { MemorySaver, Command } from "@langchain/langgraph";
import { loadConfig } from "./config.js";
import { parseFaultFlags, describeFaults } from "./agent/stubs/faults.js";
import { bus, emit } from "./trace/emit.js";
import { TraceWriter } from "./trace/writer.js";
import { computeMetrics } from "./trace/metrics.js";
import { buildGraph } from "./graph/graph.js";
import { renderHandoff } from "./graph/nodes/handoff.js";
import type { ApprovalDecision } from "./graph/nodes/approval.js";

interface Args {
  intent: string;
  workspace: string | undefined;
  faultSpecs: string[];
  approve: boolean;
}

function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  const faultSpecs: string[] = [];
  let workspace: string | undefined;
  let approve = true;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--workspace" || a === "-w") workspace = argv[++i];
    else if (a === "--fault") faultSpecs.push(argv[++i] ?? "");
    else if (a.startsWith("--fault=")) faultSpecs.push(a.slice("--fault=".length));
    else if (a === "--reject") approve = false;
    else if (a === "--approve") approve = true;
    else positional.push(a);
  }

  const intent = positional.join(" ").trim();
  if (!intent) {
    // eslint-disable-next-line no-console
    console.error('usage: npm run dev -- "<intent>" [--workspace <path>] [--fault <spec>] [--reject]');
    process.exit(2);
  }
  return { intent, workspace, faultSpecs, approve };
}

function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const faults = parseFaultFlags(args.faultSpecs);
  const config = loadConfig({ faults });

  const targetRepoRoot = path.resolve(
    args.workspace ?? path.join(config.workspaceRoot, slug(args.intent)),
  );
  const traceDir = path.join(targetRepoRoot, ".creator");
  fs.mkdirSync(traceDir, { recursive: true });

  const writer = new TraceWriter(traceDir);
  bus.configure(writer);

  emit({
    kind: "run:start",
    message: "Agentic Project Creator",
    data: {
      intent: args.intent,
      workspace: path.relative(process.cwd(), targetRepoRoot) || ".",
      faults: describeFaults(faults),
      operator: args.approve ? "will APPROVE at gate" : "will REJECT at gate",
    },
  });

  const graph = buildGraph({ config, checkpointer: new MemorySaver() });
  const thread = { configurable: { thread_id: `run-${Date.now()}` }, recursionLimit: 150 };

  let result = await graph.invoke(
    { intent: args.intent, workspace: args.workspace ?? targetRepoRoot, targetRepoRoot },
    thread,
  );

  // Interrupt / resume loop for the approval gate.
  for (let guard = 0; guard < 8; guard++) {
    const snapshot = await graph.getState(thread);
    const pending = snapshot.tasks.flatMap((t) => t.interrupts ?? []);
    if (pending.length === 0) break;

    const req = pending[0]!.value as { planRevision?: number; slices?: unknown[] };
    emit({
      kind: "approval:requested",
      node: "approval",
      message: `paused at approval gate — plan v${req.planRevision ?? "?"} with ${req.slices?.length ?? "?"} slices`,
      data: { decision: args.approve ? "APPROVE" : "REJECT" },
    });

    const decision: ApprovalDecision = args.approve
      ? { approved: true, note: "auto-approved (demo default; pass --reject to abort here)" }
      : { approved: false, note: "operator rejected (--reject)" };

    result = await graph.invoke(new Command({ resume: decision }), thread);
  }

  emit({
    kind: "run:end",
    message: "run complete",
    data: { mode: result.mode ?? "(none)", rejected: Boolean(result.rejection) },
  });

  const events = bus.all();
  const metrics = computeMetrics(events);
  writer.writeMarkdown(events, metrics);

  // Re-render with the final trace-derived metrics (the node computed its
  // summary before its own stage:exit and the run:end event existed).
  // eslint-disable-next-line no-console
  console.log("\n" + renderHandoff(result, metrics));
  // eslint-disable-next-line no-console
  console.log(`\n  trace: ${path.relative(process.cwd(), writer.jsonlPath)}`);
  // eslint-disable-next-line no-console
  console.log(`  trace: ${path.relative(process.cwd(), writer.markdownPath)}\n`);

  process.exitCode = result.rejection ? 1 : 0;
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("\nFATAL:", err instanceof Error ? err.stack ?? err.message : err);
  process.exitCode = 1;
});
