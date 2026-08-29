const config = require("../../config");
const api = require("../../services/api");
const session = require("../../services/session");

const roleLabels = {
  administrator: "管理员 / 营业前端",
  miniapp_administrator: "微信小程序管理员",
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
  data: {
    user: null,
    loggingOut: false,
    rolePreviewEnabled: config.ROLE_PREVIEW_ENABLED,
  },

  onShow() {
    const user = session.getUser();
    if (!user) {
      wx.reLaunch({ url: "/pages/login/index" });
      return;
    }
    const isRolePreview = Boolean(
      config.ROLE_PREVIEW_ENABLED && session.getRolePreview(),
    );
    const isDemo = session.isDemo();
    this.setData({
      user: {
        ...user,
        roleLabels: user.roles.map((role) => roleLabels[role] || role),
      },
      initials: user.displayName.slice(0, 1),
      taskScope: isDemo
        ? "服务器隔离模拟数据"
        : user.roles.includes("administrator")
          ? "全部 PO 与全部节点"
          : "仅本人已分配节点",
      isRolePreview,
      isDemo,
      canPreviewRoles:
        !isDemo &&
        config.ROLE_PREVIEW_ENABLED &&
        (user.roles.includes("administrator") ||
          Boolean(session.getRolePreviewAdminSession())),
      canManageSpecialProcess: !isDemo && user.roles.includes("administrator"),
      canManageMiniappIdentities:
        !isDemo &&
        (user.roles.includes("administrator") ||
          user.permissions.includes("miniapp.identity.manage")),
    });
  },

  openMiniappIdentities() {
    wx.navigateTo({ url: "/pages/miniapp-identities/index" });
  },

  openRolePreview() {
    wx.navigateTo({ url: "/pages/role-preview/index" });
  },
  openWorkflowSettings() {
    wx.navigateTo({ url: "/pages/workflow-settings/index" });
  },

  async logout() {
    if (this.data.loggingOut) return;
    this.setData({ loggingOut: true });
    try {
      await api.post("/auth/logout");
    } catch {
      /* Local logout remains available if the session already expired. */
    } finally {
      session.clear();
      getApp().globalData.user = null;
      wx.reLaunch({ url: "/pages/login/index" });
    }
  },
});
