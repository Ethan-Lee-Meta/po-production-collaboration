import { canAccessRoute, routeFromHash } from "./domain.js";
import type { AuthSession, RouteKey } from "./types.js";

export type SessionRouteDecision =
  | { kind: "login" }
  | { kind: "password-change" }
  | { kind: "route"; redirected: boolean; route: RouteKey };

export function resolveSessionRoute(
  session: AuthSession | null,
  hash: string,
): SessionRouteDecision {
  if (!session) return { kind: "login" };
  if (session.user.mustChangePassword) return { kind: "password-change" };
  const requested = routeFromHash(hash);
  const route = canAccessRoute(requested, session.user.permissions)
    ? requested
    : "overview";
  return { kind: "route", redirected: route !== requested, route };
}
