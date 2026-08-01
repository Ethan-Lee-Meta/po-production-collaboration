const ACCESS_TOKEN_KEY = "po_flow_access_token";
const USER_KEY = "po_flow_user";

function getAccessToken() {
  return wx.getStorageSync(ACCESS_TOKEN_KEY) || "";
}

function getUser() {
  return wx.getStorageSync(USER_KEY) || null;
}

function save(authSession) {
  wx.setStorageSync(ACCESS_TOKEN_KEY, authSession.accessToken);
  wx.setStorageSync(USER_KEY, authSession.user);
}

function clear() {
  wx.removeStorageSync(ACCESS_TOKEN_KEY);
  wx.removeStorageSync(USER_KEY);
}

module.exports = { clear, getAccessToken, getUser, save };
