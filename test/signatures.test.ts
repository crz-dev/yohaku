import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign as signRaw } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { analyze } from "../packages/cli/src/analyze.ts";
import { ApproversError, readApprovals, readApprovers, signedText, writeApproval } from "../packages/cli/src/approvals.ts";
import type { Approval } from "../packages/cli/src/approvals.ts";
import { check } from "../packages/cli/src/check.ts";
import { isUnprotected, parseApprovers, rejectSignature } from "../packages/cli/src/signatures.ts";
import { TTL, project } from "./helpers.ts";

const keys = mkdtempSync(join(tmpdir(), "yohaku-keys-"));
after(() => rmSync(keys, { recursive: true, force: true }));

function makeKey(name: string, passphrase = "", type = "ed25519"): string {
  execFileSync("ssh-keygen", ["-q", "-t", type, "-N", passphrase, "-C", "test", "-f", join(keys, name)]);
  return readFileSync(join(keys, `${name}.pub`), "utf8").trim();
}
let count = 0;
function sign(text: string, key: string, namespace = "yohaku"): string {
  const file = join(keys, `message-${count++}`);
  writeFileSync(file, text);
  execFileSync("ssh-keygen", ["-q", "-Y", "sign", "-n", namespace, "-f", join(keys, key), file], { stdio: "pipe" });
  return readFileSync(`${file}.sig`, "utf8");
}

const alice = makeKey("alice");
const mallory = makeKey("mallory");
const approvers = parseApprovers(`# people\n\nalice ${alice}\r\n`);
const approval: Approval = {
  version: 1, id: "ttl", question: "How long?", value: 3600, approvedBy: "alice", approvedAt: "2026-01-01T00:00:00.000Z",
};
const signed = (changes: Partial<Approval> = {}, key = "alice", namespace?: string): Approval => {
  const base = { ...approval, ...changes };
  return { ...base, signature: sign(signedText(base), key, namespace) };
};
const reject = (item: Approval, people = approvers) => rejectSignature(signedText(item), item.signature!, item.approvedBy, people);

test("accepts what ssh-keygen signs", () => {
  assert.equal(reject(signed()), undefined);
  assert.equal(reject(signed({ note: "ünïcode 余白" })), undefined);
});

test("rejects a signature moved to any other content", () => {
  const good = signed();
  for (const change of [{ value: 60 }, { id: "other" }, { question: "?" }, { approvedAt: "later" }, { note: "added" }]) {
    assert.match(reject({ ...good, ...change })!, /does not match/, JSON.stringify(change));
  }
});

test("rejects the wrong key, the wrong name and the wrong purpose", () => {
  assert.match(reject(signed({}, "mallory"))!, /does not belong/);
  assert.match(reject(signed({ approvedBy: "bob" }))!, /does not belong/);
  assert.match(reject(signed({}, "alice", "git"))!, /another purpose/);
  const both = parseApprovers(`alice ${alice}\nmallory ${mallory}`);
  assert.match(reject(signed({}, "mallory"), both)!, /does not belong/, "one approver cannot sign as another");
});

test("rejects damaged signatures without crashing", () => {
  const { signature } = signed();
  const lines = signature!.split("\n");
  const flipped = Buffer.from(lines.slice(1, -2).join(""), "base64");
  flipped[flipped.length - 1]! ^= 1;
  const armor = (body: Buffer) => `-----BEGIN SSH SIGNATURE-----\n${body.toString("base64")}\n-----END SSH SIGNATURE-----\n`;
  for (const bad of ["", "x", lines.slice(0, 3).join("\n"), armor(flipped), armor(flipped.subarray(0, 60)), armor(Buffer.concat([flipped, Buffer.from("x")]))]) {
    assert.equal(typeof reject({ ...approval, signature: bad }), "string");
  }
});

test("a hardware key counts only if it was touched", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const str = (data: string | Buffer) => {
    const body = Buffer.from(data as string);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(body.length);
    return Buffer.concat([length, body]);
  };
  const hash = (name: string, data: string | Buffer) => createHash(name).update(data).digest();
  const type = "sk-ssh-ed25519@openssh.com";
  const blob = Buffer.concat([str(type), str(Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url")), str("ssh:")]);
  const people = parseApprovers(`alice ${type} ${blob.toString("base64")}`);
  const make = (flags: number) => {
    const envelope = Buffer.concat([Buffer.from("SSHSIG"), str("yohaku"), str(""), str("sha512"), str(hash("sha512", signedText(approval)))]);
    const tail = Buffer.from([flags, 0, 0, 0, 7]);
    const raw = signRaw(null, Buffer.concat([hash("sha256", "ssh:"), tail, hash("sha256", envelope)]), privateKey);
    const body = Buffer.concat([
      Buffer.from("SSHSIG"), Buffer.from([0, 0, 0, 1]), str(blob), str("yohaku"), str(""), str("sha512"),
      str(Buffer.concat([str(type), str(raw), tail])),
    ]);
    return { ...approval, signature: `-----BEGIN SSH SIGNATURE-----\n${body.toString("base64")}\n-----END SSH SIGNATURE-----\n` };
  };
  assert.equal(reject(make(1), people), undefined);
  assert.match(reject(make(0), people)!, /not touched/);
});

test("an unusable approvers file is an error", () => {
  for (const text of ["alice", "alice ssh-ed25519 AAAA", `* ${alice}`, `alice ${alice.replace("ssh-ed25519", "ssh-rsa")}`, alice]) {
    assert.throws(() => parseApprovers(text), /line 1/, text);
  }
  for (const text of ["", "\n", "# nobody yet\n"]) assert.throws(() => parseApprovers(text), /lists nobody/);
  const root = project({ "ttl.ts": TTL });
  assert.equal(readApprovers(root), undefined);
  assert.throws(() => readApprovers(root, join(root, "gone")), ApproversError);
  assert.throws(() => readApprovers(root, ""), ApproversError, "as from an unset variable");
});

test("recognizes a key without a passphrase", () => {
  makeKey("locked", "correct horse");
  assert.equal(isUnprotected(readFileSync(join(keys, "alice"), "utf8")), true);
  assert.equal(isUnprotected(readFileSync(join(keys, "locked"), "utf8")), false);
  assert.equal(isUnprotected(alice), false);
});

test("the gate opens only for a valid signature once approvers are known", () => {
  const root = project({ "ttl.ts": TTL });
  const run = (people?: typeof approvers) => check(analyze({ project: root }), readApprovals(root), true, people);
  writeApproval(root, approval);
  assert.deepEqual([run().ok, run().warnings.map((item) => item.code)], [true, ["unsigned"]]);
  assert.deepEqual(run(approvers).errors.map((item) => item.code), ["unverified"]);
  assert.equal(run([]).ok, false);
  writeApproval(root, signed({}, "mallory"));
  assert.equal(run(approvers).ok, false);
  writeApproval(root, signed());
  assert.deepEqual([run(approvers).ok, run(approvers).warnings], [true, []]);
  writeApproval(root, signed({ value: 60 }));
  assert.deepEqual(run(approvers).errors.map((item) => item.code), ["stale"]);
});
