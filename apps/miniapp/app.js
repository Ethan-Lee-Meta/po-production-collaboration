const runtimeErrors = require("./services/runtime-error-reporter");

App({
  globalData: {
    user: null,
  },
  onError(error) {
    runtimeErrors.reportRuntimeError({
      kind: "runtime_error",
      message: error,
      route: runtimeErrors.currentRoute(),
      stack: error,
    });
  },
  onUnhandledRejection(event) {
    runtimeErrors.reportRuntimeError({
      kind: "unhandled_rejection",
      message: event?.reason,
      route: runtimeErrors.currentRoute(),
      stack: event?.reason instanceof Error ? event.reason.stack : undefined,
    });
  },
});
