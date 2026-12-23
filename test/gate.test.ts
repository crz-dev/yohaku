import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ProjectError, analyze } from "../packages/cli/src/analyze.ts";
import { readApprovals, removeApproval, writeApproval } from "../packages/cli/src/approvals.ts";
import { check } from "../packages/cli/src/check.ts";
import { TTL, project } from "./helpers.ts";

const run = (root: string, production = true, entries: string[] = []) =>
  check(analyze({ project: root, entries: entries.map((entry) => join(root, entry)) }), readApprovals(root), production);
const codes = (result: ReturnType<typeof run>) => result.errors.map((error) => error.code);
const approve = (root: string, value: number, question = "How long?") =>
  writeApproval(root, { version: 1, id: "ttl", question, value, approvedBy: "reviewer", approvedAt: "2026-01-01T00:00:00.000Z" });

test("an unapproved decision passes development and fails production", () => {
  const root = project({ "ttl.ts": TTL });
  assert.equal(run(root, false).ok, true);
  assert.deepEqual(codes(run(root)), ["provisional"]);
});

test("approval opens production, and revoking closes it", () => {
  const root = project({ "ttl.ts": TTL });
  approve(root, 3600);
  assert.equal(run(root).ok, true);
  assert.equal(removeApproval(root, "ttl"), true);
  assert.equal(run(root).ok, false);
});

test("changing the value or the question invalidates the approval", () => {
  const root = project({ "ttl.ts": TTL });
  approve(root, 60);
  assert.deepEqual(codes(run(root)), ["stale"]);
  approve(root, 3600, "How short?");
  assert.deepEqual(codes(run(root)), ["stale"]);
});

test("reformatting a value or reordering its keys does not", () => {
  const root = project({ "a.ts": `import { decision } from "yohaku";
    decision({ id: "ttl", question: "How long?", assume: { b: 6e1 * 60, "a": [1,] } });` });
  writeApproval(root, { version: 1, id: "ttl", question: "How long?", value: { a: [1], b: 3600 }, approvedBy: "r", approvedAt: "now" });
  assert.equal(run(root).ok, true);
});

test("an optional decision warns", () => {
  const root = project({ "ttl.ts": TTL.replace("assume: 3600", "assume: 3600, required: false") });
  const result = run(root);
  assert.equal(result.ok, true);
  assert.deepEqual(result.warnings.map((item) => item.code), ["provisional"]);
});

test("@settled fails even in development, until the decision is approved", () => {
  const root = project({
    "ttl.ts": TTL,
    "pay.ts": `import { ttl } from "./ttl"; const window = () => ttl;
      /** @settled */ export function charge() { return window(); }
      /** @settled */ export function refund() { return 1; }`,
  });
  const result = run(root, false);
  assert.deepEqual(codes(result), ["unsettled"]);
  assert.match(result.errors[0]!.message, /charge -> window -> ttl/);
  approve(root, 3600);
  assert.equal(run(root, false).ok, true);
});

test("a malformed approval is an error, not an absent one", () => {
  const root = project({ "ttl.ts": TTL });
  approve(root, 3600);
  const file = join(root, ".yohaku", "approvals", "other.json");
  for (const text of ["{", "null", "{}", JSON.stringify({ version: 1, id: "ttl", question: "q", value: 1, approvedBy: "r", approvedAt: "now" })]) {
    writeFileSync(file, text);
    assert.deepEqual(codes(run(root, false)), ["invalid-approval"], text);
  }
});

test("an id cannot address a file outside the approvals directory", () => {
  const root = project({ "ttl.ts": TTL });
  assert.equal(removeApproval(root, "../../tsconfig"), false);
  assert.throws(() => writeApproval(root, { version: 1, id: "../x", question: "q", value: 1, approvedBy: "r", approvedAt: "now" }));
});

test("--entry covers exactly what the entry loads", () => {
  const root = project({
    "ttl.ts": TTL,
    "side.ts": `import "./ttl"; export {};`,
    "loads.ts": `import "./side";`,
    "lazy.ts": `export const load = () => import("./side");`,
    "common.ts": `declare const require: (name: string) => unknown; require("./side"); export {};`,
    "types.ts": `import type { ttl } from "./ttl"; export type T = typeof ttl;`,
    "clean.ts": `export const x = 1;`,
  });
  for (const entry of ["loads.ts", "lazy.ts", "common.ts"]) assert.deepEqual(codes(run(root, true, [entry])), ["provisional"], entry);
  for (const entry of ["types.ts", "clean.ts"]) assert.deepEqual(run(root, true, [entry]).decisions, [], entry);
  assert.throws(() => run(root, true, ["missing.ts"]), ProjectError);
});

test("what cannot be analyzed fails instead of passing", () => {
  assert.deepEqual(codes(run(project({ "a.ts": `import "./gone";` }))), ["unanalyzed-import"]);
  assert.deepEqual(codes(run(project({ "a.ts": `import "./auth.service";` }))), ["unanalyzed-import"]);
  assert.deepEqual(codes(run(project({ "a.ts": `import { x } from "not-installed"; x();` }))), ["unanalyzed-import"]);
  assert.deepEqual(codes(run(project({ "a.ts": `import "./b.js";`, "b.js": `1;` }))), ["unanalyzed-import"]);
  const alias = project({ "ttl.ts": TTL, "env.d.ts": `declare module "@app/ttl" { export const ttl: number }`, "a.ts": `import "@app/ttl";` });
  assert.deepEqual(codes(run(alias)), ["provisional"]);
  assert.deepEqual(codes(run(alias, true, ["a.ts"])), ["unanalyzed-import"]);
  const computed = project({ "a.ts": `export const load = (name: string) => import(name);` });
  assert.equal(run(computed).ok, true);
  assert.deepEqual(codes(run(computed, true, ["a.ts"])), ["unanalyzed-import"]);
  assert.ok(codes(run(project({ "a.ts": `const = ;` }))).includes("syntax-error"));
});

test("a file cannot hide by posing as the yohaku package", () => {
  const root = project({ "fake/package.json": `{ "name": "yohaku" }`, "fake/src/index.ts": TTL });
  assert.deepEqual(codes(run(root)), ["provisional"]);
});

test("nothing else can take the place of the yohaku package", () => {
  const fake = "function decision<T>(spec: { id: string; question: string; assume: T }): T;";
  const disguises: Record<string, string>[] = [
    { "env.d.ts": `declare module "yohaku" { export ${fake} }` },
    { "more.ts": `declare module "yohaku" { export ${fake} } export {};` },
  ];
  for (const files of disguises) {
    const result = run(project({ "ttl.ts": TTL, ...files }));
    assert.ok(codes(result).includes("unanalyzed-import"), Object.keys(files)[0]);
  }
  const nested = project(
    { "src/ttl.ts": TTL, "src/node_modules/yohaku/index.d.ts": `export declare ${fake}` }, { paths: {} });
  assert.deepEqual(codes(run(nested)), ["unanalyzed-import"]);
  const viaExport = project({ "env.d.ts": `declare module "yohaku" { export ${fake} }`, "again.ts": `export { decision } from "yohaku";` });
  assert.deepEqual(codes(run(viaExport)), ["unanalyzed-import"]);
});

test("a project that matches no files is refused", () => {
  const root = project({ "a.ts": "export {};" });
  writeFileSync(join(root, "tsconfig.json"), JSON.stringify({ files: [], references: [{ path: "./app" }] }));
  assert.throws(() => run(root), ProjectError);
  assert.throws(() => run(project({ "env.d.ts": "export {};" })), ProjectError);
  assert.throws(() => run(join(root, "nowhere")), ProjectError);
});

test("assets and built-in modules need no analysis", () => {
  const root = project({ "a.ts": `import "./a.css"; import { join } from "node:path"; join();` });
  mkdirSync(join(root, "x"));
  assert.equal(run(root).ok, true);
});
