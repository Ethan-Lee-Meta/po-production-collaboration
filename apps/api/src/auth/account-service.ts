import { randomBytes } from "node:crypto";

import { type AccountUser, roleKeySchema } from "@po-flow/contracts";
import {
  type IdentityRepository,
  LastActiveAdministratorError,
} from "@po-flow/database";

import { ApplicationError } from "../plugins/error-handler.js";
import { hashPassword, verifyPassword } from "./password.js";
import type { RequestMetadata } from "./service.js";

function publicAccount(
  record: Awaited<ReturnType<IdentityRepository["listUsers"]>>[number],
): AccountUser {
  return {
    id: record.id,
    username: record.username,
    displayName: record.displayName,
    state: record.state,
    mustChangePassword: record.mustChangePassword,
    passwordChangedAt: record.passwordChangedAt?.toISOString() ?? null,
    roles: record.roleKeys.flatMap((role) => {
      const parsed = roleKeySchema.safeParse(role);
      return parsed.success ? [parsed.data] : [];
    }),
    activeSessionCount: record.activeSessionCount,
  };
}

function notFound(): ApplicationError {
  return new ApplicationError({
    code: "NOT_FOUND",
    message: "账号不存在。",
    statusCode: 404,
  });
}

export class AccountService {
  constructor(private readonly repository: IdentityRepository) {}

  async listUsers(): Promise<AccountUser[]> {
    return (await this.repository.listUsers()).map(publicAccount);
  }

  private async verifyAdministratorPassword(
    actorId: string,
    currentPassword: string,
  ): Promise<void> {
    const actor = await this.repository.findUserById(actorId);
    if (
      actor?.state !== "active" ||
      !(await verifyPassword(actor.passwordHash, currentPassword))
    ) {
      throw new ApplicationError({
        code: "INVALID_CREDENTIALS",
        message: "当前密码不正确。",
        statusCode: 401,
      });
    }
  }

  async changePassword(input: {
    currentPassword: string;
    metadata: RequestMetadata;
    newPassword: string;
    userId: string;
  }): Promise<void> {
    const account = await this.repository.findUserById(input.userId);
    if (
      account?.state !== "active" ||
      !(await verifyPassword(account.passwordHash, input.currentPassword))
    ) {
      throw new ApplicationError({
        code: "INVALID_CREDENTIALS",
        message: "当前密码不正确。",
        statusCode: 401,
      });
    }
    if (await verifyPassword(account.passwordHash, input.newPassword)) {
      throw new ApplicationError({
        code: "VALIDATION_ERROR",
        message: "新密码不能与当前密码相同。",
        statusCode: 400,
      });
    }
    const updated = await this.repository.updatePassword({
      action: "identity.password_changed",
      actorId: input.userId,
      mustChangePassword: false,
      passwordHash: await hashPassword(input.newPassword),
      reason: "用户自行修改密码",
      requestId: input.metadata.requestId,
      sourceClient: input.metadata.sourceClient,
      targetUserId: input.userId,
    });
    if (!updated) throw notFound();
  }

  async resetPassword(input: {
    actorId: string;
    currentPassword: string;
    metadata: RequestMetadata;
    reason: string;
    targetUserId: string;
  }): Promise<string> {
    await this.verifyAdministratorPassword(
      input.actorId,
      input.currentPassword,
    );
    const temporaryPassword = `Tmp9-${randomBytes(18).toString("base64url")}`;
    const updated = await this.repository.updatePassword({
      action: "identity.password_reset",
      actorId: input.actorId,
      mustChangePassword: true,
      passwordHash: await hashPassword(temporaryPassword),
      reason: input.reason,
      requestId: input.metadata.requestId,
      sourceClient: input.metadata.sourceClient,
      targetUserId: input.targetUserId,
    });
    if (!updated) throw notFound();
    return temporaryPassword;
  }

  async setUserState(input: {
    actorId: string;
    currentPassword: string;
    metadata: RequestMetadata;
    reason: string;
    state: "active" | "disabled";
    targetUserId: string;
  }): Promise<AccountUser> {
    await this.verifyAdministratorPassword(
      input.actorId,
      input.currentPassword,
    );
    try {
      const updated = await this.repository.setUserState({
        actorId: input.actorId,
        reason: input.reason,
        requestId: input.metadata.requestId,
        sourceClient: input.metadata.sourceClient,
        state: input.state,
        targetUserId: input.targetUserId,
      });
      if (!updated) throw notFound();
      return publicAccount(updated);
    } catch (error) {
      if (error instanceof LastActiveAdministratorError) {
        throw new ApplicationError({
          code: "CONFLICT",
          message: "不能停用最后一个仍启用的管理员账号。",
          statusCode: 409,
        });
      }
      throw error;
    }
  }

  async revokeSessions(input: {
    actorId: string;
    currentPassword: string;
    metadata: RequestMetadata;
    reason: string;
    targetUserId: string;
  }): Promise<void> {
    await this.verifyAdministratorPassword(
      input.actorId,
      input.currentPassword,
    );
    const found = await this.repository.revokeUserSessions({
      actorId: input.actorId,
      reason: input.reason,
      requestId: input.metadata.requestId,
      sourceClient: input.metadata.sourceClient,
      targetUserId: input.targetUserId,
    });
    if (!found) throw notFound();
  }
}
