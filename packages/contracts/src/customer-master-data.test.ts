import { describe, expect, it } from "vitest";

import {
  createTradeProfileSchema,
  customerCandidateDataSchema,
  customerProfileCandidateDecisionSchema,
  customerProfileRoleSchema,
  tradeProfileSchema,
} from "./index.js";

const profileData = {
  legalName: "Boohoo.com UK Limited",
  address: "49-51 Dale Street\nManchester",
  countryCode: "gb",
};

describe("customer master data contracts", () => {
  it("supports customer, consignee, and notify-party roles", () => {
    expect(customerProfileRoleSchema.options).toEqual([
      "customer",
      "consignee",
      "notify_party",
    ]);
    expect(
      createTradeProfileSchema.parse({
        customerId: "10000000-0000-4000-8000-000000000001",
        data: profileData,
        kind: "notify_party",
        reason: "新增通知方",
      }),
    ).toMatchObject({
      active: true,
      isDefault: false,
      kind: "notify_party",
    });
  });

  it("requires active/default metadata on stored profiles", () => {
    expect(
      tradeProfileSchema.parse({
        active: true,
        customerId: "10000000-0000-4000-8000-000000000001",
        data: profileData,
        id: "20000000-0000-4000-8000-000000000001",
        isDefault: true,
        kind: "customer",
        updatedAt: "2026-08-09T08:00:00+08:00",
        version: 2,
      }),
    ).toMatchObject({ isDefault: true, version: 2 });
  });

  it("accepts partial customer candidates but rejects bank fields", () => {
    expect(
      customerCandidateDataSchema.parse({
        address: "New delivery address",
        countryCode: "gb",
      }),
    ).toEqual({ address: "New delivery address", countryCode: "GB" });
    expect(
      customerCandidateDataSchema.safeParse({
        bankAccountNumber: "should-not-enter-customer-data",
      }).success,
    ).toBe(false);
  });

  it("models assign, accept, merge, and reject decisions with versions", () => {
    expect(
      customerProfileCandidateDecisionSchema.parse({
        action: "accept",
        customerId: "10000000-0000-4000-8000-000000000001",
        expectedCandidateVersion: 1,
        reason: "来源资料已核实",
      }),
    ).toMatchObject({ action: "accept", isDefault: false });
    expect(
      customerProfileCandidateDecisionSchema.safeParse({
        action: "merge",
        customerId: "10000000-0000-4000-8000-000000000001",
        expectedCandidateVersion: 1,
        reason: "合并地址",
        targetProfileId: "20000000-0000-4000-8000-000000000001",
      }).success,
    ).toBe(false);
  });
});
