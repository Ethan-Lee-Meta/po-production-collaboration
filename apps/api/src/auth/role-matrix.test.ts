import { ALL_PERMISSIONS, type RoleKey } from "@po-flow/contracts";
import { describe, expect, it } from "vitest";

import { ROLE_MATRIX } from "./role-matrix.js";

function permissions(roleKey: RoleKey) {
  const role = ROLE_MATRIX.find(({ key }) => key === roleKey);
  if (!role) throw new Error(`Missing role ${roleKey}`);
  return [...role.permissions].sort();
}

describe("ROLE_MATRIX", () => {
  it("keeps administrators fully privileged", () => {
    expect(permissions("administrator")).toEqual([...ALL_PERMISSIONS].sort());
  });

  it("keeps viewer accounts strictly read-only", () => {
    expect(permissions("viewer")).toEqual([
      "customer.read",
      "po.read",
      "progress.read",
    ]);
  });

  it("gives miniapp administrators only identity and read permissions", () => {
    expect(permissions("miniapp_administrator")).toEqual(
      [
        "customer.read",
        "miniapp.identity.manage",
        "po.read",
        "progress.read",
      ].sort(),
    );
    expect(permissions("miniapp_administrator")).not.toContain("system.admin");
  });

  it("allows sales to manage imports and documents without system administration", () => {
    const sales = permissions("sales");
    expect(sales).toEqual(
      [
        "customer.read",
        "document.generate",
        "import.read",
        "import.write",
        "po.read",
        "po.write",
        "progress.read",
        "progress.write",
      ].sort(),
    );
    expect(sales).not.toContain("system.admin");
  });

  it.each([
    "yarn_warehouse",
    "front_finishing",
    "back_finishing",
    "accessories",
    "shipping",
    "production",
  ] as const)("keeps %s limited to PO and progress work", (roleKey) => {
    expect(permissions(roleKey)).toEqual(
      ["customer.read", "po.read", "progress.read", "progress.write"].sort(),
    );
  });
});
