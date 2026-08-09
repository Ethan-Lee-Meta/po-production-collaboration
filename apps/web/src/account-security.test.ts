import { describe, expect, it } from "vitest";

import {
  passwordChangeMarkup,
  validatePasswordChange,
} from "./account-security.js";

describe("account security", () => {
  it("validates password length, composition, confirmation, and reuse", () => {
    expect(validatePasswordChange("old", "short9", "short9").valid).toBe(false);
    expect(
      validatePasswordChange("old-password9", "new-password8", "different9")
        .valid,
    ).toBe(false);
    expect(
      validatePasswordChange(
        "same-password9",
        "same-password9",
        "same-password9",
      ).valid,
    ).toBe(false);
    expect(
      validatePasswordChange(
        "old-password9",
        "new-secure-password8",
        "new-secure-password8",
      ).valid,
    ).toBe(true);
  });

  it("makes the forced-change explanation explicit and escapes errors", () => {
    const markup = passwordChangeMarkup(true, '<script>alert("x")</script>');
    expect(markup).toContain("首次登录，请先修改密码");
    expect(markup).not.toContain("<script>");
  });
});
