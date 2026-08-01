import { pgEnum } from "drizzle-orm/pg-core";

export const userStateEnum = pgEnum("user_state", ["active", "disabled"]);
export const purchaseOrderStateEnum = pgEnum("purchase_order_state", [
  "draft",
  "review",
  "active",
  "completed",
  "cancelled",
]);
export const sourceFileStateEnum = pgEnum("source_file_state", [
  "uploaded",
  "queued",
  "processing",
  "review",
  "accepted",
  "rejected",
]);
export const workflowVersionStateEnum = pgEnum("workflow_version_state", [
  "draft",
  "published",
  "retired",
]);
export const workflowFieldTypeEnum = pgEnum("workflow_field_type", [
  "text",
  "number",
  "boolean",
  "date",
  "datetime",
  "image",
]);
export const progressNodeStateEnum = pgEnum("progress_node_state", [
  "locked",
  "ready",
  "partial",
  "complete",
  "closed",
  "skipped",
]);
export const generationStateEnum = pgEnum("generation_state", [
  "validating",
  "queued",
  "processing",
  "completed",
  "failed",
  "cancelled",
]);
export const jobStateEnum = pgEnum("job_state", [
  "queued",
  "processing",
  "completed",
  "failed",
  "dead_letter",
  "cancelled",
]);
