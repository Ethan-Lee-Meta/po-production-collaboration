import type { AuthSession } from "./types.js";

export interface PasswordCredentials {
  password: string;
  rememberMe: boolean;
  username: string;
}

export type SessionRestoreResult =
  | { kind: "authenticated"; session: AuthSession }
  | { kind: "unauthenticated" }
  | { error: unknown; kind: "error" };

export function createPasswordSession(
  login: (
    username: string,
    password: string,
    rememberMe: boolean,
  ) => Promise<AuthSession>,
  credentials: PasswordCredentials,
): Promise<AuthSession> {
  return login(
    credentials.username,
    credentials.password,
    credentials.rememberMe,
  );
}

export async function restoreSession(
  load: () => Promise<AuthSession>,
  isUnauthenticated: (error: unknown) => boolean,
): Promise<SessionRestoreResult> {
  try {
    return { kind: "authenticated", session: await load() };
  } catch (error) {
    return isUnauthenticated(error)
      ? { kind: "unauthenticated" }
      : { error, kind: "error" };
  }
}

export async function closeSession(
  logout: () => Promise<unknown>,
): Promise<void> {
  await logout();
}
