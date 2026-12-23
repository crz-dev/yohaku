import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canonical } from "./evaluate.ts";
import type { Static } from "./index.ts";
import { NAME_PATTERN, parseApprovers } from "./signatures.ts";
import type { Approver } from "./signatures.ts";

/** A human's answer. It covers one question and one value; change either and it no longer applies. */
export interface Approval {
  readonly version: 1;
  readonly id: string;
  readonly question: string;
  readonly value: Static;
  readonly approvedBy: string;
  readonly approvedAt: string;
  readonly note?: string;
  /** SSH signature over everything else in the file. */
  readonly signature?: string;
}

export interface ApprovalStore {
  readonly approvals: ReadonlyMap<string, Approval>;
  readonly invalid: readonly { readonly file: string; readonly reason: string }[];
}

export type Status = "approved" | "unverified" | "stale" | "provisional";

export const ID_PATTERN = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const DIRECTORY = join(".yohaku", "approvals");

export function readApprovals(root: string): ApprovalStore {
  const approvals = new Map<string, Approval>();
  const invalid: { file: string; reason: string }[] = [];
  const directory = join(root, DIRECTORY);
  if (!existsSync(directory)) return { approvals, invalid };
  for (const name of readdirSync(directory).sort()) {
    if (!name.endsWith(".json")) continue;
    const file = `.yohaku/approvals/${name}`;
    try {
      const approval = parse(JSON.parse(readFileSync(join(directory, name), "utf8")));
      if (`${approval.id}.json` !== name) throw new Error(`id "${approval.id}" does not match the file name`);
      approvals.set(approval.id, approval);
    } catch (error) {
      invalid.push({ file, reason: (error as Error).message });
    }
  }
  return { approvals, invalid };
}

/**
 * The people whose signatures count, or `undefined` if approvals are not signed.
 * A file that was asked for by name must exist; otherwise deleting it would turn checking off.
 */
export function readApprovers(root: string, path?: string): Approver[] | undefined {
  const file = path ?? join(root, ".yohaku", "approvers");
  if (path === undefined && !existsSync(file)) return undefined;
  try {
    return parseApprovers(readFileSync(file, "utf8"));
  } catch (error) {
    throw new ApproversError(`cannot use approvers file ${file}: ${(error as Error).message}`);
  }
}

export class ApproversError extends Error {}

/** The exact text a signature covers. */
export function signedText({ signature: _, ...rest }: Approval): string {
  return canonical(rest as unknown as Static);
}

export function writeApproval(root: string, approval: Approval): void {
  parse(approval);
  mkdirSync(join(root, DIRECTORY), { recursive: true });
  writeFileSync(join(root, DIRECTORY, `${approval.id}.json`), `${JSON.stringify(approval, null, 2)}\n`);
}

export function removeApproval(root: string, id: string): boolean {
  if (!ID_PATTERN.test(id)) return false;
  const file = join(root, DIRECTORY, `${id}.json`);
  if (!existsSync(file)) return false;
  rmSync(file);
  return true;
}

export function statusOf(
  decision: { readonly question: string; readonly value: Static },
  approval: Approval | undefined,
): Exclude<Status, "unverified"> {
  if (!approval) return "provisional";
  const matches =
    approval.question === decision.question && canonical(approval.value) === canonical(decision.value);
  return matches ? "approved" : "stale";
}

function parse(data: unknown): Approval {
  if (typeof data !== "object" || data === null) throw new Error("not an object");
  const record = data as Record<string, unknown>;
  if (record["version"] !== 1) throw new Error("unsupported version");
  for (const key of ["id", "question", "approvedBy", "approvedAt"]) {
    const value = record[key];
    if (typeof value !== "string" || value.trim() === "") throw new Error(`"${key}" must be a non-empty string`);
  }
  if (!ID_PATTERN.test(record["id"] as string)) throw new Error("malformed id");
  if (!NAME_PATTERN.test(record["approvedBy"] as string)) throw new Error('"approvedBy" must be a plain name, like a user name');
  for (const key of ["note", "signature"]) {
    if (record[key] !== undefined && typeof record[key] !== "string") throw new Error(`"${key}" must be a string`);
  }
  if (record["value"] === undefined) throw new Error('"value" is missing');
  return data as Approval;
}
