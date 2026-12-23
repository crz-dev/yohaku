#!/usr/bin/env node
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { ProjectError, analyze, projectRoot } from "./analyze.ts";
import { readApprovals, removeApproval, writeApproval } from "./approvals.ts";
import { check } from "./check.ts";
import type { CheckResult, CheckedDecision, Finding } from "./check.ts";
import { canonical } from "./evaluate.ts";

const USAGE = `yohaku - a decision compiler for TypeScript

  yohaku check                      report decisions and what depends on them
  yohaku check --production         fail while a required decision is unapproved
  yohaku explain <id>               show a decision and every path to it
  yohaku approve <id> --by <name>   approve the current value (interactive)
  yohaku revoke <id>                withdraw an approval

  -p, --project <path>   tsconfig file or its directory (default: .)
      --entry <file>     check only what this file loads (repeatable)
      --note <text>      reason to record with an approval
      --json             machine-readable output for check

Exit status: 0 passed, 1 failed, 2 could not run.`;

class UsageError extends Error {}

/**
 * Text from source files is written by agents and read by the human who is about
 * to approve it. Control and bidi characters could make the terminal show
 * something other than what is being approved.
 */
function clean(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (char) => `\\u{${char.codePointAt(0)!.toString(16)}}`);
}

function print(line = ""): void {
  process.stdout.write(`${line}\n`);
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function printFinding(kind: string, { file, line, code, message }: Finding): void {
  const place = file ? `${file}${line ? `:${line}` : ""}: ` : "";
  print(clean(`${place}${kind} ${code}: ${message}`));
}

function printCheck(result: CheckResult): void {
  for (const item of result.decisions) {
    const label = item.status + (item.required ? "" : ", optional");
    print(clean(`${item.id} = ${canonical(item.value)} [${label}]`));
    print(clean(`  ${item.question}`));
    print(clean(`  ${item.file}:${item.line}, ${plural(item.dependents.length, "dependent")}`));
  }
  if (result.decisions.length > 0) print();
  for (const finding of result.warnings) printFinding("warning", finding);
  for (const finding of result.errors) printFinding("error", finding);
  const open = result.decisions.filter((item) => item.status !== "approved").length;
  const mode = result.production ? "production" : "development";
  print(
    `${result.ok ? "passed" : "failed"} (${mode}): ${plural(result.files, "file")}, ` +
    `${plural(result.decisions.length, "decision")}, ${open} unapproved, ${plural(result.errors.length, "error")}`,
  );
}

function printDecision(item: CheckedDecision): void {
  print(clean(`${item.id} [${item.status}]`));
  print(clean(`  question      ${item.question}`));
  print(clean(`  value         ${canonical(item.value)}`));
  if (item.alternatives.length > 0) print(clean(`  alternatives  ${item.alternatives.map(canonical).join(", ")}`));
  if (item.because) print(clean(`  because       ${item.because}`));
  print(clean(`  declared at   ${item.file}:${item.line}`));
  if (item.approval) {
    print(clean(`  approved      ${canonical(item.approval.value)} by ${item.approval.approvedBy}, ${item.approval.approvedAt}`));
    if (item.approval.question !== item.question) print(clean(`  when asked    ${item.approval.question}`));
  }
  print(`  dependents    ${item.dependents.length}`);
  for (const dependent of item.dependents) {
    print(clean(`    ${dependent.file}:${dependent.line}  ${dependent.path.join(" -> ")}`));
  }
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      project: { type: "string", short: "p", default: "." },
      entry: { type: "string", multiple: true, default: [] },
      production: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      by: { type: "string" },
      note: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const [command, id, ...extra] = positionals;
  if (values.help || !command) {
    print(USAGE);
    return values.help ? 0 : 2;
  }
  if (extra.length > 0 || (command === "check" && id)) throw new UsageError("too many arguments");

  const root = projectRoot(values.project);
  const run = (production: boolean) =>
    check(analyze({ project: values.project, entries: values.entry }), readApprovals(root), production);

  if (command === "check") {
    const result = run(values.production);
    if (values.json) print(JSON.stringify(result, null, 2));
    else printCheck(result);
    return result.ok ? 0 : 1;
  }
  if (command !== "explain" && command !== "approve" && command !== "revoke") {
    throw new UsageError(`unknown command "${command}"`);
  }
  if (!id) throw new UsageError(`${command} needs a decision id`);
  if (command === "revoke") {
    if (!removeApproval(root, id)) throw new UsageError(`"${id}" has no approval`);
    print(`revoked ${id}`);
    return 0;
  }

  const result = run(false);
  const item = result.decisions.find((decision) => decision.id === id);
  if (!item) {
    for (const finding of result.errors) printFinding("error", finding);
    throw new UsageError(`no decision "${id}"`);
  }
  printDecision(item);
  if (command === "explain") return 0;

  if (!values.by?.trim()) throw new UsageError("approve needs --by <name>");
  if (item.status === "approved") {
    print("\nalready approved");
    return 0;
  }
  // Keeps an agent from approving by habit. It is not a security boundary; see SECURITY.md.
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new UsageError("approve must be run by a person in an interactive terminal");
  }
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(`\nType the id to approve ${clean(canonical(item.value))}: `);
  prompt.close();
  if (answer.trim() !== id) {
    print("not approved");
    return 1;
  }
  writeApproval(root, {
    version: 1,
    id,
    question: item.question,
    value: item.value,
    approvedBy: values.by.trim(),
    approvedAt: new Date().toISOString(),
    ...(values.note ? { note: values.note } : {}),
  });
  print(`approved ${id}`);
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  const known = error instanceof UsageError || error instanceof ProjectError ||
    (error as { code?: string }).code?.startsWith("ERR_PARSE_ARGS");
  process.stderr.write(`yohaku: ${known ? clean((error as Error).message) : (error as Error).stack}\n`);
  process.exitCode = 2;
}
