/**
 * Approval gate — the ONLY gate that blocks by default. Built with LangGraph's
 * `interrupt()`, which is why a checkpointer is required. The CLI drives the
 * resume with the operator's decision.
 *
 * On a re-plan the plan has already cleared this gate once this run, so the node
 * is a pass-through: it emits an operator-visible event and continues.
 */
import { interrupt } from "@langchain/langgraph";
import type { CreatorConfig } from "../../config.js";
import type { NodeBody } from "./withNode.js";
import { now } from "./shared.js";

export interface ApprovalRequest {
  kind: "plan-approval";
  planRevision: number;
  slices: Array<{ id: string; title: string; observableEndState: string }>;
}

export interface ApprovalDecision {
  approved: boolean;
  note?: string;
}

export const approval =
  (_config: CreatorConfig): NodeBody =>
  async (state, ctx) => {
    if (state.planApproved) {
      ctx.emit({
        kind: "approval:resolved",
        message: "re-plan pass-through — blocking approval gate already cleared this run",
      });
      return {};
    }

    const request: ApprovalRequest = {
      kind: "plan-approval",
      planRevision: state.planDoc!.revision,
      slices: state.planDoc!.slices.map((s) => ({
        id: s.id,
        title: s.title,
        observableEndState: s.observableEndState,
      })),
    };

    // Blocks here. Throws GraphInterrupt; resumed via Command({ resume }).
    const decision = interrupt(request) as ApprovalDecision;

    ctx.emit({
      kind: "approval:resolved",
      message: `operator ${decision.approved ? "APPROVED" : "REJECTED"} plan v${request.planRevision}${
        decision.note ? ` — ${decision.note}` : ""
      }`,
      data: { approved: decision.approved },
    });

    return {
      planApproved: Boolean(decision.approved),
      approvalDecision: decision,
      decisions: [
        {
          at: now(),
          by: "operator",
          topic: "plan approval",
          choice: decision.approved ? "approved" : "rejected",
          rationale: decision.note ?? "(no note)",
        },
      ],
    };
  };
