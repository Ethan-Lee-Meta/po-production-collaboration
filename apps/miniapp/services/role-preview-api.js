const api = require("./api");

module.exports = {
  login(username, password) {
    return api.request("/auth/miniapp/login", {
      method: "POST",
      data: { username, password, rememberMe: false },
      preserveSessionOnUnauthorized: true,
    });
  },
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
