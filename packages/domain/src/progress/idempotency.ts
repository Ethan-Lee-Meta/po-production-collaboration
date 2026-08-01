export interface StoredIdempotentResult<TResult> {
  requestHash: string;
  result: TResult;
}

export type IdempotencyDecision<TResult> =
  | { action: "EXECUTE" }
  | { action: "REPLAY"; result: TResult }
  | { action: "CONFLICT" };

export function evaluateIdempotency<TResult>(
  stored: StoredIdempotentResult<TResult> | null,
  requestHash: string,
): IdempotencyDecision<TResult> {
  if (stored === null) {
    return { action: "EXECUTE" };
  }

  if (stored.requestHash === requestHash) {
    return { action: "REPLAY", result: stored.result };
  }

  return { action: "CONFLICT" };
}
