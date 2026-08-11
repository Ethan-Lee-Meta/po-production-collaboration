const api = require("../../services/api");
const session = require("../../services/session");

function formatTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return value;
  const pad = (part) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function mayManage(user) {
  return Boolean(
    user &&
      (user.roles.includes("administrator") ||
        user.permissions.includes("miniapp.identity.manage")),
  );
}

Page({
  data: {
    configured: true,
    identities: [],
    loading: true,
    roles: [],
    savingId: "",
  },

  onShow() {
    const user = session.getUser();
    if (!user) {
      wx.reLaunch({ url: "/pages/login/index" });
      return;
    }
    if (!mayManage(user)) {
      wx.showModal({
        title: "无权访问",
        content: "当前微信账号没有身份分配权限。",
        showCancel: false,
        complete: () => wx.navigateBack(),
      });
      return;
    }
    void this.load();
  },

  async onPullDownRefresh() {
    try {
      await this.load();
    } finally {
      wx.stopPullDownRefresh();
    }
  },

  async load() {
    this.setData({ loading: true });
    try {
      const data = await api.get("/admin/miniapp-identities");
      const roles = data.roles || [];
      const identities = (data.identities || []).map((identity) => ({
        ...identity,
        displayNameDraft: identity.userDisplayName || "",
        firstSeenLabel: formatTime(identity.firstSeenAt),
        lastSeenLabel: formatTime(identity.lastSeenAt),
        roleKeysDraft: identity.roleKeys || [],
        roleOptions: roles.map((role) => ({
          ...role,
          checked: (identity.roleKeys || []).includes(role.key),
        })),
      }));
      this.setData({
        configured: data.configured,
        identities,
        loading: false,
        roles,
      });
    } catch (error) {
      this.setData({ loading: false });
      wx.showToast({
        title: error.message || "读取失败",
        icon: "none",
        duration: 3000,
      });
    }
  },

  onNameInput(event) {
    const identityId = event.currentTarget.dataset.id;
    const identities = this.data.identities.map((identity) =>
      identity.id === identityId
        ? { ...identity, displayNameDraft: event.detail.value }
        : identity,
    );
    this.setData({ identities });
  },

  onRolesChange(event) {
    const identityId = event.currentTarget.dataset.id;
    const roleKeysDraft = event.detail.value;
    const identities = this.data.identities.map((identity) =>
      identity.id === identityId
        ? {
            ...identity,
            roleKeysDraft,
            roleOptions: identity.roleOptions.map((role) => ({
              ...role,
              checked: roleKeysDraft.includes(role.key),
            })),
          }
        : identity,
    );
    this.setData({ identities });
  },

  async submit(identityId, unassign) {
    if (this.data.savingId) return;
    const identity = this.data.identities.find(
      (item) => item.id === identityId,
    );
    if (!identity) return;
    const displayName = unassign ? null : identity.displayNameDraft.trim();
    const roleKeys = unassign ? [] : identity.roleKeysDraft;
    if (!unassign && (!displayName || roleKeys.length === 0)) {
      wx.showToast({ title: "请填写姓名并至少选择一个角色", icon: "none" });
      return;
    }
    this.setData({ savingId: identityId });
    try {
      await api.put(
        `/admin/miniapp-identities/${encodeURIComponent(identityId)}/assignment`,
        { displayName, roleKeys },
      );
      wx.showToast({ title: unassign ? "已取消分配" : "身份已保存" });
      await this.load();
    } catch (error) {
      wx.showToast({
        title: error.message || "保存失败",
        icon: "none",
        duration: 3000,
      });
    } finally {
      this.setData({ savingId: "" });
    }
  },

  save(event) {
    void this.submit(event.currentTarget.dataset.id, false);
  },

  unassign(event) {
    const identityId = event.currentTarget.dataset.id;
    wx.showModal({
      title: "取消身份",
      content: "确定取消该微信用户的全部身份吗？其现有登录会立即失效。",
      success: (result) => {
        if (result.confirm) void this.submit(identityId, true);
      },
    });
  },
});

module.exports = { formatTime, mayManage };
