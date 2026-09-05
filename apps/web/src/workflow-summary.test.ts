import { V3_FIELDS, V3_STAGES } from "@po-flow/contracts";
import { describe, expect, it } from "vitest";

import {
  WORKFLOW_FIELD_COUNT,
  WORKFLOW_STAGE_COUNT,
  workflowSummaryText,
} from "./workflow-summary.js";

describe("workflow summary", () => {
  it("uses the published V3 stage and field counts", () => {
    expect(WORKFLOW_STAGE_COUNT).toBe(V3_STAGES.length);
    expect(WORKFLOW_FIELD_COUNT).toBe(V3_FIELDS.length);
    expect(workflowSummaryText()).toBe("13 个生产节点<br />58 个状态字段");
  });
});
