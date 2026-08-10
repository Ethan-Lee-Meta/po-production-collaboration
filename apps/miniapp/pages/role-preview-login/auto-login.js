function localRolePreviewCredentials(localConfig = {}) {
  const username = String(localConfig.ROLE_PREVIEW_ADMIN_USERNAME || "").trim();
  const password = String(localConfig.ROLE_PREVIEW_ADMIN_PASSWORD || "");
  if (!username || !password) return null;
  return { username, password };
}

module.exports = { localRolePreviewCredentials };
