#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isatty } from "node:tty";
import { parseArgs } from "node:util";
import { ProjectError, analyze, projectRoot } from "./analyze.ts";
import { ApproversError, readApprovals, readApprovers, removeApproval, signedText, writeApproval } from "./approvals.ts";
import type { Approval } from "./approvals.ts";
import { AGENT_INSTRUCTIONS } from "./agents.ts";
import { check } from "./check.ts";
import type { CheckResult, CheckedDecision, Finding } from "./check.ts";
import { canonical } from "./evaluate.ts";
import { scan } from "./scan.ts";
import { NAMESPACE, NAME_PATTERN, isUnprotected, rejectSignature } from "./signatures.ts";

const USAGE = `yohaku - a decision compiler for TypeScript

  yohaku check                      report decisions and what depends on them
  yohaku check --production         fail while a required decision is unapproved
  yohaku explain <id>               show a decision and every path to it
  yohaku approve <id> --by <name>   approve the current value (interactive)
  yohaku revoke <id>                withdraw an approval
  yohaku scan [--since <git ref>]   list likely guesses that were not declared
  yohaku agents                     print instructions for coding agents

  -p, --project <path>   tsconfig file or its directory (default: .)
      --entry <file>     check only what this file loads (repeatable)
      --approvers <file> people whose signatures count (default: .yohaku/approvers)
      --key <file>       SSH key to sign an approval with
      --note <text>      reason to record with an approval
      --json             machine-readable output for check and scan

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
  if (item.rejection) print(clean(`  not counted   ${item.rejection}`));
  print(`  dependents    ${item.dependents.length}`);
  for (const dependent of item.dependents) {
    print(clean(`    ${dependent.file}:${dependent.line}  ${dependent.path.join(" -> ")}`));
  }
}

/** Signs with the OpenSSH tools, so that passphrases, agents and hardware keys work as usual. */
function sign(approval: Approval, key: string): Approval {
  const directory = mkdtempSync(join(tmpdir(), "yohaku-sign-"));
  try {
    writeFileSync(join(directory, "approval"), signedText(approval));
    // Runs in an empty directory because Windows looks there for the program first.
    execFileSync("ssh-keygen", ["-Y", "sign", "-n", NAMESPACE, "-f", key, "approval"], { cwd: directory, stdio: "inherit" });
    return { ...approval, signature: readFileSync(join(directory, "approval.sig"), "utf8").replaceAll("\r", "") };
  } catch (error) {
    const missing = (error as { code?: string }).code === "ENOENT";
    throw new UsageError(missing ? "signing needs ssh-keygen, which is part of OpenSSH" : "the approval was not signed");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * Reads a line without opening `process.stdin`. On Windows the stream would keep
 * reading in the background and swallow the passphrase meant for ssh-keygen.
 */
function ask(question: string): string {
  process.stdout.write(question);
  const bytes: number[] = [];
  const byte = Buffer.alloc(1);
  while (readSync(0, byte) === 1 && byte[0] !== 10) bytes.push(byte[0]!);
  return Buffer.from(bytes).toString("utf8").trim();
}

function main(argv: string[]): number {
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
      key: { type: "string" },
      approvers: { type: "string" },
      since: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const [command, id, ...extra] = positionals;
  if (values.help || !command) {
    print(USAGE);
    return values.help ? 0 : 2;
  }
  if (extra.length > 0 || (id && ["check", "scan", "agents"].includes(command))) {
    throw new UsageError("too many arguments");
  }
  if (command === "agents") {
    process.stdout.write(AGENT_INSTRUCTIONS);
    return 0;
  }
  if (command === "scan") {
    const suspects = scan(values.project, values.since);
    if (values.json) print(JSON.stringify(suspects, null, 2));
    else {
      for (const { file, line, text, reason } of suspects) print(clean(`${file}:${line}: ${text} (${reason})`));
      print(`${plural(suspects.length, "possible undeclared decision")}`);
    }
    return 0;
  }

  const root = projectRoot(values.project);
  const approvers = readApprovers(root, values.approvers);
  const run = (production: boolean) =>
    check(analyze({ project: values.project, entries: values.entry }), readApprovals(root), production, approvers);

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

  const by = values.by ?? "";
  if (!NAME_PATTERN.test(by)) throw new UsageError("approve needs --by <name>, a plain name such as a user name");
  if (item.status === "approved") {
    print("\nalready approved");
    return 0;
  }
  // These two do not affect what is shown; approving can even be what resolves them.
  const gaps = result.errors.filter(({ code }) => code !== "unsettled" && code !== "invalid-approval");
  if (gaps.length > 0) {
    print();
    for (const finding of gaps) printFinding("error", finding);
    throw new UsageError("the list of dependents may be incomplete; fix these errors before approving");
  }
  if (approvers && !values.key) throw new UsageError("this project only accepts signed approvals; pass --key <file>");
  const key = values.key && resolve(values.key);
  if (key && !existsSync(key)) throw new UsageError(`no key at ${key}`);
  if (key && isUnprotected(readFileSync(key, "utf8"))) {
    print("\nwarning: this key has no passphrase, so any program running as you can approve with it");
  }
  // Keeps an agent from approving by habit. It is not a security boundary; see SECURITY.md.
  if (!isatty(0) || !isatty(1)) {
    throw new UsageError("approve must be run by a person in an interactive terminal");
  }
  // Repeats what will be recorded, because a long list of dependents may have pushed it off the screen.
  print();
  print(clean(item.question));
  print(clean(`  ${canonical(item.value)}, approved by ${by}${values.note ? `, note: ${values.note}` : ""}`));
  if (ask(`Type the id to approve ${clean(canonical(item.value))}: `) !== id) {
    print("not approved");
    return 1;
  }
  let approval: Approval = {
    version: 1,
    id,
    question: item.question,
    value: item.value,
    approvedBy: by,
    approvedAt: new Date().toISOString(),
    ...(values.note ? { note: values.note } : {}),
  };
  if (key) approval = sign(approval, key);
  const rejection = approvers && rejectSignature(signedText(approval), approval.signature ?? "", by, approvers);
  if (rejection) throw new UsageError(`not approved: ${rejection}`);
  writeApproval(root, approval);
  print(`approved ${id}`);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  const known = error instanceof UsageError || error instanceof ProjectError || error instanceof ApproversError ||
    (error as { code?: string }).code?.startsWith("ERR_PARSE_ARGS");
  process.stderr.write(`yohaku: ${known ? clean((error as Error).message) : (error as Error).stack}\n`);
  process.exitCode = 2;
}
