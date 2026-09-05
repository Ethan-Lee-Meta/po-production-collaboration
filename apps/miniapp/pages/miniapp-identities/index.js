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

const roleDisplayNames = {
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

function displayRoleName(role) {
  return roleDisplayNames[role.key] || role.name || role.key;
}

function invitationStatus(invitation) {
  if (invitation.claimedAt) {
    return { active: false, label: "已领取" };
  }
  if (invitation.revokedAt) {
    return { active: false, label: "已撤销" };
  }
  return { active: true, label: "待领取" };
}

function invitationView(invitation, roles) {
  const status = invitationStatus(invitation);
  const names = new Map(roles.map((role) => [role.key, displayRoleName(role)]));
  return {
    ...invitation,
    active: status.active,
    createdLabel: formatTime(invitation.createdAt),
    roleLabel: (invitation.roleKeys || [])
      .map((key) => names.get(key) || key)
      .join(" / "),
    statusLabel: status.label,
  };
}

function invitationResultView(result, roles) {
  const roleKeys = result.invitation?.roleKeys || [];
  const primaryLink = result.urlLink || result.fallbackUrl;
  return {
    ...result,
    hasCode: Boolean(result.miniProgramCodeDataUrl),
    hasDistinctFallback: Boolean(
      result.fallbackUrl && result.fallbackUrl !== primaryLink,
    ),
    primaryLink,
    roleLabel: roleKeys
      .map((key) => {
        const role = roles.find((item) => item.key === key);
        return role ? displayRoleName(role) : key;
      })
      .join(" / "),
    warningText: (result.warnings || []).join("；"),
  };
}

function saveBase64Image(dataUri) {
  return new Promise((resolve, reject) => {
    const match = String(dataUri || "").match(
      /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/,
    );
    if (!match) {
      reject(new Error("邀请二维码图片格式无效。"));
      return;
    }
    const extension = match[1] === "jpeg" ? "jpg" : "png";
    const filePath = `${wx.env.USER_DATA_PATH}/invitation-${Date.now()}.${extension}`;
    const fileSystem = wx.getFileSystemManager();
    const cleanup = () => {
      fileSystem.unlink({ filePath, fail() {} });
    };
    fileSystem.writeFile({
      filePath,
      data: match[2],
      encoding: "base64",
      success() {
        wx.saveImageToPhotosAlbum({
          filePath,
          success: resolve,
          fail: reject,
          complete: cleanup,
        });
      },
      fail: reject,
    });
  });
}

Page({
  data: {
    configured: true,
    archivingId: "",
    createdInvitation: null,
    creatingInvitation: false,
    identities: [],
    invitationDisplayName: "",
    invitationRoleKeys: [],
    invitationRoleOptions: [],
    invitations: [],
    loading: true,
    regeneratingInvitationId: "",
    revokingInvitationId: "",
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
        content: "当前微信账号没有身份授权管理权限。",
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
          name: displayRoleName(role),
          checked: (identity.roleKeys || []).includes(role.key),
        })),
      }));
      this.setData({
        configured: data.configured,
        identities,
        invitationRoleOptions: roles.map((role) => ({
          ...role,
          checked: this.data.invitationRoleKeys.includes(role.key),
          name: displayRoleName(role),
        })),
        invitations: (data.invitations || []).map((invitation) =>
          invitationView(invitation, roles),
        ),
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

  onInvitationNameInput(event) {
    this.setData({ invitationDisplayName: event.detail.value });
  },

  onInvitationRolesChange(event) {
    const invitationRoleKeys = event.detail.value;
    this.setData({
      invitationRoleKeys,
      invitationRoleOptions: this.data.invitationRoleOptions.map((role) => ({
        ...role,
        checked: invitationRoleKeys.includes(role.key),
      })),
    });
  },

  async createInvitation() {
    if (this.data.creatingInvitation) return;
    const displayName = this.data.invitationDisplayName.trim();
    const roleKeys = this.data.invitationRoleKeys;
    if (!displayName || roleKeys.length === 0) {
      wx.showToast({ title: "请填写称呼并至少选择一项权限", icon: "none" });
      return;
    }
    this.setData({ creatingInvitation: true });
    try {
      const result = await api.post("/admin/miniapp-identities/invitations", {
        displayName,
        roleKeys,
      });
      this.setData({
        createdInvitation: invitationResultView(result, this.data.roles),
        invitationDisplayName: "",
        invitationRoleKeys: [],
        invitationRoleOptions: this.data.invitationRoleOptions.map((role) => ({
          ...role,
          checked: false,
        })),
      });
      await this.load();
      wx.showToast({ title: "邀请已生成" });
    } catch (error) {
      wx.showToast({
        title: error.message || "邀请生成失败",
        icon: "none",
        duration: 3000,
      });
    } finally {
      this.setData({ creatingInvitation: false });
    }
  },

  copyInvitation(event) {
    const kind = event.currentTarget.dataset.kind;
    const invitation = this.data.createdInvitation;
    const value =
      kind === "fallback" ? invitation?.fallbackUrl : invitation?.primaryLink;
    if (!value) return;
    wx.setClipboardData({
      data: value,
      success: () => wx.showToast({ title: "邀请链接已复制" }),
    });
  },

  async saveInvitationCode() {
    const dataUri = this.data.createdInvitation?.miniProgramCodeDataUrl;
    if (!dataUri) {
      wx.showToast({ title: "当前没有可保存的二维码", icon: "none" });
      return;
    }
    try {
      await saveBase64Image(dataUri);
      wx.showToast({ title: "二维码已保存" });
    } catch {
      wx.showModal({
        title: "无法保存二维码",
        content: "请在系统设置中允许保存到相册后重试。",
        confirmText: "打开设置",
        success(result) {
          if (result.confirm) wx.openSetting();
        },
      });
    }
  },

  revokeInvitation(event) {
    const invitationId = event.currentTarget.dataset.id;
    if (!invitationId || this.data.revokingInvitationId) return;
    wx.showModal({
      title: "撤销邀请",
      content: "撤销后，这条尚未领取的链接和二维码将立即失效。",
      success: async (result) => {
        if (!result.confirm) return;
        this.setData({ revokingInvitationId: invitationId });
        try {
          await api.delete(
            `/admin/miniapp-identities/invitations/${encodeURIComponent(invitationId)}`,
          );
          if (this.data.createdInvitation?.invitation?.id === invitationId) {
            this.setData({ createdInvitation: null });
          }
          await this.load();
          wx.showToast({ title: "邀请已撤销" });
        } catch (error) {
          wx.showToast({
            title: error.message || "撤销失败",
            icon: "none",
            duration: 3000,
          });
        } finally {
          this.setData({ revokingInvitationId: "" });
        }
      },
    });
  },

  regenerateInvitation(event) {
    const invitationId = event.currentTarget.dataset.id;
    if (!invitationId || this.data.regeneratingInvitationId) return;
    wx.showModal({
      title: "重新生成邀请",
      content: "重新生成后，之前的邀请链接和二维码会立即失效。",
      success: async (confirmation) => {
        if (!confirmation.confirm) return;
        this.setData({ regeneratingInvitationId: invitationId });
        try {
          const result = await api.post(
            `/admin/miniapp-identities/invitations/${encodeURIComponent(invitationId)}/regenerate`,
          );
          this.setData({
            createdInvitation: invitationResultView(result, this.data.roles),
          });
          await this.load();
          wx.showToast({ title: "新链接已生成" });
        } catch (error) {
          wx.showToast({
            title: error.message || "重新生成失败",
            icon: "none",
            duration: 3000,
          });
        } finally {
          this.setData({ regeneratingInvitationId: "" });
        }
      },
    });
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
      wx.showToast({ title: "请填写称呼并至少选择一项权限", icon: "none" });
      return;
    }
    this.setData({ savingId: identityId });
    try {
      await api.put(
        `/admin/miniapp-identities/${encodeURIComponent(identityId)}/assignment`,
        { displayName, roleKeys },
      );
      wx.showToast({ title: unassign ? "已取消授权" : "授权已保存" });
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
      title: "取消授权",
      content: "确定取消该微信用户的全部权限吗？其现有登录会立即失效。",
      success: (result) => {
        if (result.confirm) void this.submit(identityId, true);
      },
    });
  },

  archiveIdentity(event) {
    const identityId = event.currentTarget.dataset.id;
    if (!identityId || this.data.archivingId) return;
    wx.showModal({
      title: "移除待分配身份",
      content: "移除后该身份不再显示；这个微信再次打开小程序时会重新出现。",
      success: async (confirmation) => {
        if (!confirmation.confirm) return;
        this.setData({ archivingId: identityId });
        try {
          await api.delete(
            `/admin/miniapp-identities/${encodeURIComponent(identityId)}`,
          );
          await this.load();
          wx.showToast({ title: "已从列表移除" });
        } catch (error) {
          wx.showToast({
            title: error.message || "移除失败",
            icon: "none",
            duration: 3000,
          });
        } finally {
          this.setData({ archivingId: "" });
        }
      },
    });
  },
});

module.exports = {
  displayRoleName,
  formatTime,
  invitationStatus,
  invitationResultView,
  invitationView,
  mayManage,
};
