let localConfig = {};
try {
  localConfig = require("./config.local");
} catch {
  // A developer must opt in to any non-loopback server via config.local.js.
}

module.exports = {
  API_BASE_URL: localConfig.API_BASE_URL || "http://127.0.0.1:8080/api/v1",
  ROLE_PREVIEW_ENABLED: localConfig.ROLE_PREVIEW_ENABLED === true,
  BUILD_VERSION: localConfig.BUILD_VERSION || "",
};
