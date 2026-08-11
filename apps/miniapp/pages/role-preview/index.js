const config = require("../../config");
const api = require("../../services/role-preview-api");
const session = require("../../services/session");

let localConfig = {};
try {
  localConfig = require("../../config.local");
} catch {
  // A default identity is optional and only used by isolated local simulators.
}

const defaultUsername = String(
  localConfig.ROLE_PREVIEW_DEFAULT_USERNAME || "",
).trim();

const roleLabels = {
  administrator: "管理员",
  miniapp_administrator: "微信小程序管理员",
  sales: "营业",
  yarn_warehouse: "毛仓",
  front_finishing: "前整",
  accessories: "辅料",
  back_finishing: "后整",
  shipping: "船务",
};

function displayRoles(roleKeys) {
  return roleKeys.map((key) => roleLabels[key] || key).join(" / ");
}

Page({
  data: {
    identities: [],
    selectedUserId: "",
    currentUserId: "",
    enabled: false,
    loading: false,
    error: "",
    isTesting: false,
  },

  async onShow() {
    const user = session.getUser();
    const adminSession =
      session.getRolePreviewAdminSession() ||
      (user?.roles?.includes("administrator")
        ? { accessToken: session.getAccessToken(), user }
        : null);
    const enabled =
      config.ROLE_PREVIEW_ENABLED && Boolean(adminSession?.accessToken);
    if (!enabled) {
      this.setData({
        enabled: false,
        error: "请先以管理员账号登录，并在本机开发配置中启用测试身份。",
      });
      return;
    }
    this.setData({
      enabled: true,
      currentUserId: user?.id || "",
      isTesting: Boolean(session.getRolePreview()),
      error: "",
    });
    await this.loadIdentities(adminSession);
  },

  async loadIdentities(adminSession) {
    this.setData({ loading: true, error: "" });
    let autoApply = false;
    try {
      const response = await api.testIdentities(adminSession.accessToken);
      const identities = response.items.map((identity) => ({
        ...identity,
        roleLabel: displayRoles(identity.roleKeys || []),
      }));
      const defaultIdentity = identities.find(
        (identity) => identity.username === defaultUsername,
      );
      this.setData({
        identities,
        selectedUserId:
          defaultIdentity?.id ||
          identities.find((identity) => identity.id === this.data.currentUserId)
            ?.id ||
          identities[0]?.id ||
          "",
      });
      autoApply = Boolean(defaultIdentity);
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
    if (autoApply) {
      await this.applyIdentity();
    }
  },

  selectIdentity(event) {
    this.setData({ selectedUserId: event.currentTarget.dataset.id });
  },

  async applyIdentity() {
    const selectedUserId = this.data.selectedUserId;
    if (!selectedUserId || this.data.loading) return;
    const currentUser = session.getUser();
    const adminSession =
      session.getRolePreviewAdminSession() ||
      (currentUser?.roles?.includes("administrator")
        ? { accessToken: session.getAccessToken(), user: currentUser }
        : null);
    if (!adminSession) {
      this.setData({ error: "管理员测试会话已失效，请重新登录。" });
      return;
    }
    this.setData({ loading: true, error: "" });
    try {
      if (selectedUserId === adminSession.user.id) {
        session.restoreRolePreviewAdminSession();
      } else {
        const testSession = await api.startTestSession(
          selectedUserId,
          adminSession.accessToken,
        );
        session.saveRolePreviewAdminSession(adminSession);
        session.save(testSession);
        session.saveRolePreview({ user: testSession.user });
      }
      wx.switchTab({ url: "/pages/tasks/index" });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },

  endTesting() {
    if (session.restoreRolePreviewAdminSession()) {
      wx.switchTab({ url: "/pages/tasks/index" });
      return;
    }
    this.setData({ error: "管理员测试会话已失效，请重新登录。" });
  },
});
