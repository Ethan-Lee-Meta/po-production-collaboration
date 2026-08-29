const ACCESS_TOKEN_KEY = "po_flow_access_token";
const USER_KEY = "po_flow_user";
const ROLE_PREVIEW_KEY = "po_flow_role_preview";
const ROLE_PREVIEW_ADMIN_KEY = "po_flow_role_preview_admin";

function getAccessToken() {
  return wx.getStorageSync(ACCESS_TOKEN_KEY) || "";
}

function getUser() {
  return wx.getStorageSync(USER_KEY) || null;
}

function isDemo() {
  return Boolean(getUser()?.demo);
}

function getRolePreview() {
  return wx.getStorageSync(ROLE_PREVIEW_KEY) || null;
}

function getRolePreviewAdminSession() {
  return wx.getStorageSync(ROLE_PREVIEW_ADMIN_KEY) || null;
}

function save(authSession) {
  wx.setStorageSync(ACCESS_TOKEN_KEY, authSession.accessToken);
  wx.setStorageSync(USER_KEY, authSession.user);
}

function saveRolePreview(preview) {
  wx.setStorageSync(ROLE_PREVIEW_KEY, preview);
}

function saveRolePreviewAdminSession(authSession) {
  wx.setStorageSync(ROLE_PREVIEW_ADMIN_KEY, authSession);
}

function restoreRolePreviewAdminSession() {
  const adminSession = getRolePreviewAdminSession();
  if (!adminSession?.accessToken || !adminSession?.user) return false;
  save(adminSession);
  clearRolePreview();
  return true;
}

function clearRolePreview() {
  wx.removeStorageSync(ROLE_PREVIEW_KEY);
  wx.removeStorageSync(ROLE_PREVIEW_ADMIN_KEY);
}

function clear() {
  wx.removeStorageSync(ACCESS_TOKEN_KEY);
  wx.removeStorageSync(USER_KEY);
  clearRolePreview();
}

module.exports = {
  clear,
  clearRolePreview,
  getAccessToken,
  getRolePreview,
  getRolePreviewAdminSession,
  getUser,
  isDemo,
  restoreRolePreviewAdminSession,
  save,
  saveRolePreview,
  saveRolePreviewAdminSession,
};
