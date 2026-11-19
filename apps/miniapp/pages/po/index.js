const api = require("../../services/api");
const {
  presentAuditTimeline,
} = require("../../services/audit-timeline-domain");
const {
  poStateLabels,
  progressStateLabels,
  statusValue,
} = require("../../services/task-domain");

Page({
  data: {
    purchaseOrderId: "",
    purchaseOrder: null,
    tasks: [],
    taskCount: 0,
    fieldCount: 0,
    decision: null,
    decisionLabel: "尚未决定",
    decisionUpdatedLabel: "",
    canDecide: false,
    specialRequired: false,
    decisionReason: "",
    expandedSequence: 0,
    noWorkflow: false,
    loading: true,
    savingDecision: false,
    error: "",
    timeline: [],
    timelineLoading: false,
    timelineError: "",
    timelineExpanded: false,
  },

  onLoad(options) {
    this.setData({ purchaseOrderId: options.id || "", canDecide: false });
    this.loadProgress();
  },

  onShow() {
    if (this.refreshOnReturn) {
      this.refreshOnReturn = false;
      this.loadProgress();
    }
  },

  onPullDownRefresh() {
    this.loadProgress().finally(() => wx.stopPullDownRefresh());
  },

  async loadProgress() {
    this.setData({ loading: true, error: "", noWorkflow: false });
    try {
      const purchaseOrder = await api.get(
        `/purchase-orders/${this.data.purchaseOrderId}`,
      );
      this.setData({
        purchaseOrder: {
          ...purchaseOrder,
          stateLabel: poStateLabels[purchaseOrder.state] || purchaseOrder.state,
        },
      });
      try {
        const progress = await api.get(
          `/purchase-orders/${this.data.purchaseOrderId}/progress`,
        );
        const tasks = progress.tasks.map((task) => ({
          ...task,
          stateLabel: progressStateLabels[task.state] || task.state,
          fields: task.fields.map((field) => ({
            ...field,
            displayValue: statusValue(field),
            stateLabel:
              progressStateLabels[field.status?.state] ||
              field.status?.state ||
              "未开始",
            updatedLabel: field.status?.updatedAt
              ? field.status.updatedAt.slice(0, 16).replace("T", " ")
              : "尚未更新",
          })),
        }));
        const decision = progress.specialProcessDecision;
        const specialRequired = Boolean(
          decision?.required ||
            decision?.frontRequired ||
            decision?.backRequired,
        );
        const current = tasks.find((task) =>
          ["ready", "partial"].includes(task.state),
        );
        this.setData({
          tasks,
          taskCount: tasks.length,
          fieldCount: tasks.reduce((sum, task) => sum + task.fields.length, 0),
          decision,
          decisionLabel: decision
            ? specialRequired
              ? "需要：三个特殊工序阶段全部启用"
              : "不需要：三个特殊工序阶段全部跳过"
            : "尚未决定",
          decisionUpdatedLabel: decision?.decidedAt
            ? decision.decidedAt.slice(0, 16).replace("T", " ")
            : "",
          canDecide: Boolean(progress.canDecideSpecialProcess),
          specialRequired,
          decisionReason: decision?.reason || "",
          expandedSequence: current?.sequence || 1,
        });
      } catch (error) {
        if (error.statusCode === 404) {
          this.setData({
            noWorkflow: true,
            tasks: [],
            taskCount: 0,
            fieldCount: 0,
          });
        } else {
          throw error;
        }
      }
      await this.loadTimeline();
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadTimeline() {
    this.timelineLoadId = (this.timelineLoadId || 0) + 1;
    const loadId = this.timelineLoadId;
    this.setData({ timelineLoading: true, timelineError: "" });
    try {
      const page = await api.get(
        `/purchase-orders/${this.data.purchaseOrderId}/timeline`,
      );
      if (loadId !== this.timelineLoadId) return;
      this.setData({
        timeline: presentAuditTimeline(page.items),
        timelineLoading: false,
      });
    } catch (error) {
      if (loadId !== this.timelineLoadId) return;
      this.setData({
        timelineLoading: false,
        timelineError: error.message || "操作时间线读取失败",
      });
    }
  },

  retryTimeline() {
    this.loadTimeline();
  },

  toggleTimeline() {
    this.setData({ timelineExpanded: !this.data.timelineExpanded });
  },

  openCorrectionTask(event) {
    const id = event.currentTarget.dataset.id;
    if (id) {
      wx.navigateTo({
        url: "/pages/task/index?id=" + encodeURIComponent(id),
        success: () => {
          this.refreshOnReturn = true;
        },
      });
    }
  },

  toggleStage(event) {
    const sequence = Number(event.currentTarget.dataset.sequence);
    this.setData({
      expandedSequence: this.data.expandedSequence === sequence ? 0 : sequence,
    });
  },

  setSpecialRequired(event) {
    this.setData({ specialRequired: event.detail.value });
  },

  bindDecisionReason(event) {
    this.setData({ decisionReason: event.detail.value });
  },

  async saveDecision() {
    if (this.data.savingDecision) return;
    const reason = this.data.decisionReason.trim();
    if (!this.data.specialRequired && !reason) {
      wx.showToast({ title: "不需要特殊工序时请填写说明", icon: "none" });
      return;
    }
    const confirmed = await new Promise((resolve) => {
      wx.showModal({
        title: "确认特殊工序",
        content: this.data.specialRequired
          ? "确认需要特殊工序？后整特殊前段、埋夹 02、后整特殊后段将按顺序全部启用。"
          : "确认不需要特殊工序？上述三个阶段将全部跳过。",
        success: (result) => resolve(result.confirm),
      });
    });
    if (!confirmed) return;
    this.setData({ savingDecision: true, error: "" });
    try {
      await api.put(
        `/purchase-orders/${this.data.purchaseOrderId}/special-process-decision`,
        {
          expectedVersion: this.data.decision?.version || 0,
          frontRequired: this.data.specialRequired,
          backRequired: this.data.specialRequired,
          ...(reason ? { reason } : {}),
        },
      );
      await this.loadProgress();
      wx.showToast({ title: "特殊工序决定已更新", icon: "success" });
    } catch (error) {
      if (error.code === "CONFLICT") {
        wx.showModal({
          title: "流程状态已变化",
          content:
            "特殊工序决定可能已被更新或流程已经进入特殊工序，请刷新后确认。",
          showCancel: false,
          success: () => this.loadProgress(),
        });
      } else {
        this.setData({ error: error.message });
      }
    } finally {
      this.setData({ savingDecision: false });
    }
  },
});
