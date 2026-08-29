const { API_BASE_URL } = require("../config");
const session = require("./session");

let reportInFlight = false;

function toApiUrl(path) {
  const base = API_BASE_URL.replace(/\/+$/, "");
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

function sensitiveSafe(value, maxLength) {
  const text =
    value instanceof Error
      ? value.message
      : String(value?.errMsg || value?.message || value || "未知错误");
  return text
    .replace(
      /(authorization|cookie|password|token|secret)(["'=: ]+)[^\s&,;]+/gi,
      "$1$2[REDACTED]",
    )
    .slice(0, maxLength);
}

function currentRoute() {
  const pages = typeof getCurrentPages === "function" ? getCurrentPages() : [];
  const route = pages[pages.length - 1]?.route;
  return route ? `/${route}` : undefined;
}

function reportRuntimeError(input) {
  if (reportInFlight || typeof wx === "undefined") return;
  if (session.isDemo()) return;
  const accessToken = session.getAccessToken();
  if (!accessToken) return;
  reportInFlight = true;
  wx.request({
    url: toApiUrl("/runtime-errors"),
    method: "POST",
    data: {
      kind: input.kind,
      message: sensitiveSafe(input.message, 500),
      occurredAt: new Date().toISOString(),
      ...(input.route ? { route: sensitiveSafe(input.route, 300) } : {}),
      ...(input.stack ? { stack: sensitiveSafe(input.stack, 4000) } : {}),
    },
    header: {
      "content-type": "application/json",
      "x-client-kind": "miniapp",
      Authorization: `Bearer ${accessToken}`,
    },
    complete() {
      reportInFlight = false;
    },
  });
}

function reportNetworkFailure(path, error) {
  reportRuntimeError({
    kind: "network_error",
    message: sensitiveSafe(error, 500),
    route: path.split("?", 1)[0],
    stack: error instanceof Error ? error.stack : undefined,
  });
}

module.exports = {
  currentRoute,
  reportNetworkFailure,
  reportRuntimeError,
  sensitiveSafe,
};
