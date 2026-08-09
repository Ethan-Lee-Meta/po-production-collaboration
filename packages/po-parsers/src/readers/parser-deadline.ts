import type { ParserFile } from "../contracts.js";

export const PARSER_DEADLINE_MILLISECONDS = 30_000;

export class ParserCancelledError extends Error {
  constructor() {
    super("Parser operation was cancelled or exceeded its deadline.");
    this.name = "ParserCancelledError";
  }
}

export function parserDeadline(): number {
  return Date.now() + PARSER_DEADLINE_MILLISECONDS;
}

export function assertParserActive(file: ParserFile, deadline: number): void {
  if (file.signal?.aborted || Date.now() >= deadline) {
    throw new ParserCancelledError();
  }
}

export async function withinParserDeadline<T>(
  operation: Promise<T>,
  file: ParserFile,
  deadline: number,
  onCancel?: () => void,
): Promise<T> {
  assertParserActive(file, deadline);
  const remaining = Math.max(1, deadline - Date.now());
  let timeout: NodeJS.Timeout | undefined;
  let abortHandler: (() => void) | undefined;
  const cancelled = new Promise<never>((_resolve, reject) => {
    const cancel = () => {
      onCancel?.();
      reject(new ParserCancelledError());
    };
    timeout = setTimeout(cancel, remaining);
    timeout.unref();
    abortHandler = cancel;
    file.signal?.addEventListener("abort", cancel, { once: true });
  });
  try {
    return await Promise.race([operation, cancelled]);
  } finally {
    if (timeout) clearTimeout(timeout);
    if (abortHandler) file.signal?.removeEventListener("abort", abortHandler);
  }
}
