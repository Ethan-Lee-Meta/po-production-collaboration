const api = require("../../services/api");
const {
  fieldInputType,
  progressPercent,
  progressStateLabels,
  statusValue,
  updatePayload,
} = require("../../services/task-domain");

function updatedLabel(value) {
  if (!value) return "尚未更新";
  return String(value).slice(0, 16).replace("T", " ");
}

function statusClass(state) {
  return `status-${state || "ready"}`;
}

function booleanDraft(field) {
  if (field.status?.value === true) return true;
  if (field.status?.value === false) return false;
  return null;
}

Page({
  data: {
    taskId: "",
    task: null,
    fields: [],
    fieldSummary: { complete: 0, partial: 0, pending: 0 },
    selectedFieldIndex: -1,
    note: "",
    loading: true,
    error: "",
    lastUpdate: null,
    manualFieldIndex: -1,
    manualReason: "",
    manualSaving: false,
  },

  onLoad(options) {
    this.setData({ taskId: options.id || "" });
    this.loadTask();
  },

  onPullDownRefresh() {
    this.loadTask().finally(() => wx.stopPullDownRefresh());
  },

  async loadTask(highlightFieldKey = "") {
    const selectedField = this.data.fields[this.data.selectedFieldIndex];
    const selectedFieldKey = selectedField?.key || highlightFieldKey;
    this.setData({ loading: true, error: "" });
    try {
      const task = await api.get(`/workflow-tasks/${this.data.taskId}`);
      const fields = task.fields.map((field) => {
        const state = field.status?.state || "ready";
        return {
          ...field,
          draft:
            field.type === "number"
              ? ""
              : field.type === "boolean"
                ? booleanDraft(field)
                : (field.status?.value ?? ""),
          inputType: fieldInputType(field),
          updating: false,
          statusLabel: progressStateLabels[state] || state,
          statusClass: statusClass(state),
          displayValue: statusValue(field),
          updatedLabel: updatedLabel(field.status?.updatedAt),
          justUpdated: field.key === highlightFieldKey,
        };
      });
      const selectedFieldIndex = fields.findIndex(
        (field) => field.key === selectedFieldKey,
      );
      const fieldSummary = fields.reduce(
        (summary, field) => {
          const state = field.status?.state;
          if (state === "complete" || state === "closed") {
            summary.complete += 1;
          } else if (state === "partial") {
            summary.partial += 1;
          } else {
            summary.pending += 1;
          }
          return summary;
        },
        { complete: 0, partial: 0, pending: 0 },
      );
      this.setData({
        task: {
          ...task,
          stateLabel: progressStateLabels[task.state] || task.state,
          progressPercent: progressPercent(task),
        },
        fields,
        fieldSummary,
        selectedFieldIndex,
      });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },

  selectField(event) {
    const index = Number(event.currentTarget.dataset.index);
    const field = this.data.fields[index];
    if (!field || field.type === "image") return;
    this.setData({
      selectedFieldIndex: this.data.selectedFieldIndex === index ? -1 : index,
      note: "",
      error: "",
    });
  },

  closeEditor() {
    this.setData({ selectedFieldIndex: -1, note: "", error: "" });
  },

  bindDraft(event) {
    const index = Number(event.currentTarget.dataset.index);
    this.setData({ [`fields[${index}].draft`]: event.detail.value });
  },

  bindDatePicker(event) {
    const index = Number(event.currentTarget.dataset.index);
    this.setData({ [`fields[${index}].draft`]: event.detail.value });
  },

  bindNote(event) {
    this.setData({ note: event.detail.value });
  },

  setBoolean(event) {
    const index = Number(event.currentTarget.dataset.index);
    const value = event.currentTarget.dataset.value === "true";
    this.setData({ [`fields[${index}].draft`]: value });
  },

  saveSelected() {
    this.saveField(this.data.selectedFieldIndex);
  },

  async saveField(index, overproductionConfirmed = false) {
    const field = this.data.fields[index];
    if (!field || field.updating || !this.data.task?.canEdit) return;
    const invalidNumber = field.type === "number" && Number(field.draft) <= 0;
    const invalidBoolean =
      field.type === "boolean" && field.draft !== true && field.draft !== false;
    const invalidText =
      field.type !== "number" &&
      field.type !== "boolean" &&
      !String(field.draft).trim();
    if (invalidNumber || invalidBoolean || invalidText) {
      wx.showToast({ title: "请先填写更新内容", icon: "none" });
      return;
    }

    this.setData({ [`fields[${index}].updating`]: true, error: "" });
    try {
      const payload = updatePayload(
        field,
        field.draft,
        overproductionConfirmed,
      );
      if (this.data.note.trim()) payload.note = this.data.note.trim();
      const result = await api.patch(
        `/workflow-tasks/${this.data.taskId}/fields/${field.key}`,
        payload,
      );
      const stateLabel =
        progressStateLabels[result.taskState] || result.taskState;
      const message =
        field.type === "number"
          ? `${field.label}已更新：本次 +${Number(field.draft)}${field.unit || ""}，累计 ${result.field.numericValue || 0}${field.unit || ""}；本节点${stateLabel}`
          : `${field.label}已更新为“${field.type === "boolean" ? (field.draft ? "完成" : "未完成") : field.draft}”；本节点${stateLabel}`;
      this.setData({
        note: "",
        lastUpdate: {
          fieldKey: field.key,
          title: "状态更新成功",
          message,
          releasedQuantity: result.releasedQuantity,
          orderedQuantity: this.data.task.orderedQuantity,
        },
      });
      await this.loadTask(field.key);
      wx.showToast({ title: "更新成功", icon: "success" });
    } catch (error) {
      if (error.code === "OVERPRODUCTION_CONFIRMATION_REQUIRED") {
        wx.showModal({
          title: "数量超过订单",
          content: "确认记录本次数量吗？系统会保留实际大于订单数量的结果。",
          success: (result) => {
            if (result.confirm) this.saveField(index, true);
          },
        });
      } else if (error.code === "CONFLICT") {
        wx.showModal({
          title: "状态已变化",
          content: "其他人员可能已更新当前任务。请刷新最新状态后再提交。",
          showCancel: false,
          success: () => this.loadTask(),
        });
      } else {
        this.setData({ error: error.message });
      }
    } finally {
      this.setData({ [`fields[${index}].updating`]: false });
    }
  },

  beginManualComplete(event) {
    this.setData({
      manualFieldIndex: Number(event.currentTarget.dataset.index),
      manualReason: "",
      error: "",
    });
  },

  cancelManualComplete() {
    this.setData({
      manualFieldIndex: -1,
      manualReason: "",
      manualSaving: false,
    });
  },

  bindManualReason(event) {
    this.setData({ manualReason: event.detail.value });
  },

  async confirmManualComplete() {
    const index = this.data.manualFieldIndex;
    const field = this.data.fields[index];
    const reason = this.data.manualReason.trim();
    if (!field || !reason) {
      wx.showToast({ title: "请填写完成原因", icon: "none" });
      return;
    }
    this.setData({ manualSaving: true, error: "" });
    try {
      const result = await api.patch(
        `/workflow-tasks/${this.data.taskId}/fields/${field.key}`,
        {
          kind: "complete",
          expectedVersion: field.status?.version ?? 0,
          reason,
        },
      );
      this.setData({
        lastUpdate: {
          fieldKey: field.key,
          title: "已按当前数量完成",
          message: `${field.label}已手动完成，实际累计数量保留；本节点已放行 ${result.releasedQuantity}/${this.data.task.orderedQuantity} 件。`,
          releasedQuantity: result.releasedQuantity,
          orderedQuantity: this.data.task.orderedQuantity,
        },
      });
      this.cancelManualComplete();
      await this.loadTask(field.key);
      wx.showToast({ title: "已手动完成", icon: "success" });
    } catch (error) {
      if (error.code === "CONFLICT") {
        wx.showModal({
          title: "状态已变化",
          content: "请刷新最新状态后重新操作。",
          showCancel: false,
          success: () => this.loadTask(),
        });
      } else {
        this.setData({ error: error.message });
      }
    } finally {
      this.setData({ manualSaving: false });
    }
  },
});
