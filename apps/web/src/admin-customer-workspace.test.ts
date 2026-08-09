import { describe, expect, it } from "vitest";
import {
  candidateDiff,
  customerCompletenessLabel,
  customerCompletenessTone,
  customerConflictMessage,
  customerSectionForRole,
  groupCustomerProfiles,
} from "./admin-customer-workspace.js";
import { ApiError } from "./api.js";
import type { TradeProfile } from "./types.js";

describe("customer master workspace domain", () => {
  it("routes billing and logistics roles to focused sections", () => {
    expect(customerSectionForRole("customer")).toBe("billing");
    expect(customerSectionForRole("consignee")).toBe("shipping");
    expect(customerSectionForRole("notify_party")).toBe("shipping");
  });

  it("groups profiles without mixing company data into customer roles", () => {
    const profiles = [
      { id: "bill", kind: "customer" },
      { id: "ship", kind: "consignee" },
      { id: "notify", kind: "notify_party" },
      { id: "company", kind: "company" },
    ] as TradeProfile[];

    expect(groupCustomerProfiles(profiles)).toMatchObject({
      customer: [{ id: "bill" }],
      consignee: [{ id: "ship" }],
      notify_party: [{ id: "notify" }],
    });
  });

  it("presents useful completeness bands", () => {
    expect(customerCompletenessLabel({ missing: [], score: 100 })).toBe(
      "资料完整",
    );
    expect(
      customerCompletenessLabel({ missing: ["consignee.address"], score: 88 }),
    ).toBe("接近完整");
    expect(customerCompletenessTone({ missing: [], score: 30 })).toBe("empty");
  });

  it("compares each proposed field against the current profile", () => {
    expect(
      candidateDiff(
        { address: "1 Old Road", legalName: "Example Ltd" },
        { address: "2 New Road", legalName: " example ltd " },
      ),
    ).toEqual([
      {
        changed: true,
        current: "1 Old Road",
        field: "address",
        proposed: "2 New Road",
      },
      {
        changed: false,
        current: "Example Ltd",
        field: "legalName",
        proposed: " example ltd ",
      },
    ]);
  });

  it("turns optimistic conflicts into an explicit reload instruction", () => {
    expect(
      customerConflictMessage(
        new ApiError("conflict", "CONFLICT", 409, { currentVersion: 7 }),
      ),
    ).toContain("当前版本 7");
    expect(customerConflictMessage(new ApiError("bad", "BAD", 400))).toBeNull();
  });
});
