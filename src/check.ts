import type { Analysis, Decision, Location } from "./analyze.ts";
import { statusOf } from "./approvals.ts";
import type { Approval, ApprovalStore, Status } from "./approvals.ts";

export interface CheckedDecision extends Decision {
  readonly status: Status;
  readonly approval: Approval | undefined;
}

export interface Finding extends Partial<Location> {
  readonly code: string;
  readonly message: string;
}

export interface CheckResult {
  readonly ok: boolean;
  readonly production: boolean;
  readonly files: number;
  readonly decisions: readonly CheckedDecision[];
  readonly errors: readonly Finding[];
  readonly warnings: readonly Finding[];
}

/** Combines what the code assumes with what humans have approved. */
export function check(analysis: Analysis, store: ApprovalStore, production: boolean): CheckResult {
  const errors: Finding[] = [...analysis.problems];
  const warnings: Finding[] = [];
  const decisions = analysis.decisions.map((decision): CheckedDecision => {
    const approval = store.approvals.get(decision.id);
    return { ...decision, approval, status: statusOf(decision, approval) };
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
        : "has not been approved";
      blocking.push({ code: decision.status, file: decision.file, line: decision.line, message: `${decision.id} ${reason}` });
    }
  }
  return { ok: errors.length === 0, production, files: analysis.files, decisions, errors, warnings };
}
