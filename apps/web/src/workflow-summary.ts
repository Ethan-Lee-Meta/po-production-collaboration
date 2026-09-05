export const WORKFLOW_STAGE_COUNT = 13;
export const WORKFLOW_FIELD_COUNT = 58;

export function workflowSummaryText(): string {
  return `${WORKFLOW_STAGE_COUNT} 个生产节点<br />${WORKFLOW_FIELD_COUNT} 个状态字段`;
}
