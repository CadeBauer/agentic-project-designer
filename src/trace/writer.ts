/**
 * Trace writer. Appends every event to a single run-trace.jsonl and renders a
 * readable run-trace.md at the end. This is the DURABLE record — kept strictly
 * separate from the LangGraph checkpointer (which holds live graph state).
 *
 * Reconstructing the whole run from run-trace.jsonl alone must be possible.
 */
import fs from "node:fs";
import path from "node:path";
import type { Metrics, TraceEvent } from "../types.js";

export class TraceWriter {
  readonly jsonlPath: string;
  readonly markdownPath: string;

  constructor(traceDir: string) {
    fs.mkdirSync(traceDir, { recursive: true });
    this.jsonlPath = path.join(traceDir, "run-trace.jsonl");
    this.markdownPath = path.join(traceDir, "run-trace.md");
    // Truncate any trace from a previous run of this workspace.
    fs.writeFileSync(this.jsonlPath, "");
  }

  append(event: TraceEvent): void {
    fs.appendFileSync(this.jsonlPath, JSON.stringify(event) + "\n");
  }

  /** Read the durable record back — used by metrics and the markdown render. */
  read(): TraceEvent[] {
    const raw = fs.readFileSync(this.jsonlPath, "utf8");
    return raw
      .split("\n")
      .filter((l) => l.trim() !== "")
      .map((l) => JSON.parse(l) as TraceEvent);
  }

  writeMarkdown(events: TraceEvent[], metrics: Metrics): void {
    fs.writeFileSync(this.markdownPath, renderMarkdown(events, metrics));
  }
}

function fmtMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

export function renderMarkdown(events: TraceEvent[], metrics: Metrics): string {
  const start = events.find((e) => e.kind === "run:start");
  const end = events.find((e) => e.kind === "run:end");
  const lines: string[] = [];

  lines.push("# Run Trace");
  lines.push("");
  if (start) {
    lines.push(`- **Intent:** ${String(start.data?.intent ?? "?")}`);
    lines.push(`- **Workspace:** ${String(start.data?.workspace ?? "?")}`);
    lines.push(`- **Mode:** ${String(end?.data?.mode ?? start.data?.mode ?? "(derived during run)")}`);
    lines.push(`- **Started:** ${start.ts}`);
  }
  if (end) lines.push(`- **Ended:** ${end.ts}`);
  lines.push("");

  lines.push("## Metrics");
  lines.push("");
  lines.push(`| Metric | Value |`);
  lines.push(`| --- | --- |`);
  lines.push(`| Total elapsed | ${fmtMs(metrics.totalElapsedMs)} |`);
  lines.push(`| Retries | ${metrics.retryCount} |`);
  lines.push(`| Rollbacks | ${metrics.rollbackCount} |`);
  lines.push(`| Re-plans | ${metrics.replanCount} |`);
  lines.push(`| Policy denials | ${metrics.denialCount} |`);
  lines.push(`| Slices (passed / safe-stopped / total) | ${metrics.slicesPassed} / ${metrics.slicesSafeStopped} / ${metrics.slicesTotal} |`);
  lines.push("");
  lines.push("### Per-stage duration");
  lines.push("");
  lines.push(`| Stage | Duration |`);
  lines.push(`| --- | --- |`);
  for (const [stage, ms] of Object.entries(metrics.perStageMs)) {
    lines.push(`| ${stage} | ${fmtMs(ms)} |`);
  }
  lines.push("");

  lines.push("## Timeline");
  lines.push("");
  for (const e of events) {
    const node = e.node ? ` \`${e.node}\`` : "";
    const extra =
      e.data && Object.keys(e.data).length > 0
        ? ` — ${Object.entries(e.data)
            .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`)
            .join(", ")}`
        : "";
    lines.push(`- \`+${fmtMs(e.elapsedMs)}\` **${e.kind}**${node}: ${e.message}${extra}`);
  }
  lines.push("");

  const gaps = events.filter((e) => e.kind === "rollback" || e.kind === "replan" || e.kind === "policy-violation");
  if (gaps.length > 0) {
    lines.push("## Known gaps & interventions");
    lines.push("");
    for (const g of gaps) {
      lines.push(`- **${g.kind}**${g.node ? ` (\`${g.node}\`)` : ""}: ${g.message}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}
