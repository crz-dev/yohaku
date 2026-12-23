import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { TTL, project } from "./helpers.ts";

const cli = fileURLToPath(new URL("../packages/cli/src/cli.ts", import.meta.url));
// `script` provides a real terminal. CI runs this on Linux.
const skip = process.platform !== "linux" || spawnSync("script", ["--version"]).status !== 0;

/** Runs the CLI in a terminal, answering each prompt when it appears. */
function inTerminal(root: string, args: string[], answers: [prompt: RegExp, answer: string][]) {
  const command = [process.execPath, cli, ...args, "-p", root].map((part) => `'${part}'`).join(" ");
  const child = spawn("script", ["-qec", command, "/dev/null"]);
  let output = "";
  let seen = 0;
  child.stdout.on("data", (data) => {
    output += data;
    const next = answers[0];
    if (!next || !next[0].test(output.slice(seen))) return;
    seen = output.length;
    answers.shift();
    child.stdin.write(`${next[1]}\n`);
  });
  return new Promise<{ status: number | null; output: string }>((done) => child.on("close", (status) => done({ status, output })));
}

test("a person can approve and sign at a terminal", { skip, timeout: 60_000 }, async () => {
  const root = project({ "ttl.ts": TTL });
  const key = join(root, "key");
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "correct horse", "-f", key]);
  const file = join(root, ".yohaku", "approvals", "ttl.json");
  const approve = ["approve", "ttl", "--by", "alice"];

  const declined = await inTerminal(root, approve, [[/Type the id/, "no"]]);
  assert.deepEqual([declined.status, existsSync(file)], [1, false], declined.output);

  const plain = await inTerminal(root, [...approve, "--note", "asked-legal"], [[/Type the id/, "ttl"]]);
  assert.match(plain.output, /How long\?\s+3600, approved by alice, note: asked-legal\s+Type the id/);
  assert.deepEqual([plain.status, existsSync(file)], [0, true], plain.output);

  writeFileSync(join(root, ".yohaku", "approvers"), `alice ${readFileSync(`${key}.pub`, "utf8")}`);
  const unsigned = await inTerminal(root, approve, []);
  assert.match(unsigned.output, /only accepts signed approvals/);

  const wrong = await inTerminal(root, ["approve", "ttl", "--by", "bob", "--key", key], [[/Type the id/, "ttl"], [/passphrase/, "correct horse"]]);
  assert.match(wrong.output, /not approved: the signing key does not belong/);

  const signed = await inTerminal(root, [...approve, "--key", key], [[/Type the id/, "ttl"], [/passphrase/, "correct horse"]]);
  assert.equal(signed.status, 0, signed.output);
  const result = spawnSync(process.execPath, [cli, "check", "--production", "-p", root, "--approvers", join(root, ".yohaku", "approvers")], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout);
  assert.doesNotMatch(result.stdout, /warning/);
});
