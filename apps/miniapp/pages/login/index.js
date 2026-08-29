const api = require("../../services/api");
const session = require("../../services/session");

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
    demoStarting: false,
    submitting: false,
    error: "",
  },

  onLoad() {
    const token = session.getAccessToken();
    const user = session.getUser();
    if (token && user) {
      wx.switchTab({ url: "/pages/tasks/index" });
      return;
    }
    if (token || user) session.clear();
    this.authenticate();
  },

  async authenticate() {
    if (this.data.submitting) return;
    this.setData({ submitting: true, error: "" });
    try {
      const code = await wxLoginCode();
      const result = await api.wechatLogin(code);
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
      this.setData({ error: error.message || "身份识别失败，请稍后重试。" });
    } finally {
      this.setData({ submitting: false });
    }
  },

  async startDemo() {
    if (this.data.demoStarting) return;
    this.setData({ demoStarting: true, error: "" });
    try {
      const result = await api.startDemo();
      if (result.status !== "authenticated" || !result.accessToken) {
        throw new Error("服务器未能建立功能体验会话。");
      }
      session.save(result);
      getApp().globalData.user = result.user;
      wx.switchTab({ url: "/pages/tasks/index" });
    } catch (error) {
      this.setData({ error: error.message || "功能体验暂时不可用。" });
    } finally {
      this.setData({ demoStarting: false });
    }
  },
});
