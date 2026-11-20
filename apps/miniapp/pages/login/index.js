const api = require("../../services/api");
const {
  tokenFromLaunchOptions,
  tokenFromValue,
} = require("../../services/invitation");
const session = require("../../services/session");
const { versionLabel } = require("../../services/version");

function wxLoginCode() {
  return new Promise((resolve, reject) => {
    wx.login({
      success(result) {
        if (result.code) {
          resolve(result.code);
          return;
        }
        reject(new Error("微信未返回登录凭证，请重新进入小程序。"));
      },
      fail(error) {
        reject(new Error(error.errMsg || "微信身份读取失败。"));
      },
    });
  });
}

Page({
  data: {
    awaitingAssignment: false,
    bindingCode: "",
    invitationToken: "",
    invitationDraft: "",
    submitting: false,
    error: "",
  },

  onLoad(options) {
    this.setData({ appVersion: versionLabel() });
    const invitationToken = tokenFromLaunchOptions(options);
    if (invitationToken) {
      this.setData({ invitationDraft: invitationToken, invitationToken });
    }
    const token = session.getAccessToken();
    const user = session.getUser();
    if (token && user) {
      wx.switchTab({ url: "/pages/tasks/index" });
      return;
    }
    if (token || user) session.clear();
    this.authenticate();
  },

  onInvitationInput(event) {
    this.setData({ invitationDraft: event.detail.value });
  },

  applyInvitation() {
    const invitationToken = tokenFromValue(this.data.invitationDraft);
    if (!invitationToken) {
      this.setData({ error: "邀请链接或邀请码格式无效。" });
      return;
    }
    this.setData({ invitationToken, error: "" });
    this.authenticate();
  },

  scanInvitation() {
    if (this.data.submitting) return;
    wx.scanCode({
      scanType: ["qrCode"],
      success: (result) => {
        const invitationToken = tokenFromValue(result.path || result.result);
        if (!invitationToken) {
          wx.showToast({ title: "未识别到有效邀请", icon: "none" });
          return;
        }
        this.setData({ invitationToken, error: "" });
        this.authenticate();
      },
      fail: (error) => {
        if (!String(error.errMsg || "").includes("cancel")) {
          this.setData({ error: error.errMsg || "邀请二维码扫描失败。" });
        }
      },
    });
  },

  async authenticate() {
    if (this.data.submitting) return;
    this.setData({ submitting: true, error: "" });
    try {
      const code = await wxLoginCode();
      const result = await api.wechatLogin(
        code,
        this.data.invitationToken || undefined,
      );
      if (result.status === "unassigned") {
        this.setData({
          awaitingAssignment: true,
          bindingCode: result.bindingCode,
        });
        return;
      }
      if (result.status !== "authenticated" || !result.accessToken) {
        throw new Error("服务器返回了无法识别的身份状态。");
      }
      session.save(result);
      getApp().globalData.user = result.user;
      wx.switchTab({ url: "/pages/tasks/index" });
    } catch (error) {
      this.setData({
        error: error.message || "身份识别失败，请稍后重试。",
        ...(error.code === "MINIAPP_INVITATION_INVALID"
          ? { awaitingAssignment: true, bindingCode: "", invitationToken: "" }
          : {}),
      });
    } finally {
      this.setData({ submitting: false });
    }
  },
});
