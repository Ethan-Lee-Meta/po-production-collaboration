const api = require("../../services/api");

function printable(v) {
  if (v === null || v === undefined || v === "") return "未填写";
  if (typeof v === "boolean") return v ? "完成" : "未完成";
  return String(v);
}

function confirmed(content) {
  return new Promise((resolve) =>
    wx.showModal({
      title: "确认这次更正",
      content,
      confirmText: "确认提交",
      success: (r) => resolve(r.confirm),
      fail: () => resolve(false),
    }),
  );
}

Component({
  properties: {
    field: { type: Object, value: null },
    task: { type: Object, value: null },
  },
  data: {
    open: false,
    kind: "",
    value: "",
    entry: null,
    reason: "",
    busy: false,
    error: "",
    projected: null,
    options: [],
  },
  methods: {
    openEditor() {
      const { field, task } = this.properties;
      const kind =
        task.purchaseOrderState === "cancelled"
          ? "note"
          : field.type === "number"
            ? "quantity"
            : "value";
      const options =
        kind === "note"
          ? []
          : field.inputType === "date"
            ? ["日期误选", "录入错误"]
            : field.type === "number"
              ? ["报数有误", "重复报数", "误点完成"]
              : ["录入错误", "误点完成"];
      this.setData({
        open: true,
        kind,
        value:
          field.inputType === "date"
            ? field.draftDate
            : (field.status?.value ?? ""),
        entry: null,
        reason: "",
        error: "",
        projected: null,
        options,
      });
    },
    closeEditor() {
      if (!this.data.busy) this.setData({ open: false, error: "" });
    },
    inputValue(e) {
      this.setData({ value: e.detail.value, error: "" });
      this.previewQuantity();
    },
    setBoolean(e) {
      this.setData({
        value: e.currentTarget.dataset.value === "true",
        error: "",
      });
    },
    fillReason(e) {
      this.setData({ reason: e.detail.value });
    },
    chooseReason(e) {
      this.setData({ reason: e.currentTarget.dataset.reason });
    },
    pickEntry(e) {
      const entry =
        this.properties.field.reportEntries[
          Number(e.currentTarget.dataset.index)
        ];
      if (entry)
        this.setData({
          kind: "quantity",
          entry,
          value: String(entry.effectiveAmount),
          projected: this.properties.field.status.numericValue,
          error: "",
        });
    },
    zeroEntry() {
      this.setData({ value: "0", reason: this.data.reason || "重复报数" });
      this.previewQuantity();
    },
    retract() {
      this.setData({
        kind: "retract",
        value: null,
        reason: this.data.reason || "误点完成",
        error: "",
      });
    },
    previewQuantity() {
      const { kind, value, entry } = this.data;
      if (kind !== "quantity" || !entry) return;
      const projected = /^\d+$/.test(String(value))
        ? (this.properties.field.status.numericValue ?? 0) -
          entry.effectiveAmount +
          Number(value)
        : null;
      this.setData({ projected });
    },
    async submit() {
      if (this.data.busy) return;
      const { field, task } = this.properties;
      const { kind, value, entry } = this.data;
      const reason = this.data.reason.trim();
      if (!reason) {
        this.setData({ error: "请选择或填写更正原因。" });
        return;
      }
      let change = { kind };
      let before = printable(field.status?.value),
        after = printable(value);
      let extra =
        task.purchaseOrderState === "completed"
          ? "整张订单已完成，将提交管理员核对。"
          : "";
      if (kind === "quantity") {
        const n = Number(value);
        if (
          !entry ||
          !/^\d+$/.test(String(value)) ||
          !Number.isSafeInteger(n) ||
          n > 2147483647 ||
          n === entry.effectiveAmount
        ) {
          this.setData({ error: "请选择一笔报数，填入更正后的实际件数。" });
          return;
        }
        before = String(entry.effectiveAmount);
        after = String(n);
        change = { kind, eventId: entry.id, amount: n };
        extra += " 更正后累计 " + this.data.projected + " 件。";
        if (
          n > entry.effectiveAmount &&
          this.data.projected > task.orderedQuantity
        ) {
          extra += " 累计将超过订单数量。";
          change.overproductionConfirmed = true;
        }
      } else if (kind === "value") {
        if (
          value === undefined ||
          value === null ||
          value === "" ||
          (field.inputType === "date"
            ? value === field.draftDate
            : value === field.status?.value)
        ) {
          this.setData({ error: "请选择或填写不同的新值。" });
          return;
        }
        change.value = value;
      } else if (kind === "retract") {
        after = field.type === "number" ? "撤回手动完成" : "撤回本项填报";
        extra += " 系统会重新核对下游进度。";
      }
      this.setData({ busy: true, error: "" });
      try {
        if (
          !(await confirmed(
            (kind === "note" ? "补充说明" : before + " → " + after) +
              "\n原因：" +
              reason +
              "\n" +
              extra,
          ))
        )
          return;
        const body = { expectedVersion: field.status.version, change, reason };
        const signature = JSON.stringify([task.id, field.key, body]);
        const storageKey = "progress-correction-" + task.id + "-" + field.key;
        if (this.lastSignature !== signature) {
          let cached;
          try {
            cached = wx.getStorageSync(storageKey);
          } catch {}
          this.lastSignature = signature;
          this.clientKey =
            cached?.signature === signature
              ? cached.key
              : "wx-" +
                Date.now().toString(36) +
                "-" +
                Math.random().toString(36).slice(2) +
                "-" +
                Math.random().toString(36).slice(2);
          try {
            wx.setStorageSync(storageKey, { signature, key: this.clientKey });
          } catch {}
        }
        const result = await api.post(
          "/workflow-tasks/" +
            task.id +
            "/fields/" +
            field.key +
            "/corrections",
          { ...body, key: this.clientKey },
        );
        try {
          wx.removeStorageSync(storageKey);
        } catch {}
        this.setData({ open: false });
        this.triggerEvent("saved", { fieldKey: field.key });
        if (result.status === "pending")
          wx.showModal({
            title: "已提交管理员核对",
            content: result.reviewReason,
            showCancel: false,
          });
        else
          wx.showToast({
            title: kind === "note" ? "说明已保存" : "更正已保存",
            icon: "success",
          });
      } catch (e) {
        this.setData({ error: e.message || "提交未确认，可重试。" });
        if (e.code === "CONFLICT")
          wx.showModal({
            title: "记录已变化",
            content: e.message,
            confirmText: "刷新",
            success: (r) => {
              if (r.confirm)
                this.triggerEvent("saved", { fieldKey: field.key });
            },
          });
      } finally {
        this.setData({ busy: false });
      }
    },
  },
});
