const api = require("./api");

module.exports = {
  startTestSession(userId, accessToken) {
    return api.request("/auth/miniapp/test-session", {
      method: "POST",
      data: { userId },
      accessToken,
    });
  },
  testIdentities(accessToken) {
    return api.request("/auth/miniapp/test-identities", { accessToken });
  },
};
