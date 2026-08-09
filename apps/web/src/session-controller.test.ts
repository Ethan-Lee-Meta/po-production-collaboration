import { describe, expect, it, vi } from "vitest";

import { resolveSessionRoute } from "./router.js";
import {
  closeSession,
  createPasswordSession,
  restoreSession,
} from "./session-controller.js";
import type { AuthSession } from "./types.js";

const session: AuthSession = {
  expiresAt: "2026-08-10T00:00:00.000Z",
  user: {
    displayName: "管理员",
    id: "user-1",
    mustChangePassword: false,
    permissions: ["po.read"],
    roles: ["sales"],
    username: "admin",
  },
};

describe("session controller", () => {
  it("sends remembered login only when explicitly selected", async () => {
    const login = vi.fn().mockResolvedValue(session);
    await createPasswordSession(login, {
      password: "secret",
      rememberMe: true,
      username: "admin",
    });
    expect(login).toHaveBeenCalledWith("admin", "secret", true);
  });

  it("allows a failed startup restore to be retried", async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(session);
    await expect(restoreSession(load, () => false)).resolves.toMatchObject({
      kind: "error",
    });
    await expect(restoreSession(load, () => false)).resolves.toEqual({
      kind: "authenticated",
      session,
    });
  });

  it("cannot bypass forced password change through hash navigation", () => {
    expect(
      resolveSessionRoute(
        {
          ...session,
          user: { ...session.user, mustChangePassword: true },
        },
        "#admin",
      ),
    ).toEqual({ kind: "password-change" });
  });

  it("redirects inaccessible routes and closes the server session", async () => {
    expect(resolveSessionRoute(session, "#admin")).toEqual({
      kind: "route",
      redirected: true,
      route: "overview",
    });
    const logout = vi.fn().mockResolvedValue(undefined);
    await closeSession(logout);
    expect(logout).toHaveBeenCalledTimes(1);
  });
});
