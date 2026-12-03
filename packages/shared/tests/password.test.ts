import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "../src/index.js";

describe("password hashing", () => {
  it("hashes with argon2id and verifies matching and non-matching passwords", async () => {
    const hash = await hashPassword("correct-horse-battery-staple");
    expect(hash.startsWith("$argon2id$")).toBe(true);
    expect(await verifyPassword("correct-horse-battery-staple", hash)).toBe(true);
    expect(await verifyPassword("wrong-password", hash)).toBe(false);
    expect(await verifyPassword("anything", "malformed")).toBe(false);
  });
});
