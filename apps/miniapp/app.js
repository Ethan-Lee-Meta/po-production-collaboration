const session = require("./services/session");

App({
  globalData: {
    user: session.getUser(),
  },

  onLaunch() {
    if (!session.getAccessToken()) {
      wx.reLaunch({ url: "/pages/login/index" });
    }
  },
});
