import { describe, expect, it } from "vitest";

import { changedSnapshotFields } from "./purchase-order-insights-repository.js";

describe("changedSnapshotFields", () => {
  it("returns no changed fields for the initial version", () => {
    expect(
      changedSnapshotFields(undefined, {
        colorOriginal: "Black",
        exFactoryDate: "2026-09-01",
      }),
    ).toEqual([]);
  });

  it("returns only fields whose JSON values changed", () => {
    expect(
      changedSnapshotFields(
        {
          colorOriginal: "Black",
          exFactoryDate: "2026-09-01",
          extraData: { note: "A" },
        },
        {
          colorOriginal: "Black",
          exFactoryDate: "2026-09-15",
          extraData: { note: "B" },
        },
      ),
    ).toEqual(["exFactoryDate", "extraData"]);
  });

  it("detects added and removed fields deterministically", () => {
    expect(
      changedSnapshotFields(
        { destinationAddress: "Old", legacy: "value" },
        { destinationAddress: "New", newField: true },
      ),
    ).toEqual(["destinationAddress", "legacy", "newField"]);
  });
});
