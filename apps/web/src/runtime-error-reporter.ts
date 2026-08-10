export interface RuntimeErrorReport {
  kind: "network_error" | "runtime_error" | "unhandled_rejection";
  message: string;
  occurredAt?: string | undefined;
  release?: string | undefined;
  route?: string | undefined;
  stack?: string | undefined;
}

let reportInFlight = false;

function csrfToken(): string | null {
  const names = ["__Host-po_csrf", "po_csrf"];
  for (const name of names) {
    const prefix = `${encodeURIComponent(name)}=`;
    const item = document.cookie
      .split("; ")
      .find((value) => value.startsWith(prefix));
    if (item) return decodeURIComponent(item.slice(prefix.length));
  }
  return null;
}

export function sanitizeRuntimeError(
  value: unknown,
  maxLength: number,
): string {
  const text =
    value instanceof Error ? value.message : String(value ?? "未知错误");
  return text
    .replace(
      /(authorization|cookie|password|token|secret)(["'=: ]+)[^\s&,;]+/gi,
      "$1$2[REDACTED]",
    )
    .slice(0, maxLength);
}

export async function reportRuntimeError(
  report: RuntimeErrorReport,
): Promise<void> {
  if (reportInFlight) return;
  reportInFlight = true;
  try {
    const headers = new Headers({
      accept: "application/json",
      "content-type": "application/json",
      "x-client-kind": "web",
    });
    const csrf = csrfToken();
    if (csrf) headers.set("x-csrf-token", csrf);
    await fetch("/api/v1/runtime-errors", {
      body: JSON.stringify({
        kind: report.kind,
        message: sanitizeRuntimeError(report.message, 500),
        occurredAt: report.occurredAt ?? new Date().toISOString(),
        ...(report.release
          ? { release: sanitizeRuntimeError(report.release, 100) }
          : {}),
        ...(report.route
          ? { route: sanitizeRuntimeError(report.route, 300) }
          : {}),
        ...(report.stack
          ? { stack: sanitizeRuntimeError(report.stack, 4_000) }
          : {}),
      }),
      credentials: "same-origin",
      headers,
      method: "POST",
    });
  } catch {
    // Fault reporting is best-effort and must never hide the original error.
  } finally {
    reportInFlight = false;
  }
}

export function reportNetworkFailure(path: string, error: unknown): void {
  void reportRuntimeError({
    kind: "network_error",
    message: sanitizeRuntimeError(error, 500),
    route: path.split("?", 1)[0],
    stack: error instanceof Error ? error.stack : undefined,
  });
}

export function installRuntimeErrorReporting(target: Window): () => void {
  const onError = (event: ErrorEvent): void => {
    void reportRuntimeError({
      kind: "runtime_error",
      message: event.message || "网页运行异常",
      route: `${target.location.pathname}${target.location.hash}`,
      stack: event.error instanceof Error ? event.error.stack : undefined,
    });
  };
  const onUnhandledRejection = (event: PromiseRejectionEvent): void => {
    void reportRuntimeError({
      kind: "unhandled_rejection",
      message: sanitizeRuntimeError(event.reason, 500),
      route: `${target.location.pathname}${target.location.hash}`,
      stack: event.reason instanceof Error ? event.reason.stack : undefined,
    });
  };
  target.addEventListener("error", onError);
  target.addEventListener("unhandledrejection", onUnhandledRejection);
  return () => {
    target.removeEventListener("error", onError);
    target.removeEventListener("unhandledrejection", onUnhandledRejection);
  };
}
