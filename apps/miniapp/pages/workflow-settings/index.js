const api = require("../../services/api");
const session = require("../../services/session");

Page({
  data: {
    eligibleUsers: [],
    selectedIndex: 0,
    delegate: null,
    loading: true,
    saving: false,
    error: "",
  },

  onShow() {
    const user = session.getUser();
    if (!user?.roles?.includes("administrator")) {
      wx.showToast({ title: "仅管理者可配置", icon: "none" });
      wx.navigateBack();
      return;
    }
    this.loadSettings();
  },

  async loadSettings() {
    this.setData({ loading: true, error: "" });
    try {
      const response = await api.get("/workflow/special-process-delegate");
      const selectedIndex = Math.max(
        0,
        response.eligibleUsers.findIndex(
          (user) => user.id === response.delegate?.userId,
        ),
      );
      this.setData({
        eligibleUsers: response.eligibleUsers,
        delegate: response.delegate,
        selectedIndex,
      });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },

  selectDelegate(event) {
    this.setData({ selectedIndex: Number(event.detail.value) });
  },

  async saveDelegate() {
    if (this.data.saving) return;
    const selected = this.data.eligibleUsers[this.data.selectedIndex];
    if (!selected) return;
    this.setData({ saving: true, error: "" });
    try {
      await api.put("/workflow/special-process-delegate", {
        userId: selected.id,
      });
      wx.showToast({ title: "特殊工序授权已保存", icon: "success" });
      await this.loadSettings();
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ saving: false });
    }
  },
});
