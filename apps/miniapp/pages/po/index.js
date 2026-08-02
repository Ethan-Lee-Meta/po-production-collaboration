const api = require("../../services/api");
const session = require("../../services/session");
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
    fieldCount: 0,
    decision: null,
    canDecide: false,
    frontRequired: false,
    backRequired: false,
    decisionReason: "",
    expandedSequence: 0,
    noWorkflow: false,
    loading: true,
    savingDecision: false,
    error: "",
  },

  onLoad(options) {
    const user = session.getUser();
    this.setData({
      purchaseOrderId: options.id || "",
      canDecide: Boolean(
        user?.roles?.includes("administrator") ||
          user?.roles?.includes("sales"),
      ),
    });
    this.loadProgress();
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
            updatedLabel: field.status?.updatedAt
              ? field.status.updatedAt.slice(5, 16).replace("T", " ")
              : "尚未更新",
          })),
        }));
        const decision = progress.specialProcessDecision;
        const current = tasks.find((task) =>
          ["ready", "partial"].includes(task.state),
        );
        this.setData({
          tasks,
          fieldCount: tasks.reduce((sum, task) => sum + task.fields.length, 0),
          decision,
          frontRequired: decision?.frontRequired || false,
          backRequired: decision?.backRequired || false,
          decisionReason: decision?.reason || "",
          expandedSequence: current?.sequence || 1,
        });
      } catch (error) {
        if (error.statusCode === 404) {
          this.setData({ noWorkflow: true, tasks: [], fieldCount: 0 });
        } else {
          throw error;
        }
      }
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },

  toggleStage(event) {
    const sequence = Number(event.currentTarget.dataset.sequence);
    this.setData({
      expandedSequence: this.data.expandedSequence === sequence ? 0 : sequence,
    });
  },

  setFrontRequired(event) {
    this.setData({ frontRequired: event.detail.value });
  },

  setBackRequired(event) {
    this.setData({ backRequired: event.detail.value });
  },

  bindDecisionReason(event) {
    this.setData({ decisionReason: event.detail.value });
  },

  async saveDecision() {
    if (this.data.savingDecision) return;
    const reason = this.data.decisionReason.trim();
    if (!this.data.frontRequired && !this.data.backRequired && !reason) {
      wx.showToast({ title: "不需要特殊工序时请填写说明", icon: "none" });
      return;
    }
    const confirmed = await new Promise((resolve) => {
      wx.showModal({
        title: "确认特殊工序",
        content: `埋夹 02：${this.data.frontRequired ? "需要" : "不需要"}；其他特殊工序：${this.data.backRequired ? "需要" : "不需要"}`,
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
          frontRequired: this.data.frontRequired,
          backRequired: this.data.backRequired,
          ...(reason ? { reason } : {}),
        },
      );
      wx.showToast({ title: "决定已保存", icon: "success" });
      await this.loadProgress();
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ savingDecision: false });
    }
  },
});
