const api = require("../../services/api");
const session = require("../../services/session");

const roleLabels = {
  administrator: "管理员 / 营业前端",
  sales: "营业",
  yarn_warehouse: "毛仓",
  front_finishing: "前整",
  back_finishing: "后整",
  accessories: "辅料",
  shipping: "船务",
  production: "生产",
  viewer: "只读",
};

Page({
  data: { user: null, loggingOut: false },

  onShow() {
    const user = session.getUser();
    if (!user) {
      wx.reLaunch({ url: "/pages/login/index" });
      return;
    }
    this.setData({
      user: {
        ...user,
        roleLabels: user.roles.map((role) => roleLabels[role] || role),
      },
      initials: user.displayName.slice(0, 1),
      taskScope: user.roles.includes("administrator")
        ? "全部 PO 与全部节点"
        : "仅本人已分配节点",
    });
  },

  async logout() {
    if (this.data.loggingOut) return;
    this.setData({ loggingOut: true });
    try {
      await api.post("/auth/logout");
    } catch {
      // Local logout remains available if the session already expired.
    } finally {
      session.clear();
      getApp().globalData.user = null;
      wx.reLaunch({ url: "/pages/login/index" });
    }
  },
});
