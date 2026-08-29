/**
 * Fault injection. These switches are how the demo is rehearsed, so they are
 * first-class features — not test scaffolding.
 *
 *   --fault guardrail                 (a) agent attempts an out-of-scope write during Build
 *   --fault code:<sliceId>            (b) slice fails Verify past the cap, classified code defect => rollback + safe-stop
 *   --fault structural:<sliceId>      (c) slice fails Verify past the cap, classified structural => re-plan
 *   --fault baseline[:<sliceId>]      (d) brownfield slice breaks the pre-existing suite => regression gate
 *
 * `<sliceId>` defaults to slice-1.
 */
import { DEFAULT_SLICE_ID, type FaultConfig } from "../../config.js";

export function parseFaultFlags(specs: string[]): FaultConfig {
  const faults: FaultConfig = {};
  for (const raw of specs) {
    const [name, arg] = raw.split(":");
    const sliceId = arg && arg.trim() !== "" ? arg.trim() : DEFAULT_SLICE_ID;
    switch (name) {
      case "guardrail":
        faults.outOfScopeWrite = true;
        break;
      case "code":
      case "verify":
        faults.codeDefectSlice = sliceId;
        break;
      case "structural":
      case "replan":
        faults.structuralSlice = sliceId;
        break;
      case "baseline":
      case "regression":
        faults.baselineRegressionSlice = sliceId;
        break;
      default:
        throw new Error(
          `unknown --fault "${raw}" (expected: guardrail | code:<slice> | structural:<slice> | baseline:<slice>)`,
        );
    }
  }
  return faults;
}

export function describeFaults(faults: FaultConfig): string {
  const parts: string[] = [];
  if (faults.outOfScopeWrite) parts.push("out-of-scope write during Build");
  if (faults.codeDefectSlice) parts.push(`code defect on ${faults.codeDefectSlice}`);
  if (faults.structuralSlice) parts.push(`structural failure on ${faults.structuralSlice}`);
  if (faults.baselineRegressionSlice) parts.push(`baseline regression on ${faults.baselineRegressionSlice}`);
  return parts.length > 0 ? parts.join("; ") : "none";
}

/** Does this slice's Verify fail on every attempt, and how should the failure be classified? */
export function verifyFaultFor(
  faults: FaultConfig,
  sliceId: string,
): { fails: boolean; kind: "code" | "structural" | null; regressesBaseline: boolean } {
  if (faults.structuralSlice === sliceId) return { fails: true, kind: "structural", regressesBaseline: false };
  if (faults.codeDefectSlice === sliceId) return { fails: true, kind: "code", regressesBaseline: false };
  if (faults.baselineRegressionSlice === sliceId) return { fails: true, kind: "code", regressesBaseline: true };
  return { fails: false, kind: null, regressesBaseline: false };
}
