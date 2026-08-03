const api = require("../../services/api");
const session = require("../../services/session");

Page({
  data: {
    username: "",
    password: "",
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
      const authSession = await api.login({
        username,
        password: this.data.password,
      });
      session.save(authSession);
      getApp().globalData.user = authSession.user;
      wx.switchTab({ url: "/pages/tasks/index" });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ submitting: false });
    }
  },
});
