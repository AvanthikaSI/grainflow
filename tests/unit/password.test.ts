import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "@/src/lib/password";

describe("password hashing", () => {
  it("verifies a correct password", async () => {
    const stored = await hashPassword("change-me-123");
    expect(await verifyPassword("change-me-123", stored)).toBe(true);
  });

  it("rejects an incorrect password", async () => {
    const stored = await hashPassword("change-me-123");
    expect(await verifyPassword("wrong-password", stored)).toBe(false);
  });
});
