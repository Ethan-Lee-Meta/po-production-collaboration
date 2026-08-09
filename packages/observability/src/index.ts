export const LOGGER_REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  "req.body.password",
  "req.body.currentPassword",
  "req.body.newPassword",
  "req.body.token",
  "res.headers.set-cookie",
  "password",
  "currentPassword",
  "newPassword",
  "temporaryPassword",
  "token",
] as const;

export interface RequestLogContext {
  requestId: string;
  actorId?: string;
  customerId?: string;
  purchaseOrderId?: string;
}

export function compactLogContext(
  context: RequestLogContext,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(context).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
}
