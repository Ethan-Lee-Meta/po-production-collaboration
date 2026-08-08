import { describe, expect, it } from "vitest";

import {
  customerRowClassName,
  isCustomerRowActivationKey,
} from "./admin-customer-row.js";

describe("customer administration", () => {
  it("marks the customer currently being edited", () => {
    expect(customerRowClassName("customer-1", "customer-1")).toBe(
      "admin-customer-row is-editing",
    );
    expect(customerRowClassName("customer-1", "customer-2")).toBe(
      "admin-customer-row",
    );
  });

  it("supports standard keyboard activation keys", () => {
    expect(isCustomerRowActivationKey("Enter")).toBe(true);
    expect(isCustomerRowActivationKey(" ")).toBe(true);
    expect(isCustomerRowActivationKey("Tab")).toBe(false);
  });
});
