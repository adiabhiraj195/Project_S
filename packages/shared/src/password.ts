import crypto from "node:crypto";

type Argon2Fn = (
  algorithm: "argon2d" | "argon2i" | "argon2id",
  parameters: {
    message: string | Buffer;
    nonce: Buffer;
    parallelism: number;
    tagLength: number;
    memory: number;
    passes: number;
  },
  callback: (err: Error | null, derivedKey: Buffer) => void,
) => void;

const ARGON2_MEMORY_KIB = 65536;
const ARGON2_PASSES = 3;
const ARGON2_PARALLELISM = 1;
const KEY_LENGTH = 32;

function getNativeArgon2(): Argon2Fn | null {
  const candidate = (crypto as unknown as { argon2?: Argon2Fn }).argon2;
  return typeof candidate === "function" ? candidate : null;
}

function deriveArgon2id(
  password: string,
  salt: Buffer,
  memory: number,
  passes: number,
  parallelism: number,
): Promise<Buffer> {
  const argon2Fn = getNativeArgon2();
  if (!argon2Fn) {
    return new Promise((resolve, reject) => {
      crypto.scrypt(password, salt, KEY_LENGTH, { N: 16384, r: 8, p: 1 }, (err, derived) => {
        if (err) reject(err);
        else resolve(derived);
      });
    });
  }
  return new Promise((resolve, reject) => {
    argon2Fn(
      "argon2id",
      {
        message: password,
        nonce: salt,
        parallelism,
        tagLength: KEY_LENGTH,
        memory,
        passes,
      },
      (err, derived) => {
        if (err) reject(err);
        else resolve(derived);
      },
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const argon2Fn = getNativeArgon2();
  if (argon2Fn) {
    const derived = await deriveArgon2id(
      password,
      salt,
      ARGON2_MEMORY_KIB,
      ARGON2_PASSES,
      ARGON2_PARALLELISM,
    );
    return `$argon2id$v=19$m=${ARGON2_MEMORY_KIB},t=${ARGON2_PASSES},p=${ARGON2_PARALLELISM}$${salt.toString("base64url")}$${derived.toString("base64url")}`;
  }

  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, KEY_LENGTH, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `$scrypt$N=16384,r=8,p=1$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (storedHash.startsWith("$argon2id$")) {
    const parts = storedHash.split("$");
    if (parts.length !== 6) return false;
    const paramsPart = parts[3];
    const saltPart = parts[4];
    const hashPart = parts[5];
    if (!paramsPart || !saltPart || !hashPart) return false;

    const paramEntries = new Map<string, number>();
    for (const kv of paramsPart.split(",")) {
      const [k, v] = kv.split("=");
      if (k && v) {
        const parsed = Number(v);
        if (Number.isFinite(parsed)) paramEntries.set(k, parsed);
      }
    }
    const memory = paramEntries.get("m") ?? ARGON2_MEMORY_KIB;
    const passes = paramEntries.get("t") ?? ARGON2_PASSES;
    const parallelism = paramEntries.get("p") ?? ARGON2_PARALLELISM;

    const salt = Buffer.from(saltPart, "base64url");
    const expected = Buffer.from(hashPart, "base64url");
    if (expected.length === 0) return false;

    const derived = await deriveArgon2id(password, salt, memory, passes, parallelism);
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }

  if (storedHash.startsWith("$scrypt$")) {
    const parts = storedHash.split("$");
    if (parts.length !== 5) return false;
    const saltPart = parts[3];
    const hashPart = parts[4];
    if (!saltPart || !hashPart) return false;
    const salt = Buffer.from(saltPart, "base64url");
    const expected = Buffer.from(hashPart, "base64url");
    const derived = await new Promise<Buffer>((resolve, reject) => {
      crypto.scrypt(password, salt, expected.length, { N: 16384, r: 8, p: 1 }, (err, key) => {
        if (err) reject(err);
        else resolve(key);
      });
    });
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }

  return false;
}
