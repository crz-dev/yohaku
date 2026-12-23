import type { Analysis, Decision, Location } from "./analyze.ts";
import { signedText, statusOf } from "./approvals.ts";
import type { Approval, ApprovalStore, Status } from "./approvals.ts";
import { rejectSignature } from "./signatures.ts";
import type { Approver } from "./signatures.ts";

export interface CheckedDecision extends Decision {
  readonly status: Status;
  readonly approval: Approval | undefined;
  /** Why the approval does not count, if its signature is the problem. */
  readonly rejection?: string;
}

export interface Finding extends Partial<Location> {
  readonly code: string;
  readonly message: string;
}

export interface CheckResult {
  readonly ok: boolean;
  readonly production: boolean;
  /** Whether approvals had to carry an approver's signature. */
  readonly signed: boolean;
  readonly files: number;
  readonly decisions: readonly CheckedDecision[];
  readonly errors: readonly Finding[];
  readonly warnings: readonly Finding[];
}

/** Combines what the code assumes with what humans have approved. */
export function check(
  analysis: Analysis, store: ApprovalStore, production: boolean, approvers?: readonly Approver[],
): CheckResult {
  const errors: Finding[] = [...analysis.problems];
  const warnings: Finding[] = [];
  const decisions = analysis.decisions.map((decision): CheckedDecision => {
    const approval = store.approvals.get(decision.id);
    const status = statusOf(decision, approval);
    if (approvers && approval && status === "approved") {
      const rejection = approval.signature === undefined
        ? "the approval is not signed"
        : rejectSignature(signedText(approval), approval.signature, approval.approvedBy, approvers);
      if (rejection) return { ...decision, approval, status: "unverified", rejection };
    }
    return { ...decision, approval, status };
  });

  for (const { file, reason } of store.invalid) {
    errors.push({ code: "invalid-approval", file, message: reason });
  }
  for (const decision of decisions) {
    if (decision.status === "approved") continue;
    for (const dependent of decision.dependents) {
      if (!dependent.settled) continue;
      errors.push({
        code: "unsettled",
        file: dependent.file,
        line: dependent.line,
        message: `${dependent.name} is @settled but rests on ${decision.id} (${decision.status}): ${dependent.path.join(" -> ")}`,
      });
    }
    const blocking = decision.required ? errors : warnings;
    if (production) {
      const reason = decision.status === "stale"
        ? "changed since it was approved"
        : decision.rejection ? `has an approval that does not count: ${decision.rejection}`
        : "has not been approved";
      blocking.push({ code: decision.status, file: decision.file, line: decision.line, message: `${decision.id} ${reason}` });
    }
  }
  if (production && !approvers && decisions.some((decision) => decision.status === "approved")) {
    warnings.push({ code: "unsigned", message: "approvals are not signed, so anybody who can edit the repository can approve" });
  }
  return { ok: errors.length === 0, production, signed: approvers !== undefined, files: analysis.files, decisions, errors, warnings };
}
