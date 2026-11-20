const config = require("../../config");
const api = require("../../services/api");
const session = require("../../services/session");
const { versionLabel } = require("../../services/version");
const {
  taskScopeLabelForRoles,
} = require("../../services/task-filter-options");

const roleLabels = {
  administrator: "管理者 / 订单管理",
  miniapp_administrator: "授权管理",
  sales: "订单记录",
  yarn_warehouse: "材料记录",
  front_finishing: "制作前段",
  back_finishing: "制作后段",
  accessories: "配件记录",
  shipping: "交付记录",
  production: "制作记录",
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
    this.setData({
      appVersion: versionLabel(),
      user: {
        ...user,
        roleLabels: user.roles.map((role) => roleLabels[role] || role),
      },
      initials: user.displayName.slice(0, 1),
      taskScope: taskScopeLabelForRoles(user.roles),
      isRolePreview,
      canPreviewRoles:
        config.ROLE_PREVIEW_ENABLED &&
        (user.roles.includes("administrator") ||
          Boolean(session.getRolePreviewAdminSession())),
      canManageSpecialProcess: user.roles.includes("administrator"),
      canManageMiniappIdentities:
        user.roles.includes("administrator") ||
        user.permissions.includes("miniapp.identity.manage"),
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
