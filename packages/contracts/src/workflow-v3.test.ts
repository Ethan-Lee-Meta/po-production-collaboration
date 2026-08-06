import { describe, expect, it } from "vitest";

import {
  V3_EXPORT_COLUMNS,
  V3_FIELDS,
  V3_RESPONSIBILITIES,
  V3_SOURCE,
  V3_STAGES,
} from "./workflow-v3.js";

function excelColumn(number: number): string {
  let value = number;
  let result = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    value = Math.floor((value - 1) / 26);
  }
  return result;
}

describe("V3 workflow manifest", () => {
  it("pins the supplied workbook identity and complete column order", () => {
    expect(V3_SOURCE.sha256).toBe(
      "29dee583f3945052763b0b5a90c667b9e529214e7f80e1f4edb491d12c345f34",
    );
    expect(V3_FIELDS).toHaveLength(58);
    expect(V3_FIELDS.map(({ column }) => column)).toEqual(
      Array.from({ length: 58 }, (_, index) => excelColumn(index + 1)),
    );
    expect(new Set(V3_FIELDS.map(({ key }) => key)).size).toBe(58);
    expect(V3_FIELDS.map(({ sequence }) => sequence)).toEqual(
      Array.from({ length: 58 }, (_, index) => index + 1),
    );
  });

  it("preserves all actual people and the thirteen logical stages", () => {
    expect(V3_RESPONSIBILITIES.map(({ person }) => person)).toEqual([
      "Jeven",
      "刘良",
      "薛旺革",
      "彭加伟",
      "柯小君",
      "洪总",
      "唐德兵",
      "Lisa",
    ]);
    expect(V3_STAGES.map(({ key }) => key)).toEqual([
      "po_setup",
      "production_order",
      "yarn_arrival",
      "front_finishing",
      "back_preparation",
      "accessories_arrival",
      "back_finishing",
      "special_back",
      "special_front",
      "special_back_post",
      "sales_samples",
      "shipping",
      "delivery",
    ]);
    expect(V3_STAGES.map(({ sequence }) => sequence)).toEqual(
      Array.from({ length: 13 }, (_, index) => index + 1),
    );
  });

  it("maps every workbook format to the supported field controls", () => {
    const count = (type: (typeof V3_FIELDS)[number]["type"]) =>
      V3_FIELDS.filter((field) => field.type === type).length;
    expect(count("image")).toBe(1);
    expect(count("number")).toBe(23);
    expect(count("boolean")).toBe(4);
    expect(count("datetime")).toBe(1);
    expect(count("date")).toBe(8);
    expect(count("text")).toBe(21);
    expect(V3_FIELDS.find(({ column }) => column === "A")).toMatchObject({
      required: false,
      type: "image",
    });
  });

  it("keeps parity and the complete special-process route explicit", () => {
    expect(
      V3_FIELDS.filter(
        ({ stageKey, variant }) =>
          stageKey === "front_finishing" && variant === "odd",
      ).map(({ column }) => column),
    ).toEqual(["L", "M", "N", "O", "BB", "BC"]);
    expect(
      V3_FIELDS.filter(
        ({ stageKey, variant }) =>
          stageKey === "front_finishing" && variant === "even",
      ).map(({ column }) => column),
    ).toEqual(["P", "Q", "R", "S", "BD", "BE"]);
    expect(
      V3_STAGES.filter((stage) => "conditional" in stage).map(({ key }) => key),
    ).toEqual(["special_back", "special_front", "special_back_post"]);
    expect(
      V3_FIELDS.filter(({ stageKey }) => stageKey === "special_back").map(
        ({ column }) => column,
      ),
    ).toEqual(["AF", "AG", "AH", "AI", "AJ", "AK"]);
    expect(
      V3_FIELDS.filter(({ stageKey }) => stageKey === "special_front").map(
        ({ column, variant }) => ({ column, variant }),
      ),
    ).toEqual([
      { column: "AD", variant: "odd" },
      { column: "AE", variant: "even" },
    ]);
    expect(
      V3_FIELDS.filter(({ stageKey }) => stageKey === "special_back_post").map(
        ({ column }) => column,
      ),
    ).toEqual(["AL", "AM", "AN", "AO", "AP", "AQ", "AR", "AS"]);
  });

  it("pins the customer progress export columns", () => {
    expect(V3_SOURCE.exportRange).toBe("表二!A1:P30");
    expect(V3_EXPORT_COLUMNS).toHaveLength(16);
    expect(V3_EXPORT_COLUMNS[9]).toBe("Factory Summary");
    expect(V3_EXPORT_COLUMNS[15]).toBe("New Comments");
    expect(V3_EXPORT_COLUMNS.slice(-2)).toEqual([
      "Comments Summary",
      "New Comments",
    ]);
  });
});
