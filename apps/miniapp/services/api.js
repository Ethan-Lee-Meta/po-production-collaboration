const { API_BASE_URL } = require("../config");
const session = require("./session");

function toApiUrl(path) {
  if (/^https?:\/\//i.test(path)) return path;
  const base = API_BASE_URL.replace(/\/+$/, "");
  if (path.startsWith("/api/v1/")) {
    return `${base.replace(/\/api\/v1$/, "")}${path}`;
  }
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

function authorizationHeader(accessToken) {
  return {
    "x-client-kind": "miniapp",
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
  };
}

function clearExpiredSession(path, statusCode) {
  if (
    statusCode !== 401 ||
    path === "/auth/miniapp/login" ||
    path === "/auth/miniapp/wechat"
  )
    return;
  session.clear();
  wx.reLaunch({ url: "/pages/login/index" });
}

function parseResponseData(data) {
  if (typeof data !== "string") return data;
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

function responseError(data, statusCode, fallback = "请求失败，请稍后重试") {
  const payload = parseResponseData(data);
  const error = new Error(payload?.detail || payload?.message || fallback);
  error.code = payload?.code;
  error.statusCode = statusCode;
  return error;
}

function request(path, options = {}) {
  const token = options.accessToken || session.getAccessToken();
  return new Promise((resolve, reject) => {
    wx.request({
      url: toApiUrl(path),
      method: options.method || "GET",
      data: options.data,
      header: {
        "content-type": "application/json",
        ...authorizationHeader(token),
      },
      success(response) {
        if (response.statusCode >= 200 && response.statusCode < 300) {
          resolve(response.data);
          return;
        }
        clearExpiredSession(path, response.statusCode);
        reject(responseError(response.data, response.statusCode));
      },
      fail(error) {
        reject(new Error(error.errMsg || "网络连接失败"));
      },
    });
  });
}

function uploadStyleImage(taskId, expectedVersion, filePath) {
  const token = session.getAccessToken();
  const path = `/workflow-tasks/${taskId}/style-image?expectedVersion=${encodeURIComponent(
    String(expectedVersion),
  )}`;
  return new Promise((resolve, reject) => {
    wx.uploadFile({
      url: toApiUrl(path),
      filePath,
      name: "file",
      header: authorizationHeader(token),
      success(response) {
        const payload = parseResponseData(response.data);
        if (response.statusCode >= 200 && response.statusCode < 300) {
          resolve(payload);
          return;
        }
        clearExpiredSession(path, response.statusCode);
        reject(responseError(payload, response.statusCode, "图片上传失败"));
      },
      fail(error) {
        reject(new Error(error.errMsg || "图片上传失败"));
      },
    });
  });
}

function downloadProtectedFile(contentUrl) {
  const token = session.getAccessToken();
  return new Promise((resolve, reject) => {
    wx.downloadFile({
      url: toApiUrl(contentUrl),
      header: authorizationHeader(token),
      success(response) {
        if (
          response.statusCode >= 200 &&
          response.statusCode < 300 &&
          response.tempFilePath
        ) {
          resolve(response.tempFilePath);
          return;
        }
        clearExpiredSession(contentUrl, response.statusCode);
        reject(
          responseError(response.data, response.statusCode, "款式图片读取失败"),
        );
      },
      fail(error) {
        reject(new Error(error.errMsg || "款式图片读取失败"));
      },
    });
  });
}

module.exports = {
  downloadProtectedFile,
  get(path) {
    return request(path);
  },
  login(credentials) {
    return request("/auth/miniapp/login", {
      method: "POST",
      data: credentials,
    });
  },
  wechatLogin(code) {
    return request("/auth/miniapp/wechat", {
      method: "POST",
      data: { code },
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
  startTestSession(userId, accessToken) {
    return request("/auth/miniapp/test-session", {
      method: "POST",
      data: { userId },
      accessToken,
    });
  },
  testIdentities(accessToken) {
    return request("/auth/miniapp/test-identities", { accessToken });
  },
  toApiUrl,
  uploadStyleImage,
};
