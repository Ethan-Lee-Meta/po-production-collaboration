import { describe, expect, it } from "vitest";

import { updateCustomerSchema } from "./customers.js";

describe("updateCustomerSchema", () => {
  it("normalizes currency and removes duplicate aliases", () => {
    expect(
      updateCustomerSchema.parse({
        active: true,
        aliases: ["Wallis", "Wallis", "Wallis UK"],
        defaultCurrency: "gbp",
        expectedVersion: 2,
        name: "Wallis",
        reason: "更新客户别名",
      }),
    ).toEqual({
      active: true,
      aliases: ["Wallis", "Wallis UK"],
      defaultCurrency: "GBP",
      expectedVersion: 2,
      name: "Wallis",
      reason: "更新客户别名",
    });
  });

  it("requires a meaningful reason and valid version", () => {
    expect(
      updateCustomerSchema.safeParse({
        active: false,
        aliases: [],
        defaultCurrency: null,
        expectedVersion: 0,
        name: "Wallis",
        reason: "短",
      }).success,
    ).toBe(false);
  });
});
