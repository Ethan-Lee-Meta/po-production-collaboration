const test = require("node:test");
const assert = require("node:assert/strict");

const {
  actionLabel,
  formatTimelineTime,
  presentAuditTimeline,
  sourceLabel,
} = require("../services/audit-timeline-domain");

test("labels timeline actions and clients for miniapp users", () => {
  assert.equal(actionLabel("status.quantity_added"), "增加完成数量");
  assert.equal(sourceLabel("miniapp"), "小程序");
  assert.equal(actionLabel("custom.action"), "custom.action");
});

test("presents safe node timeline details", () => {
  const [item] = presentAuditTimeline([
    {
      id: "event-1",
      action: "status.quantity_added",
      actorId: "user-1",
      actorName: "车缝组",
      actorUsername: "sewing",
      createdAt: "2026-08-09T08:30:00.000Z",
      cumulativeQuantity: 240,
      eventSource: "status",
      fieldLabel: "车缝完成数量",
      quantityDelta: 40,
      reason: "日班更新",
      releasedQuantity: 240,
      sourceClient: "miniapp",
      stageLabel: "车缝",
    },
  ]);

  assert.deepEqual(
    {
      actorLabel: item.actorLabel,
      contextLabel: item.contextLabel,
      detail: item.detail,
      eventKindLabel: item.eventKindLabel,
      sourceLabel: item.sourceLabel,
      title: item.title,
    },
    {
      actorLabel: "车缝组",
      contextLabel: "车缝 · 车缝完成数量",
      detail: "日班更新 · 本次 +40 · 累计 240 · 节点放行 240",
      eventKindLabel: "节点",
      sourceLabel: "小程序",
      title: "增加完成数量",
    },
  );
  assert.equal(item.timeLabel.includes("T"), false);
});

test("handles invalid timestamps without throwing", () => {
  assert.equal(formatTimelineTime("not-a-date"), "时间未知");
});
