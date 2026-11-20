const config = require("../config");

function versionLabel() {
  let program;
  try {
    program = wx.getAccountInfoSync().miniProgram;
  } catch {
    // The locally stamped version is also available in preview and older clients.
  }
  const environment = program?.envVersion;
  const label = { develop: "开发版", trial: "体验版", release: "正式版" }[
    environment
  ];
  const version =
    (environment === "release" && program.version) || config.BUILD_VERSION;
  return [version, label].filter(Boolean).join(" · ") || "本地开发";
}

module.exports = { versionLabel };
