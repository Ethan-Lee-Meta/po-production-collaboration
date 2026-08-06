import { describe, expect, it } from "vitest";

import { V3_FACTORY_FIELD_KEYS, V3_FIELDS } from "./workflow-v3.js";

describe("V3 factory fields", () => {
  it("stores factory names separately from release quantities", () => {
    const fields = V3_FIELDS.filter((field) =>
      V3_FACTORY_FIELD_KEYS.includes(
        field.key as (typeof V3_FACTORY_FIELD_KEYS)[number],
      ),
    );
    expect(fields).toHaveLength(5);
    expect(new Set(fields.map((field) => field.key)).size).toBe(fields.length);
    expect(new Set(fields.map((field) => field.column)).size).toBe(
      fields.length,
    );
    expect(fields.every((field) => field.type === "text")).toBe(true);
    expect(fields.every((field) => !field.required)).toBe(true);
    expect(fields.every((field) => !field.controlsRelease)).toBe(true);
    expect(fields.map((field) => field.column)).toEqual([
      "BB",
      "BC",
      "BD",
      "BE",
      "BF",
    ]);
    expect(
      fields.map(({ stageKey, variant }) => `${stageKey}:${variant}`),
    ).toEqual([
      "front_finishing:odd",
      "front_finishing:odd",
      "front_finishing:even",
      "front_finishing:even",
      "back_preparation:all",
    ]);
    expect(
      V3_FIELDS.find((field) => field.key === "front_odd_knitting_quantity")
        ?.label,
    ).toBe("织片数量");
    expect(
      V3_FIELDS.find((field) => field.key === "washing_quantity")?.label,
    ).toBe("洗水数量");
  });
});
