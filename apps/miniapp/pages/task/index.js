const api = require("../../services/api");
const { fieldInputType, updatePayload } = require("../../services/task-domain");

Page({
  data: {
    taskId: "",
    task: null,
    fields: [],
    note: "",
    loading: true,
    error: "",
    manualFieldIndex: -1,
    manualReason: "",
  },

  onLoad(options) {
    this.setData({ taskId: options.id || "" });
    this.loadTask();
  },

  async loadTask() {
    this.setData({ loading: true, error: "" });
    try {
      const task = await api.get(`/workflow-tasks/${this.data.taskId}`);
      const fields = task.fields.map((field) => ({
        ...field,
        draft: field.type === "number" ? "" : (field.status?.value ?? ""),
        inputType: fieldInputType(field),
        updating: false,
      }));
      this.setData({ task, fields });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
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
    this.saveField(index);
  },

  saveFromButton(event) {
    this.saveField(Number(event.currentTarget.dataset.index));
  },

  async saveField(index, overproductionConfirmed = false) {
    const field = this.data.fields[index];
    if (!field || field.updating || !this.data.task?.canEdit) return;
    if (
      (field.type === "number" && Number(field.draft) <= 0) ||
      (field.type !== "number" &&
        field.type !== "boolean" &&
        !String(field.draft).trim())
    ) {
      wx.showToast({ title: "请先填写内容", icon: "none" });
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
      await api.patch(
        `/workflow-tasks/${this.data.taskId}/fields/${field.key}`,
        payload,
      );
      wx.showToast({ title: "已保存", icon: "success" });
      await this.loadTask();
    } catch (error) {
      if (error.code === "OVERPRODUCTION_CONFIRMATION_REQUIRED") {
        wx.showModal({
          title: "数量超过订单",
          content: "确认记录本次数量吗？系统会保留实际大于订单数量的结果。",
          success: (result) => {
            if (result.confirm) this.saveField(index, true);
          },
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
    });
  },

  cancelManualComplete() {
    this.setData({ manualFieldIndex: -1, manualReason: "" });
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
    try {
      await api.patch(
        `/workflow-tasks/${this.data.taskId}/fields/${field.key}`,
        {
          kind: "complete",
          expectedVersion: field.status?.version ?? 0,
          reason,
        },
      );
      this.cancelManualComplete();
      await this.loadTask();
      wx.showToast({ title: "已手动完成", icon: "success" });
    } catch (error) {
      this.setData({ error: error.message });
    }
  },
});
