const actionLabels = {
  "purchase_order.cancelled": "取消 PO",
  "purchase_order.completed": "完成 PO",
  "purchase_order.created": "创建 PO",
  "purchase_order.version_created": "保存 PO 新版本",
  "status.image_import_replaced": "替换导入款式图片",
  "status.image_imported": "导入款式图片",
  "status.image_replaced": "替换款式图片",
  "status.image_uploaded": "上传款式图片",
  "status.manually_completed": "手工完成状态",
  "status.quantity_added": "增加完成数量",
  "status.value_updated": "更新节点状态",
  "status.progress_corrected": "更正已报进度",
  "status.correction_note": "补充进度说明",
  "progress_correction.requested": "提交进度更正核对",
  "progress_correction.approved": "同意进度更正",
  "progress_correction.rejected": "退回进度更正",
  "purchase_order.reopened": "更正后重新打开订单",
  "workflow.activated": "激活生产流程",
  "workflow.special_process_decided": "决定特殊工序",
};

const sourceLabels = {
  cli: "命令行",
  "local-workflow-demo": "本地演示",
  miniapp: "小程序",
  "miniapp-test": "小程序测试",
  test: "自动化测试",
  web: "网页",
  worker: "系统任务",
};

function pad(value) {
  return String(value).padStart(2, "0");
}

function formatTimelineTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return "时间未知";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function actionLabel(action) {
  return actionLabels[action] || action || "系统操作";
}

function sourceLabel(sourceClient) {
  return sourceLabels[sourceClient] || sourceClient || "系统";
}

function quantityDetail(item) {
  const parts = [];
  if (item.quantityDelta !== null && item.quantityDelta !== undefined) {
    parts.push(
      `本次 ${item.quantityDelta >= 0 ? "+" : ""}${item.quantityDelta}`,
    );
  }
  if (
    item.cumulativeQuantity !== null &&
    item.cumulativeQuantity !== undefined
  ) {
    parts.push(`累计 ${item.cumulativeQuantity}`);
  }
  if (item.releasedQuantity !== null && item.releasedQuantity !== undefined) {
    parts.push(`节点放行 ${item.releasedQuantity}`);
  }
  return parts.join(" · ");
}

function presentAuditTimeline(items) {
  return (items || []).map((item) => {
    const contextLabel = [item.stageLabel, item.fieldLabel]
      .filter(Boolean)
      .join(" · ");
    return {
      id: item.id,
      actorLabel:
        item.actorName ||
        item.actorUsername ||
        (item.actorId ? "未知人员" : "系统"),
      contextLabel,
      detail: [item.reason, quantityDetail(item)].filter(Boolean).join(" · "),
      eventKindLabel: item.eventSource === "status" ? "节点" : "系统",
      sourceLabel: sourceLabel(item.sourceClient),
      timeLabel: formatTimelineTime(item.createdAt),
      title: actionLabel(item.action),
    };
  });
}

module.exports = {
  actionLabel,
  formatTimelineTime,
  presentAuditTimeline,
  sourceLabel,
};
