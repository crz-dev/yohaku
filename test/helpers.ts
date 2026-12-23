import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";
import { analyze } from "../packages/cli/src/analyze.ts";
import type { Analysis } from "../packages/cli/src/analyze.ts";

const runtime = fileURLToPath(new URL("../packages/yohaku/src/index.ts", import.meta.url));
const created: string[] = [];
after(() => {
  for (const directory of created) rmSync(directory, { recursive: true, force: true });
});

/** Writes a project to a temporary directory and returns its path. */
export function project(files: Record<string, string>, compilerOptions: object = {}): string {
  const root = mkdtempSync(join(tmpdir(), "yohaku-test-"));
  created.push(root);
  const config = {
    compilerOptions: {
      target: "es2023", lib: ["es2023"], module: "esnext", moduleResolution: "bundler", strict: true, types: [],
      allowImportingTsExtensions: true, noEmit: true, jsx: "preserve", paths: { yohaku: [runtime] },
      ...compilerOptions,
    },
    include: ["**/*"],
  };
  for (const [name, text] of Object.entries({ "tsconfig.json": JSON.stringify(config), ...files })) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

export const TTL = `
  import { decision } from "yohaku";
  export const ttl = decision({ id: "ttl", question: "How long?", assume: 3600 });
`;

export function analyzeFiles(files: Record<string, string>, entries: string[] = []): Analysis {
  const root = project(files);
  return analyze({ project: root, entries: entries.map((entry) => join(root, entry)) });
}

/** The names of everything that depends on a decision. */
export function dependents(analysis: Analysis, id = "ttl"): string[] {
  const decision = analysis.decisions.find((item) => item.id === id);
  if (!decision) throw new Error(`${id} not found; problems: ${JSON.stringify(analysis.problems)}`);
  return decision.dependents.map((item) => item.name).sort();
}

export function codes(analysis: Analysis): string[] {
  return analysis.problems.map((problem) => problem.code);
}
