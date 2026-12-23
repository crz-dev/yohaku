import assert from "node:assert/strict";
import { test } from "node:test";
import ts from "typescript";
import { analyze } from "../packages/cli/src/analyze.ts";
import { TTL, analyzeFiles, codes, project } from "./helpers.ts";

const declare = (body: string) => analyzeFiles({ "main.ts": `import { decision } from "yohaku";\nconst other = 5;\n${body}` });

test("reads a declaration", () => {
  const { decisions, problems } = declare(`export const x = decision({
    id: "auth.session-ttl", question: "How long?", assume: 60 * 60, alternatives: [-1, { b: [null], a: "x" }],
    because: "common default", required: false,
  });`);
  assert.deepEqual(problems, []);
  const { dependents: _, ...rest } = decisions[0]!;
  assert.deepEqual(rest, {
    id: "auth.session-ttl", question: "How long?", value: 3600, alternatives: [-1, { b: [null], a: "x" }],
    because: "common default", required: false, file: "main.ts", line: 3,
  });
});

for (const [name, spec] of Object.entries({
  "a value defined elsewhere": `{ id: "x", question: "q", assume: other }`,
  "a call": `{ id: "x", question: "q", assume: Number("1") }`,
  "a spread": `{ ...{ id: "x" }, question: "q", assume: 1 }`,
  "a computed id": `{ id: "x" + other, question: "q", assume: 1 }`,
  "a repeated property": `{ id: "x", question: "q", assume: 1, assume: 2 }`,
  "a missing assumption": `{ id: "x", question: "q" }`,
  "an empty question": `{ id: "x", question: " ", assume: 1 }`,
  "an id that is a path": `{ id: "../x", question: "q", assume: 1 }`,
  "a non-boolean required": `{ id: "x", question: "q", assume: 1, required: 0 }`,
  "a non-finite number": `{ id: "x", question: "q", assume: 1 / 0 }`,
  "no literal at all": `other`,
})) {
  test(`rejects ${name}`, () => assert.deepEqual(codes(declare(`decision(${spec} as any);`.replace(" as any", ""))), ["invalid-declaration"]));
}

test("rejects two declarations of one id", () => {
  assert.deepEqual(codes(analyzeFiles({ "a.ts": TTL, "b.ts": TTL })), ["duplicate-id"]);
});

for (const [name, body] of Object.entries({
  "an alias": `const d = decision; d({ id: "x", question: "q", assume: 1 });`,
  "an argument": `[1].map(decision as any);`,
  "a namespace value": `import * as y from "yohaku"; const { decision: d } = y;`,
  "bracket access": `import * as y from "yohaku"; y["decision"]({ id: "x", question: "q", assume: 1 });`,
  "a cast": `(decision as any)({ id: "x", question: "q", assume: 1 });`,
  "a parenthesized dynamic import": `import(("yohaku")).then((y) => y);`,
  "a dynamic import": `import("yohaku").then((y) => y);`,
  "a bound call": `decision.call(null, { id: "x", question: "q", assume: 1 });`,
})) {
  test(`reports ${name} instead of missing the declaration`, () => {
    const found = codes(declare(body));
    assert.ok(found.length > 0 && found.every((code) => code === "indirect-use"), found.join());
  });
}

test("reports a declaration made through a destructured dynamic import", () => {
  const found = codes(analyzeFiles({
    "lib.ts": `export { decision } from "yohaku";`,
    "a.ts": `const { decision } = await import("./lib"); decision({ id: "x", question: "q", assume: 1 }); export {};`,
  }));
  assert.deepEqual(found, ["indirect-use"]);
});

test("finds declarations made through a renamed re-export or a namespace", () => {
  const analysis = analyzeFiles({
    "lib.ts": `export { decision as undecided } from "yohaku";`,
    "a.ts": `import { undecided } from "./lib"; undecided({ id: "a", question: "q", assume: 1 });`,
    "b.ts": `import * as y from "yohaku"; y.decision({ id: "b", question: "q", assume: 1 });`,
  });
  assert.deepEqual(analysis.problems, []);
  assert.deepEqual(analysis.decisions.map((item) => item.id), ["a", "b"]);
});

test("ignores an unrelated function called decision", () => {
  const analysis = analyzeFiles({ "a.ts": `const decision = (x: object) => x; decision({ id: "x" });` });
  assert.deepEqual([analysis.decisions, analysis.problems], [[], []]);
});

test("reports tags that would otherwise do nothing", () => {
  assert.deepEqual(codes(declare(`export function f() {\n/** @settled */\nconst y = 1; return y; }`)), ["misplaced-tag"]);
  assert.deepEqual(codes(declare(`class A { /** @settled */ pay() {} }`)), ["misplaced-tag"]);
  assert.deepEqual(codes(declare(`// @settled\nfunction pay() {}`)), ["misplaced-tag"]);
  assert.deepEqual(codes(declare("const text = ['@settled', `@assumes ${other} @settled`]; // see `@settled`")), []);
  assert.deepEqual(codes(declare(`export function f() { /** @settled */ const y = 1; return y; }`)), ["misplaced-tag"]);
  assert.deepEqual(codes(declare(`/** @assumes nope */ export function f() {}`)), ["unknown-decision"]);
});

test("the result type covers the assumption and its alternatives", () => {
  const root = project({ "main.ts": `
    import { decision } from "yohaku";
    const mode = decision({ id: "mode", question: "q", assume: "soft", alternatives: ["hard"] });
    export const hard: boolean = mode === "hard";
    const flag = decision({ id: "flag", question: "q", assume: true });
    export const exact: true = flag;
    const mixed = decision({ id: "mixed", question: "q", assume: { ttl: 5 }, alternatives: [null] });
    export const ttl: number | undefined = mixed?.ttl;
    // @ts-expect-error "other" was never on the table
    export const other = mode === "other";
  ` });
  assert.deepEqual(analyze({ project: root }).problems, []);
  const config = ts.getParsedCommandLineOfConfigFile(`${root}/tsconfig.json`, {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic() {} })!;
  const diagnostics = ts.getPreEmitDiagnostics(ts.createProgram(config.fileNames, config.options));
  assert.deepEqual(diagnostics.map((item) => ts.flattenDiagnosticMessageText(item.messageText, "\n")), []);
});
