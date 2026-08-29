/**
 * The narration / event bus. A single `emit(event)` both appends to the durable
 * trace and prints a human-readable line. Nothing in the run goes silent for
 * more than a step — this is what gets narrated on stage.
 */
import type { TraceEvent, TraceEventKind } from "../types.js";
import { TraceWriter } from "./writer.js";

export interface EmitInput {
  kind: TraceEventKind;
  message: string;
  node?: string;
  data?: Record<string, unknown>;
  /** When true, don't print to the console (still written to the trace). */
  quiet?: boolean;
}

class EventBus {
  private writer: TraceWriter | undefined;
  private seq = 0;
  private t0 = Date.now();
  private history: TraceEvent[] = [];

  configure(writer: TraceWriter): void {
    this.writer = writer;
    this.seq = 0;
    this.t0 = Date.now();
    this.history = [];
  }

  emit(input: EmitInput): TraceEvent {
    const event: TraceEvent = {
      seq: this.seq++,
      ts: new Date().toISOString(),
      elapsedMs: Date.now() - this.t0,
      kind: input.kind,
      node: input.node,
      message: input.message,
      data: input.data,
    };
    this.history.push(event);
    this.writer?.append(event);
    // Quiet under test runs so the suite output stays readable; the trace file
    // still gets every event.
    const underTest = process.env.VITEST !== undefined || process.env.CREATOR_QUIET === "1";
    if (!input.quiet && !underTest) {
      // eslint-disable-next-line no-console
      console.log(renderLine(event));
    }
    return event;
  }

  /** Full in-memory history (mirrors the jsonl file). */
  all(): TraceEvent[] {
    return [...this.history];
  }
}

const KIND_GLYPH: Record<string, string> = {
  "run:start": "▶",
  "run:end": "■",
  "stage:enter": "→",
  "stage:exit": "✓",
  condition: "·",
  "branch:selected": "⑂",
  decision: "◆",
  "approval:requested": "⏸",
  "approval:resolved": "▶",
  retry: "↻",
  rollback: "⟲",
  replan: "✎",
  "policy-violation": "⛔",
  verify: "✔",
  baseline: "≡",
  snapshot: "❏",
  metrics: "Σ",
  narration: "…",
  reject: "✗",
};

export function renderLine(e: TraceEvent): string {
  const glyph = KIND_GLYPH[e.kind] ?? "·";
  const secs = (e.elapsedMs / 1000).toFixed(2).padStart(7);
  const where = e.node ? `[${e.node}]` : "";
  const extra =
    e.data && Object.keys(e.data).length > 0 && e.kind !== "run:start"
      ? `  ${Object.entries(e.data)
          .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`)
          .join(" ")}`
      : "";
  return `  ${secs}s ${glyph} ${where} ${e.message}${extra}`.replace(/\s+$/, "");
}

export const bus = new EventBus();

export function emit(input: EmitInput): TraceEvent {
  return bus.emit(input);
}
