// Packs both packages, checks what is in them, and uses them the way a new user would.
// Usage: node scripts/smoke.mjs [directory to keep the tarballs in]
import assert from "node:assert/strict";
import { execSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const work = mkdtempSync(join(tmpdir(), "yohaku-smoke-"));
const out = resolve(process.argv[2] ?? join(work, "tarballs"));
const app = join(work, "app");
const npm = (command, cwd) => execSync(`npm ${command}`, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
try {
  mkdirSync(out, { recursive: true });
  mkdirSync(app);
  const packed = Object.values(JSON.parse(npm(`pack --workspaces --ignore-scripts --json --pack-destination "${out}"`)));
  const expected = {
    yohaku: ["LICENSE", "README.md", "dist/index.d.ts", "dist/index.js", "package.json"],
    "yohaku-cli": [
      "LICENSE", "README.md", ...["agents", "analyze", "approvals", "check", "cli", "evaluate", "scan", "signatures"].map((name) => `dist/${name}.js`),
      "package.json",
    ],
  };
  assert.equal(packed.length, 2);
  assert.equal(packed[0].version, packed[1].version, "both packages must have the same version");
  for (const { name, files } of packed) assert.deepEqual(files.map((file) => file.path).sort(), expected[name].sort(), name);

  writeFileSync(join(app, "package.json"), `{ "private": true, "type": "module" }`);
  const compilerOptions = { module: "nodenext", target: "es2023", strict: true, types: [] };
  writeFileSync(join(app, "tsconfig.json"), JSON.stringify({ compilerOptions, include: ["*.ts"] }));
  writeFileSync(join(app, "a.ts"), `import { decision } from "yohaku";
    export const ttl = decision({ id: "ttl", question: "How long?", assume: 60 });
    console.log(ttl);`);
  npm(`install --ignore-scripts --no-audit --no-fund ${packed.map(({ filename }) => `"${join(out, filename)}"`).join(" ")}`, app);
  const yohaku = (args) => {
    const { status, stdout } = spawnSync(`npx --no-install yohaku ${args}`, { cwd: app, encoding: "utf8", shell: true });
    return { status, stdout };
  };
  assert.equal(yohaku("check").status, 0);
  const gate = yohaku("check --production");
  assert.equal(gate.status, 1);
  assert.match(gate.stdout, /a\.ts:2: error provisional: ttl has not been approved/);
  assert.equal(spawnSync(process.execPath, ["a.ts"], { cwd: app, encoding: "utf8" }).stdout, "60\n");
  const { dependencies } = JSON.parse(readFileSync(join(app, "node_modules/yohaku/package.json"), "utf8"));
  assert.equal(dependencies, undefined, "the runtime must not have dependencies");
  console.log(`ok: ${packed.map(({ name, version, size }) => `${name}@${version} (${size} bytes)`).join(", ")}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
