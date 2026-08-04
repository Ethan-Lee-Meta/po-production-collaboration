const { API_BASE_URL } = require("../config");
const session = require("./session");

function request(path, options = {}) {
  const token = options.accessToken || session.getAccessToken();
  return new Promise((resolve, reject) => {
    wx.request({
      url: `${API_BASE_URL}${path}`,
      method: options.method || "GET",
      data: options.data,
      header: {
        "content-type": "application/json",
        "x-client-kind": "miniapp",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      success(response) {
        if (response.statusCode >= 200 && response.statusCode < 300) {
          resolve(response.data);
          return;
        }
        if (response.statusCode === 401 && path !== "/auth/miniapp/login") {
          session.clear();
          wx.reLaunch({ url: "/pages/login/index" });
        }
        const error = new Error(
          response.data?.detail || "请求失败，请稍后重试",
        );
        error.code = response.data?.code;
        error.statusCode = response.statusCode;
        reject(error);
      },
      fail(error) {
        reject(new Error(error.errMsg || "网络连接失败"));
      },
    });
  });
}

module.exports = {
  get(path) {
    return request(path);
  },
  login(credentials) {
    return request("/auth/miniapp/login", {
      method: "POST",
      data: credentials,
    });
  },
  testIdentities(accessToken) {
    return request("/auth/miniapp/test-identities", { accessToken });
  },
  startTestSession(userId, accessToken) {
    return request("/auth/miniapp/test-session", {
      method: "POST",
      data: { userId },
      accessToken,
    });
  },
  patch(path, data) {
    return request(path, { method: "PATCH", data });
  },
  post(path, data) {
    return request(path, { method: "POST", data });
  },
  put(path, data) {
    return request(path, { method: "PUT", data });
  },
};
