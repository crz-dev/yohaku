import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { TTL, project } from "./helpers.ts";

const cli = fileURLToPath(new URL("../packages/cli/src/cli.ts", import.meta.url));
const yohaku = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });

test("check reports through its exit status", () => {
  const root = project({ "ttl.ts": TTL });
  assert.equal(yohaku("check", "-p", root).status, 0);
  const failed = yohaku("check", "-p", root, "--production");
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /ttl\.ts:3: error provisional: ttl has not been approved/);
  const json = JSON.parse(yohaku("check", "-p", root, "--production", "--json").stdout);
  assert.deepEqual([json.ok, json.decisions[0].status], [false, "provisional"]);
});

test("a run that could not happen exits 2, never 0 or 1", () => {
  const root = project({ "ttl.ts": TTL });
  for (const args of [[], ["chekc"], ["check", "--prod"], ["check", "extra"], ["check", "-p", join(root, "no")], ["explain", "none", "-p", root]]) {
    assert.equal(yohaku(...args).status, 2, args.join(" "));
  }
});

test("explain prints the chain to the decision", () => {
  const root = project({ "ttl.ts": TTL, "a.ts": `import { ttl } from "./ttl"; export const login = () => ttl;` });
  assert.match(yohaku("explain", "ttl", "-p", root).stdout, /a\.ts:1 {2}login -> ttl -> ttl/);
});

test("approve refuses to run without a person at a terminal", () => {
  const root = project({ "ttl.ts": TTL });
  const result = yohaku("approve", "ttl", "--by", "agent", "-p", root);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /interactive terminal/);
  assert.equal(existsSync(join(root, ".yohaku")), false);
});

test("approve refuses while the analysis has gaps", () => {
  const root = project({ "ttl.ts": TTL, "a.ts": `import "./gone";` });
  const result = yohaku("approve", "ttl", "--by", "alice", "-p", root);
  assert.equal(result.status, 2);
  assert.match(result.stdout, /unanalyzed-import/);
  assert.match(result.stderr, /may be incomplete/);
});

test("source text cannot control the reviewer's terminal", () => {
  const root = project({ "a.ts": `import { decision } from "yohaku";
    decision({ id: "x", question: "Safe?\\u001b[2K\\u202e", assume: "\\u009b1A" });` });
  const { stdout } = yohaku("explain", "x", "-p", root);
  assert.doesNotMatch(stdout, /[\u001b\u202e\u009b]/);
  assert.match(stdout, /Safe\?\\u\{1b\}\[2K\\u\{202e\}/);
});
