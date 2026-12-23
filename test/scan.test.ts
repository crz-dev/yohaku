import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ProjectError } from "../packages/cli/src/analyze.ts";
import { scan, scanFile } from "../packages/cli/src/scan.ts";
import { TTL, project } from "./helpers.ts";

const texts = (source: string) => scanFile("a.tsx", source).map((item) => item.text);

test("finds numbers with a policy name, wherever they are bound", () => {
  assert.deepEqual(texts(`
    const MAX_RETRIES = 3;
    const TAX_RATE = 0.08;
    const DISCOUNT_FACTOR = -0.5;
    const options = { sessionTimeout: 60 * 30, name: 5 };
    class A { graceDays = 14; }
    function f(limit = 20, { interval = 250 } = {}) {}
  `), [
    "MAX_RETRIES = 3",
    "TAX_RATE = 0.08",
    "DISCOUNT_FACTOR = -0.5",
    "sessionTimeout = 60 * 30",
    "graceDays = 14",
    "limit = 20",
    "interval = 250",
  ]);
});

test("finds policy allowlists and blocklists of strings", () => {
  assert.deepEqual(texts(`
    const ALLOWED_MIME_TYPES = ["image/png", "image/jpeg"] as const;
    const BLOCKED_EXTENSIONS = new Set<string>([".exe", \`.sh\`]);
    const MAX_ALLOWED_TIERS = ["free" as const, "pro"];
    const emptyAllowed: string[] = [];
    const ALLOWED_CODES = [200, 404];
    const ALLOWED_COUNT = 5;
  `), [
    `ALLOWED_MIME_TYPES = ["image/png", "image/jpeg"] as const`,
    "BLOCKED_EXTENSIONS = new Set<string>([\".exe\", `.sh`])",
    `MAX_ALLOWED_TIERS = ["free" as const, "pro"]`,
  ]);
});

test("ignores neutral values, other names and declared decisions", () => {
  assert.deepEqual(texts(`
    const limit = 0; const minimum = 1; const discount = -1; const accelerated = 5; const timeout = getTimeout();
    const x = decision({ id: "x", question: "q", assume: { limit: 5, taxRate: 0.08, allowed: ["a"] } });
  `), []);
});

test("finds hedging comments, but not strings or @assumes tags", () => {
  assert.deepEqual(texts(`
    // Keep deleted rows for now.
    const keep = true; /* assumed */
    /** @assumes auth.session-ttl */
    export function verify() {}
    // @assumes auth.session-ttl -- placeholder until reviewed
    const text = "for now // placeholder";
    const view = <p>// guess</p>;
  `), ["for now", "assumed", "placeholder"]);
});

test("--since looks only at lines added since then", () => {
  const root = project({ "a.ts": "export const limit = 10;\n", "b.ts": TTL, "a.test.ts": "const limit = 9;", "d.ts": "let n = 0;" });
  const git = (...args: string[]) => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-qm", "base");
  git("checkout", "-qb", "work");
  writeFileSync(join(root, "a.ts"), "export const limit = 10;\nexport const fee = 30;\n");
  // Without a final newline, git adds a marker line. The last line here looks like a file header.
  writeFileSync(join(root, "d.ts"), "let n = 0;\nconst rate = 5;\n++ n;");
  git("commit", "-qam", "work");
  writeFileSync(join(root, "c.ts"), "export const quota = 7;\n");
  assert.deepEqual(scan(root, "main").map((item) => `${item.file}:${item.line} ${item.text}`), ["a.ts:2 fee = 30", "c.ts:1 quota = 7", "d.ts:2 rate = 5"]);
  assert.deepEqual(scan(root).map((item) => item.file), ["a.ts", "a.ts", "c.ts", "d.ts"]);
  assert.throws(() => scan(root, "no-such-branch"), ProjectError);
  assert.throws(() => scan(root, "--output=x"), ProjectError);
});
