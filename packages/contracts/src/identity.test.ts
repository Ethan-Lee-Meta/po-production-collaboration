import { describe, expect, it } from "vitest";

import { loginRequestSchema, passwordSchema } from "./identity.js";

describe("loginRequestSchema", () => {
  it("defaults omitted remembered-device consent to false", () => {
    expect(
      loginRequestSchema.parse({ username: " admin ", password: "secret" }),
    ).toEqual({ username: "admin", password: "secret", rememberMe: false });
  });

  it("accepts explicit remembered-device consent", () => {
    expect(
      loginRequestSchema.parse({
        username: "admin",
        password: "secret",
        rememberMe: true,
      }).rememberMe,
    ).toBe(true);
  });
});

describe("passwordSchema", () => {
  it("requires a bounded password containing letters and numbers", () => {
    expect(passwordSchema.safeParse("only-letters-here").success).toBe(false);
    expect(passwordSchema.safeParse("123456789012").success).toBe(false);
    expect(passwordSchema.safeParse("secure-password9").success).toBe(true);
  });
});
