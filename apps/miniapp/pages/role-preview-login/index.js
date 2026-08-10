const config = require("../../config");
const api = require("../../services/role-preview-api");
const session = require("../../services/session");
const { localRolePreviewCredentials } = require("./auto-login");

let localConfig = {};
try {
  localConfig = require("../../config.local");
} catch {
  // Manual login remains available when local credentials are not configured.
}

const localCredentials = localRolePreviewCredentials(localConfig);

Page({
  data: {
    username: localCredentials?.username || "admin",
    password: localCredentials?.password || "",
    autoLogin: Boolean(localCredentials),
    submitting: false,
    error: "",
  },

  async onLoad() {
    if (!config.ROLE_PREVIEW_ENABLED) {
      wx.reLaunch({ url: "/pages/login/index" });
      return;
    }
    const token = session.getAccessToken();
    const user = session.getUser();
    if (token && user?.roles?.includes("administrator")) {
      wx.redirectTo({ url: "/pages/role-preview/index" });
      return;
    }
    session.clear();
    if (this.data.autoLogin) {
      await this.submit();
    }
  },

  bindUsername(event) {
    this.setData({ username: event.detail.value, error: "" });
  },

  bindPassword(event) {
    this.setData({ password: event.detail.value, error: "" });
  },

  async submit() {
    const username = this.data.username.trim();
    if (!username || !this.data.password || this.data.submitting) return;
    this.setData({ submitting: true, error: "" });
    try {
      session.clear();
      const authSession = await api.login(username, this.data.password);
      if (!authSession.user?.roles?.includes("administrator")) {
        throw new Error("本地角色测试必须先使用管理员账号登录。");
      }
      session.save(authSession);
      session.saveRolePreviewAdminSession(authSession);
      getApp().globalData.user = authSession.user;
      wx.redirectTo({ url: "/pages/role-preview/index" });
    } catch (error) {
      session.clear();
      this.setData({ error: error.message || "本地测试登录失败。" });
    } finally {
      this.setData({ submitting: false });
    }
  },
});
