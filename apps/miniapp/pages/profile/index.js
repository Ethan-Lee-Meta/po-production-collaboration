const api = require("../../services/api");
const session = require("../../services/session");

Page({
  data: { user: null, loggingOut: false },

  onShow() {
    const user = session.getUser();
    if (!user) {
      wx.reLaunch({ url: "/pages/login/index" });
      return;
    }
    this.setData({ user, initials: user.displayName.slice(0, 1) });
  },

  async logout() {
    if (this.data.loggingOut) return;
    this.setData({ loggingOut: true });
    try {
      await api.post("/auth/logout");
    } catch {
      // Local logout remains available if the session already expired.
    } finally {
      session.clear();
      getApp().globalData.user = null;
      wx.reLaunch({ url: "/pages/login/index" });
    }
  },
});
