import { describe, expect, it } from "vitest";

import { loginRequestSchema } from "./identity.js";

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
