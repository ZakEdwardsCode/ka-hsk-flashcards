import { describe, expect, it } from "vitest";

import { generateBackupCode, normalizeBackupCode } from "@/lib/backup";

describe("backup codes", () => {
  it("generates KA-XXXX-XXXX-XXXX codes from the readable alphabet", () => {
    const codes = new Set<string>();
    for (let i = 0; i < 200; i += 1) {
      const code = generateBackupCode();
      expect(code).toMatch(/^KA-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$/);
      expect(code).not.toMatch(/[ILO01]/);
      codes.add(code);
    }
    expect(codes.size).toBe(200);
  });

  it("normalizes case, spacing, missing dashes and a missing KA prefix", () => {
    const canonical = "KA-7F2Q-9XK4-M3PW";
    expect(normalizeBackupCode("KA-7F2Q-9XK4-M3PW")).toBe(canonical);
    expect(normalizeBackupCode("ka 7f2q 9xk4 m3pw")).toBe(canonical);
    expect(normalizeBackupCode("KA7F2Q9XK4M3PW")).toBe(canonical);
    expect(normalizeBackupCode("7F2Q-9XK4-M3PW")).toBe(canonical);
  });

  it("rejects wrong lengths and ambiguous letters", () => {
    expect(normalizeBackupCode("")).toBeNull();
    expect(normalizeBackupCode("KA-7F2Q-9XK4")).toBeNull();
    expect(normalizeBackupCode("KA-7F2Q-9XK4-M3PW-EXTRA")).toBeNull();
    expect(normalizeBackupCode("KA-7F2I-9XK4-M3PW")).toBeNull();
    expect(normalizeBackupCode("KA-7F2O-9XK4-M3PW")).toBeNull();
    expect(normalizeBackupCode("KA-7F2L-9XK4-M3PW")).toBeNull();
    expect(normalizeBackupCode("XX-7F2Q-9XK4-M3PW")).toBeNull();
  });
});
