import { describe, expect, it } from "vitest";

import { parseEnvironmentCommandArguments } from "./environment-command.js";

describe("parseEnvironmentCommandArguments", () => {
  it("requires explicit confirmation, operator, and reason", () => {
    expect(() =>
      parseEnvironmentCommandArguments(
        ["--operator", "lee", "--reason", "Explicit environment adoption"],
        "--confirm-adopt",
      ),
    ).toThrow("--confirm-adopt is required");
    expect(
      parseEnvironmentCommandArguments(
        [
          "--confirm-adopt",
          "--operator",
          "lee",
          "--reason",
          "Explicit environment adoption",
        ],
        "--confirm-adopt",
      ),
    ).toEqual({ operator: "lee", reason: "Explicit environment adoption" });
  });
});
