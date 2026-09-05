const config = require("../../config");
const api = require("../../services/api");
const session = require("../../services/session");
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
    bindingCode: "",
    user: null,
    loggingOut: false,
    nicknameDraft: "",
    rolePreviewEnabled: config.ROLE_PREVIEW_ENABLED,
    savedNickname: "",
    savingNickname: false,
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
    if (!isRolePreview) void this.loadMiniappProfile();
  },

  async loadMiniappProfile() {
    try {
      const profile = await api.get("/account/miniapp-profile");
      this.setData({
        bindingCode: profile.bindingCode || "",
        nicknameDraft: profile.wechatNickname || "",
        savedNickname: profile.wechatNickname || "",
      });
    } catch {
      /* A legacy or preview session can continue without miniapp profile data. */
    }
  },

  onNicknameInput(event) {
    this.setData({ nicknameDraft: event.detail.value });
  },

  async saveNickname() {
    if (this.data.savingNickname) return;
    const wechatNickname = this.data.nicknameDraft.trim();
    if (!wechatNickname) {
      wx.showToast({ title: "请填写微信昵称", icon: "none" });
      return;
    }
    this.setData({ savingNickname: true });
    try {
      const profile = await api.put("/account/miniapp-profile", {
        wechatNickname,
      });
      this.setData({
        nicknameDraft: profile.wechatNickname,
        savedNickname: profile.wechatNickname,
      });
      wx.showToast({ title: "昵称已保存" });
    } catch (error) {
      wx.showToast({
        title: error.message || "昵称保存失败",
        icon: "none",
        duration: 3000,
      });
    } finally {
      this.setData({ savingNickname: false });
    }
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
