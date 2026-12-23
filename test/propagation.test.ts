import assert from "node:assert/strict";
import { test } from "node:test";
import { TTL, analyzeFiles, dependents } from "./helpers.ts";

/** Analyzes `main.ts` next to `ttl.ts`, and checks which names depend on the decision and which do not. */
function propagates(name: string, source: string, expected: { yes: string[]; no?: string[] }) {
  test(name, () => {
    const analysis = analyzeFiles({ "ttl.ts": TTL, "main.tsx": `import { ttl } from "./ttl";\n${source}` });
    assert.deepEqual(analysis.problems, []);
    const actual = dependents(analysis);
    for (const item of expected.yes) assert.ok(actual.includes(item), `${item} should depend on ttl; got ${actual.join(", ")}`);
    for (const item of expected.no ?? []) assert.ok(!actual.includes(item), `${item} should not depend on ttl`);
  });
}

propagates("through calls, transitively", `
  function expires(now: number) { return now + ttl; }
  export function login() { return expires(0); }
  export function unrelated() { return 1; }
`, { yes: ["ttl", "expires", "login"], no: ["unrelated"] });

propagates("through conditions", `
  export function mode() { if (ttl > 10) return "long"; return "short"; }
`, { yes: ["mode"] });

propagates("only through the property that is read", `
  const config = { session: { ttl, name: "sid" }, port: 80 } as const;
  export const a = () => config.session.ttl;
  export const b = () => config.session.name;
  export const c = () => config.port;
  export const all = () => config;
`, { yes: ["config.session.ttl", "a", "all"], no: ["b", "c", "config.port"] });

propagates("through any property of a replaceable object", `
  let config = { ttl: 1 };
  export function reload() { config = { ttl }; }
  export const read = () => config.ttl;
`, { yes: ["read"] });

propagates("through mutable state", `
  let current = 0;
  export function init() { current = ttl; }
  export const read = () => current;
`, { yes: ["init", "read"] });

propagates("through conditional writes", `
  let current = 0;
  export function init() { if (ttl > 5) current = 1; }
  export const read = () => current;
`, { yes: ["read"] });

propagates("through destructuring writes", `
  let current = 0;
  export function init() { ({ current } = { current: ttl }); }
  export const read = () => current;
`, { yes: ["read"] });

propagates("through collections", `
  const cache = new Map<string, number>();
  export function init() { cache.set("ttl", ttl); }
  export const read = () => cache.get("ttl");
`, { yes: ["read"] });

propagates("not through calls on project objects", `
  const logger = { info(value: unknown) { return String(value); } };
  export function login() { logger.info(ttl); }
  export function logout() { logger.info("bye"); }
`, { yes: ["login"], no: ["logout"] });

propagates("not from a caller into a shared helper", `
  const double = (value: number) => value * 2;
  export const a = () => double(ttl);
  export const b = () => double(1);
`, { yes: ["a"], no: ["double", "b"] });

propagates("through constructor injection", `
  class Session {
    private readonly limit: number;
    constructor(limit: number) { const padded = limit + 1; this.limit = padded; }
    expired(age: number) { return age > this.limit; }
    id() { return 1; }
  }
  export const make = () => new Session(ttl);
  export const use = (session: Session) => session.expired(5);
  export const name = (session: Session) => session.id();
`, { yes: ["Session.limit", "Session.expired", "make", "use"], no: ["Session.id", "name"] });

propagates("through parameter properties", `
  class Session {
    constructor(private readonly limit: number) {}
    expired(age: number) { return age > this.limit; }
  }
  export const make = () => new Session(ttl);
  export const use = (session: Session) => session.expired(5);
`, { yes: ["Session.expired", "use"] });

propagates("through overloads, to the implementation", `
  class Session {
    private limit = 0;
    constructor(limit: number); constructor(limit: string);
    constructor(limit: number | string) { this.limit = Number(limit); }
    expired(age: number) { return age > this.limit; }
  }
  let last = 0;
  function keep(a: string, b: number): void; function keep(a: number): void;
  function keep(...all: unknown[]) { last = Number(all[1]); }
  export const make = () => new Session(ttl);
  export const use = (session: Session) => session.expired(5);
  export const save = () => keep("a", ttl);
  export const read = () => last;
`, { yes: ["Session.expired", "use", "read"] });

propagates("through setters", `
  class Session {
    private _limit = 0;
    set limit(value: number) { this._limit = value; }
    expired(age: number) { return age > this._limit; }
  }
  export function configure(session: Session) { session.limit = ttl; }
  export const use = (session: Session) => session.expired(5);
`, { yes: ["Session._limit", "Session.expired", "use"] });

propagates("not from a lookup into the collection", `
  const rates = new Map([[3600, "hourly"]]);
  export const lookup = () => rates.get(ttl);
  export const all = () => [...rates.values()];
`, { yes: ["lookup"], no: ["rates", "all"] });

propagates("through interfaces, to callers that never see the class", `
  interface Policy { limit(): number }
  class Fixed implements Policy { limit() { return ttl; } }
  export const use = (policy: Policy) => policy.limit();
  export const make = (): Policy => new Fixed();
`, { yes: ["Fixed.limit", "use", "make"] });

propagates("through structural conversion without an implements clause", `
  interface Policy { limit(): number }
  class Fixed { limit() { return ttl; } }
  const use = (policy: Policy) => policy.limit();
  export const run = () => use(new Fixed());
`, { yes: ["use", "run"] });

propagates("through structural conversion in a shorthand property", `
  interface Policy { limit: number }
  const use = (options: { policy: Policy }) => options.policy.limit;
  export const run = () => { const policy = { limit: ttl }; return use({ policy }); };
`, { yes: ["use", "run"] });

propagates("through overrides", `
  class Base { limit() { return 1; } }
  export class Derived extends Base { override limit() { return ttl; } }
  export const use = (base: Base) => base.limit();
`, { yes: ["use"] });

propagates("through object literals passed as options", `
  interface Options { ttl: number; port: number }
  const start = (options: Options) => options.ttl;
  const listen = (options: Options) => options.port;
  export function main() { const limit = ttl; const port = 80; const options: Options = { ttl: limit, port }; start(options); listen(options); }
`, { yes: ["start", "main"], no: ["listen"] });

propagates("through a spread of defaults", `
  interface Options { ttl: number }
  const defaults = { ttl };
  const start = (options: Options) => options.ttl;
  export const main = () => start({ ...defaults });
`, { yes: ["start"] });

propagates("through arrays of typed objects", `
  interface Rule { limit: number }
  const rules = [{ limit: ttl }];
  export const strictest = (list: Rule[]) => list.map((rule) => rule.limit);
  export const main = () => strictest(rules);
`, { yes: ["strictest"] });

propagates("through destructured parameters", `
  interface Options { ttl: number }
  const start = ({ ttl: limit }: Options) => limit;
  const begin = ({ ttl }: Options) => ttl;
  export const main = () => { start({ ttl }); begin({ ttl }); };
`, { yes: ["start", "begin"] });

propagates("through JSX props", `
  declare global { namespace JSX { interface Element {} interface ElementAttributesProperty { props: {} } } }
  interface Props { limit: number }
  const Badge = (props: Props) => <>{props.limit}</>;
  export const Page = () => <Badge limit={ttl} />;
`, { yes: ["Badge", "Page"] });

propagates("not through types", `
  export type Ttl = typeof ttl;
  export const typed: typeof ttl = 3600;
`, { yes: [], no: ["typed"] });

test("through re-exports, namespaces and dynamic imports", () => {
  const analysis = analyzeFiles({
    "ttl.ts": TTL,
    "barrel.ts": `export { ttl as limit } from "./ttl"; export * as inner from "./ttl"; export const other = 1;`,
    "main.ts": `
      import * as barrel from "./barrel";
      export const a = () => barrel.limit;
      export const b = () => barrel.inner.ttl;
      export const c = () => Object.values(barrel);
      export const d = async () => (await import("./ttl")).ttl;
      export const e = () => barrel.other;
    `,
  });
  assert.deepEqual(analysis.problems, []);
  assert.deepEqual(dependents(analysis), ["a", "b", "c", "d", "ttl"]);
});

test("@assumes links code that has no value to track", () => {
  const analysis = analyzeFiles({
    "ttl.ts": TTL,
    "main.ts": `
      /** Deletes rows for good. @assumes ttl */
      export function purge() {}
      export const job = () => purge();
    `,
  });
  assert.deepEqual(dependents(analysis), ["job", "purge", "ttl"]);
});

test("the reported path is a shortest chain ending at the decision", () => {
  const analysis = analyzeFiles({
    "ttl.ts": TTL,
    "main.ts": `import { ttl } from "./ttl"; const a = () => ttl; const b = () => a(); export const c = () => b() + a();`,
  });
  const path = analysis.decisions[0]?.dependents.find((item) => item.name === "c")?.path;
  assert.deepEqual(path, ["c", "a", "ttl", "ttl"]);
});
