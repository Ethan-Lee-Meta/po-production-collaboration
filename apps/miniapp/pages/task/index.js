const api = require("../../services/api");
const {
  presentAuditTimeline,
  formatTimelineTime,
} = require("../../services/audit-timeline-domain");
const {
  currentStyleImage,
  filenameFromPath,
  formatStyleImageBytes,
  presentStyleImageHistory,
  styleImageContext,
  validateStyleImageSelection,
} = require("../../services/style-image-domain");
const {
  fieldInputType,
  dateDraftParts,
  didFieldUpdateCommit,
  progressPercent,
  progressStateLabels,
  readOnlyReason,
  statusValue,
  updatePayload,
} = require("../../services/task-domain");

function updatedLabel(value) {
  if (!value) return "尚未更新";
  return String(value).slice(0, 16).replace("T", " ");
}

function correctionValue(value) {
  if (value === null || value === undefined) return "未填写";
  if (typeof value === "boolean") return value ? "完成" : "未完成";
  return String(value);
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
    styleImageFieldIndex: -1,
    styleImageLoading: false,
    styleImageError: "",
    styleImageCurrent: null,
    styleImageHistory: [],
    styleImageCanUpload: false,
    styleImageBlockedReason: "",
    styleImageSelection: null,
    styleImageUploading: false,
    styleImageHistoryExpanded: false,
    styleImagePreviewingIndex: -1,
    timeline: [],
    timelineLoading: false,
    timelineError: "",
    timelineExpanded: false,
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
        const inputType = fieldInputType(field);
        const reportEntries = (task.quantityEntries || [])
          .filter((e) => e.fieldKey === field.key)
          .map((e) => ({ ...e, timeLabel: formatTimelineTime(e.createdAt) }));
        const hasValue =
          field.status?.value !== undefined &&
          field.status?.value !== null &&
          field.status?.value !== "";
        const canCorrect =
          task.canCorrect &&
          field.status &&
          field.type !== "image" &&
          (task.purchaseOrderState === "cancelled" ||
            (field.type === "number"
              ? reportEntries.length > 0 || field.status.manuallyCompleted
              : hasValue));
        return {
          reportEntries,
          canCorrect,
          correctionRecords: (task.corrections || [])
            .filter((r) => r.fieldKey === field.key)
            .map((r) => ({
              ...r,
              statusText: {
                pending: "待管理员核对",
                applied: "已生效",
                rejected: "已退回",
              }[r.status],
              valueChange:
                r.kind === "note"
                  ? ""
                  : correctionValue(r.beforeValue) +
                    " → " +
                    correctionValue(r.afterValue),
              time: formatTimelineTime(r.createdAt),
            })),
          correctionOnly:
            canCorrect &&
            (task.purchaseOrderState === "cancelled" ||
              (field.type !== "number" && field.status.value !== false)),
          ...field,
          draft:
            field.type === "number"
              ? ""
              : field.type === "boolean"
                ? booleanDraft(field)
                : (field.status?.value ?? ""),
          inputType,
          ...(inputType === "date" ? dateDraftParts(field.status?.value) : {}),
          updating: false,
          statusLabel: progressStateLabels[state] || state,
          statusClass: statusClass(state),
          displayValue: statusValue(field),
          updatedLabel: updatedLabel(field.status?.updatedAt),
          justUpdated: field.key === highlightFieldKey,
        };
      });
      const selectedFieldIndex = fields.findIndex(
        (field) => field.key === selectedFieldKey && field.type !== "image",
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
      const decoratedTask = {
        ...task,
        readOnlyReason: readOnlyReason(task),
        stateLabel: progressStateLabels[task.state] || task.state,
        progressPercent: progressPercent(task),
      };
      this.setData({
        task: decoratedTask,
        correctionTask: {
          id: task.id,
          orderedQuantity: task.orderedQuantity,
          purchaseOrderState: task.purchaseOrderState,
        },
        fields,
        fieldSummary,
        selectedFieldIndex,
      });
      await Promise.all([
        this.loadStyleImages(decoratedTask, fields),
        this.loadTimeline(decoratedTask.purchaseOrderId),
      ]);
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadTimeline(purchaseOrderId = this.data.task?.purchaseOrderId) {
    if (!purchaseOrderId) return;
    this.timelineLoadId = (this.timelineLoadId || 0) + 1;
    const loadId = this.timelineLoadId;
    this.setData({ timelineLoading: true, timelineError: "" });
    try {
      const page = await api.get(
        `/purchase-orders/${purchaseOrderId}/timeline`,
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

  correctionSaved(event) {
    this.loadTask(event.detail.fieldKey);
  },

  retryTimeline() {
    this.loadTimeline();
  },

  toggleTimeline() {
    this.setData({ timelineExpanded: !this.data.timelineExpanded });
  },

  async loadStyleImages(task = this.data.task, fields = this.data.fields) {
    const fieldIndex = fields.findIndex((field) => field.type === "image");
    const field = fields[fieldIndex];
    const context = styleImageContext(task, field);
    this.styleImageLoadId = (this.styleImageLoadId || 0) + 1;
    const loadId = this.styleImageLoadId;
    if (!context) {
      this.setData({
        styleImageFieldIndex: -1,
        styleImageLoading: false,
        styleImageError: "",
        styleImageCurrent: null,
        styleImageHistory: [],
        styleImageCanUpload: false,
        styleImageBlockedReason: "",
        styleImageSelection: null,
      });
      return;
    }
    this.setData({
      styleImageFieldIndex: fieldIndex,
      styleImageLoading: true,
      styleImageError: "",
      styleImageCanUpload: context.canUpload,
      styleImageBlockedReason: context.uploadBlockedReason || "",
    });
    try {
      const history = await api.get(
        `/purchase-orders/${task.purchaseOrderId}/style-images`,
      );
      if (loadId !== this.styleImageLoadId) return;
      const presented = presentStyleImageHistory(history);
      const current = currentStyleImage(history);
      let currentPreviewPath = "";
      let previewError = "";
      if (current) {
        try {
          currentPreviewPath = await api.downloadProtectedFile(
            current.contentUrl,
          );
        } catch (error) {
          previewError = error.message;
        }
      }
      if (loadId !== this.styleImageLoadId) return;
      const styleImageHistory = presented.map((image) => ({
        ...image,
        previewPath:
          image.id === history.currentImageId ? currentPreviewPath : "",
      }));
      this.setData({
        styleImageLoading: false,
        styleImageError: previewError,
        styleImageCurrent: current
          ? {
              ...styleImageHistory.find((image) => image.id === current.id),
              previewPath: currentPreviewPath,
            }
          : null,
        styleImageHistory,
      });
    } catch (error) {
      if (loadId !== this.styleImageLoadId) return;
      this.setData({
        styleImageLoading: false,
        styleImageError: error.message,
        styleImageCurrent: null,
        styleImageHistory: [],
      });
    }
  },

  retryStyleImages() {
    this.loadStyleImages();
  },

  toggleStyleImageHistory() {
    this.setData({
      styleImageHistoryExpanded: !this.data.styleImageHistoryExpanded,
    });
  },

  chooseStyleImage() {
    if (!this.data.styleImageCanUpload || this.data.styleImageUploading) {
      wx.showToast({
        title: this.data.styleImageBlockedReason || "当前不能替换图片",
        icon: "none",
      });
      return;
    }
    wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      sourceType: ["album", "camera"],
      success: (result) => {
        const selected = result.tempFiles?.[0];
        const validationError = validateStyleImageSelection(selected);
        if (validationError) {
          wx.showToast({ title: validationError, icon: "none" });
          return;
        }
        this.setData({
          styleImageError: "",
          styleImageSelection: {
            name: filenameFromPath(selected.tempFilePath),
            size: selected.size,
            sizeLabel: formatStyleImageBytes(selected.size),
            tempFilePath: selected.tempFilePath,
          },
        });
      },
      fail: (error) => {
        if (!String(error.errMsg || "").includes("cancel")) {
          this.setData({
            styleImageError: error.errMsg || "图片选择失败，请重试。",
          });
        }
      },
    });
  },

  clearStyleImageSelection() {
    if (this.data.styleImageUploading) return;
    this.setData({ styleImageSelection: null });
  },

  async uploadSelectedStyleImage() {
    const selection = this.data.styleImageSelection;
    const field = this.data.fields[this.data.styleImageFieldIndex];
    if (
      !this.data.styleImageCanUpload ||
      !field?.status ||
      this.data.styleImageUploading
    ) {
      wx.showToast({
        title: this.data.styleImageBlockedReason || "当前不能替换图片",
        icon: "none",
      });
      return;
    }
    const validationError = validateStyleImageSelection(selection);
    if (validationError) {
      wx.showToast({ title: validationError, icon: "none" });
      return;
    }
    const replacing = Boolean(this.data.styleImageCurrent);
    this.setData({ styleImageUploading: true, styleImageError: "" });
    try {
      await api.uploadStyleImage(
        this.data.taskId,
        field.status.version,
        selection.tempFilePath,
      );
      this.setData({ styleImageSelection: null });
      await this.loadTask("image");
      wx.showToast({
        title: replacing ? "图片已替换" : "图片已上传",
        icon: "success",
      });
    } catch (error) {
      if (error.code === "CONFLICT" || error.statusCode === 409) {
        wx.showModal({
          title: "图片已变化",
          content:
            "其他人员可能已替换图片。页面将刷新最新版本，请重新选择后上传。",
          showCancel: false,
          success: () => this.loadTask(),
        });
      } else {
        this.setData({ styleImageError: error.message });
        wx.showToast({ title: error.message, icon: "none" });
      }
    } finally {
      this.setData({ styleImageUploading: false });
    }
  },

  previewCurrentStyleImage() {
    const current = this.data.styleImageCurrent;
    if (!current) return;
    if (current.previewPath) {
      wx.previewImage({
        current: current.previewPath,
        urls: [current.previewPath],
      });
      return;
    }
    const index = this.data.styleImageHistory.findIndex(
      (image) => image.id === current.id,
    );
    if (index >= 0) this.previewStyleImageByIndex(index);
  },

  previewHistoryStyleImage(event) {
    this.previewStyleImageByIndex(Number(event.currentTarget.dataset.index));
  },

  async previewStyleImageByIndex(index) {
    const image = this.data.styleImageHistory[index];
    if (!image || this.data.styleImagePreviewingIndex >= 0) return;
    if (image.previewPath) {
      wx.previewImage({
        current: image.previewPath,
        urls: [image.previewPath],
      });
      return;
    }
    this.setData({ styleImagePreviewingIndex: index, styleImageError: "" });
    try {
      const previewPath = await api.downloadProtectedFile(image.contentUrl);
      const updates = {
        [`styleImageHistory[${index}].previewPath`]: previewPath,
      };
      if (image.isCurrent) {
        updates["styleImageCurrent.previewPath"] = previewPath;
      }
      this.setData(updates);
      wx.previewImage({ current: previewPath, urls: [previewPath] });
    } catch (error) {
      this.setData({ styleImageError: error.message });
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ styleImagePreviewingIndex: -1 });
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
    const index = this.data.selectedFieldIndex;
    const field = this.data.fields[index];
    const changes = { selectedFieldIndex: -1, note: "", error: "" };
    if (field?.inputType === "date") {
      const saved = field.status?.value ?? "";
      changes[`fields[${index}].draft`] = saved;
      changes[`fields[${index}].draftDate`] = dateDraftParts(saved).draftDate;
    }
    this.setData(changes);
  },

  bindDraft(event) {
    const index = Number(event.currentTarget.dataset.index);
    const field = this.data.fields[index];
    if (
      !this.data.task?.canEdit ||
      !field ||
      field.updating ||
      field.inputType === "date"
    )
      return;
    this.setData({ [`fields[${index}].draft`]: event.detail.value });
  },

  bindDatePicker(event) {
    const { index } = event.currentTarget.dataset;
    const field = this.data.fields[index];
    if (
      !this.data.task?.canEdit ||
      field?.inputType !== "date" ||
      field.updating
    )
      return;
    const date = event.detail.value;
    if (!date || dateDraftParts(date).draftDate !== date) return;
    this.setData({
      [`fields[${index}].draftDate`]: date,
      [`fields[${index}].draft`]: date + field.recordedTime,
    });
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
    if (field.inputType === "date" && !field.draftDate) {
      wx.showToast({ title: "请先选择日期", icon: "none" });
      return;
    }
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
      if (!error.statusCode) {
        await this.loadTask(field.key);
        const refreshedField = this.data.fields.find(
          (candidate) => candidate.key === field.key,
        );
        if (didFieldUpdateCommit(field, field.draft, refreshedField)) {
          this.setData({
            error: "",
            note: "",
            lastUpdate: {
              fieldKey: field.key,
              title: "状态更新成功",
              message: `${field.label}已由服务器保存；网络返回延迟，页面已同步最新结果。`,
              releasedQuantity: this.data.task.releasedQuantity,
              orderedQuantity: this.data.task.orderedQuantity,
            },
          });
          wx.showToast({ title: "更新成功", icon: "success" });
          return;
        }
      }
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
