import { createHash, createPublicKey, verify } from "node:crypto";
import type { KeyObject } from "node:crypto";

/** Separates Yohaku signatures from anything else the same key signs, such as git commits. */
export const NAMESPACE = "yohaku";

export interface Approver {
  readonly name: string;
  /** The key in SSH wire format, base64. */
  readonly key: string;
}

export const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._@+-]*$/;

/** Reads lines of the form `name ssh-ed25519 AAAA...`. Anything unexpected is an error, never skipped. */
export function parseApprovers(text: string): Approver[] {
  const approvers: Approver[] = [];
  text.replace(/^\uFEFF/, "").split(/\r?\n/).forEach((line, index) => {
    if (line.trim() === "" || line.trimStart().startsWith("#")) return;
    const [name = "", type = "", key = ""] = line.trim().split(/\s+/);
    try {
      if (!NAME_PATTERN.test(name)) throw new Error(`"${name}" is not a valid name`);
      if (readKey(Buffer.from(key, "base64")).type !== type) throw new Error("the key does not match its type");
    } catch (error) {
      throw new Error(`line ${index + 1}: ${(error as Error).message}`);
    }
    approvers.push({ name, key: Buffer.from(key, "base64").toString("base64") });
  });
  if (approvers.length === 0) throw new Error("it lists nobody");
  return approvers;
}

/**
 * Checks an armored `ssh-keygen -Y sign` signature and returns why it does not
 * count, or `undefined` if it does. The format is OpenSSH's PROTOCOL.sshsig.
 */
export function rejectSignature(
  message: string, armored: string, name: string, approvers: readonly Approver[],
): string | undefined {
  try {
    const body = /^-----BEGIN SSH SIGNATURE-----\s([A-Za-z0-9+/=\s]+)-----END SSH SIGNATURE-----\s*$/.exec(armored)?.[1];
    if (!body) return "the signature is malformed";
    const reader = new Reader(Buffer.from(body, "base64"));
    if (reader.take(6).toString("latin1") !== "SSHSIG" || reader.uint32() !== 1) return "the signature is malformed";
    const keyBlob = reader.string();
    const namespace = reader.string();
    const reserved = reader.string();
    const algorithm = reader.string();
    const signature = new Reader(reader.string());
    reader.end();

    const known = approvers.some((item) => item.name === name && item.key === keyBlob.toString("base64"));
    if (!known) return `the signing key does not belong to an approver named "${name}"`;
    if (namespace.toString() !== NAMESPACE) return "the signature was made for another purpose";
    const hash = algorithm.toString();
    if (hash !== "sha512" && hash !== "sha256") return "the signature uses an unsupported hash";

    let signed = Buffer.concat([
      Buffer.from("SSHSIG"), encode(namespace), encode(reserved), encode(algorithm),
      encode(createHash(hash).update(message).digest()),
    ]);
    const key = readKey(keyBlob);
    if (signature.string().toString() !== key.type) return "the signature is malformed";
    const raw = signature.string();
    if (key.application) {
      // A hardware key signs its own envelope. Bit 0 says that somebody touched it.
      const tail = signature.take(5);
      if ((tail[0]! & 1) === 0) return "the security key was not touched";
      signed = Buffer.concat([sha256(key.application), tail, sha256(signed)]);
    }
    signature.end();
    return verify(null, signed, key.key, raw) ? undefined : "the signature does not match the approval";
  } catch {
    return "the signature is malformed";
  }
}

/** Whether an OpenSSH private key file is stored without a passphrase. */
export function isUnprotected(file: string): boolean {
  const body = /-----BEGIN OPENSSH PRIVATE KEY-----([A-Za-z0-9+/=\s]+)-----END/.exec(file)?.[1];
  if (!body) return false;
  const data = Buffer.from(body, "base64").toString("latin1");
  return data.startsWith("openssh-key-v1\0\0\0\0\x04none");
}

function readKey(blob: Buffer): { type: string; key: KeyObject; application?: Buffer } {
  const reader = new Reader(blob);
  const type = reader.string().toString();
  if (type !== "ssh-ed25519" && type !== "sk-ssh-ed25519@openssh.com") {
    throw new Error("only ssh-ed25519 and sk-ssh-ed25519@openssh.com keys are supported");
  }
  const point = reader.string();
  if (point.length !== 32) throw new Error("malformed key");
  const application = type.startsWith("sk-") ? reader.string() : undefined;
  reader.end();
  const key = createPublicKey({ format: "jwk", key: { kty: "OKP", crv: "Ed25519", x: point.toString("base64url") } });
  return application ? { type, key, application } : { type, key };
}

function encode(data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, data]);
}

function sha256(data: Buffer): Buffer {
  return createHash("sha256").update(data).digest();
}

/** Reads SSH wire format: big-endian integers and length-prefixed strings. */
class Reader {
  private readonly data: Buffer;
  private offset = 0;
  constructor(data: Buffer) {
    this.data = data;
  }
  take(length: number): Buffer {
    if (this.offset + length > this.data.length) throw new Error("malformed key");
    return this.data.subarray(this.offset, (this.offset += length));
  }
  uint32(): number {
    return this.take(4).readUInt32BE();
  }
  string(): Buffer {
    return this.take(this.uint32());
  }
  end(): void {
    if (this.offset !== this.data.length) throw new Error("malformed key");
  }
}
