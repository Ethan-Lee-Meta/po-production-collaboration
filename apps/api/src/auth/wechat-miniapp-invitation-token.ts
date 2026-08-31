import { createHash, randomBytes } from "node:crypto";

export const MINIAPP_INVITATION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{24}$/;

export function createMiniappInvitationToken(): string {
  return randomBytes(18).toString("base64url");
}

export function hashMiniappInvitationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
