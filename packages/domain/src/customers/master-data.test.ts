import { describe, expect, it } from "vitest";

import {
  customerCandidateDeduplicationKey,
  customerCandidateDiff,
  customerMasterCompleteness,
  sanitizeCustomerCandidateData,
} from "./master-data.js";

describe("customer master-data rules", () => {
  it("normalizes durable fields and strips supplier bank data", () => {
    expect(
      sanitizeCustomerCandidateData({
        address: "  49-51 Dale Street\n Manchester ",
        bankAccountNumber: "13720114040001057",
        contactEmail: " Buyer@Example.COM ",
        countryCode: "gb",
        defaultCurrency: "usd",
      }),
    ).toEqual({
      address: "49-51 Dale Street Manchester",
      contactEmail: "buyer@example.com",
      countryCode: "GB",
      defaultCurrency: "USD",
    });
  });

  it("deduplicates equivalent values across whitespace and case", () => {
    const first = customerCandidateDeduplicationKey({
      customerCode: "BURTON",
      customerId: null,
      data: sanitizeCustomerCandidateData({
        address: "49-51 Dale Street Manchester",
        legalName: "Boohoo.com UK Limited",
      }),
      role: "customer",
    });
    const second = customerCandidateDeduplicationKey({
      customerCode: "burton",
      customerId: null,
      data: sanitizeCustomerCandidateData({
        address: " 49-51   DALE STREET\nMANCHESTER ",
        legalName: "BOOHOO.COM UK LIMITED",
      }),
      role: "customer",
    });
    expect(first).toBe(second);
  });

  it("returns only material candidate differences", () => {
    expect(
      customerCandidateDiff(
        { address: "Dale Street", legalName: "Buyer Ltd" },
        { address: "New Street", legalName: "BUYER LTD" },
      ),
    ).toEqual({
      address: { current: "Dale Street", proposed: "New Street" },
    });
  });

  it("reports predictable workspace completeness", () => {
    expect(
      customerMasterCompleteness({
        billTo: {
          address: "Billing address",
          countryCode: "GB",
          legalName: "Buyer Ltd",
        },
        consignee: null,
        customerName: "Buyer",
        defaultCurrency: "GBP",
      }),
    ).toEqual({
      missing: [
        "consignee.legalName",
        "consignee.address",
        "consignee.countryCode",
      ],
      score: 63,
    });
  });
});
