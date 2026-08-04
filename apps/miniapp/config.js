let localConfig = {};
try {
  localConfig = require("./config.local");
} catch {
  // The committed endpoint keeps development tools usable before HTTPS setup.
}

module.exports = {
  API_BASE_URL: localConfig.API_BASE_URL || "http://47.120.61.170/api/v1",
  ROLE_PREVIEW_ENABLED: localConfig.ROLE_PREVIEW_ENABLED === true,
};
