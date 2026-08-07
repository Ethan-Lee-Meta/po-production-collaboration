import { createHash, randomBytes } from "node:crypto";

import type { WechatMiniappIdentityRepository } from "@po-flow/database";

import { ApplicationError } from "../plugins/error-handler.js";
import type { AuthService, RequestMetadata } from "./service.js";
import {
  type WechatMiniappCodeExchange,
  WechatMiniappExchangeError,
} from "./wechat-miniapp.js";

export type WechatMiniappLoginResult =
  | {
      status: "authenticated";
      accessToken: string;
      expiresAt: string;
      user: Awaited<
        ReturnType<AuthService["startMappedMiniappSession"]>
      >["user"];
    }
  | { status: "unassigned"; bindingCode: string };

function openidHash(appId: string, openid: string): string {
  return createHash("sha256").update(`${appId}:${openid}`).digest("hex");
}

function bindingCode(): string {
  return `WX-${randomBytes(6).toString("hex").toUpperCase()}`;
}

export class WechatMiniappAuthService {
  constructor(
    private readonly appId: string,
    private readonly exchange: WechatMiniappCodeExchange,
    private readonly identities: WechatMiniappIdentityRepository,
    private readonly auth: AuthService,
  ) {}

  async login(
    code: string,
    metadata: RequestMetadata,
  ): Promise<WechatMiniappLoginResult> {
    let openid: string;
    try {
      ({ openid } = await this.exchange.exchange(code));
    } catch (error) {
      if (error instanceof WechatMiniappExchangeError) {
        const invalidCode = error.errcode === 40029;
        throw new ApplicationError({
          code: invalidCode
            ? "MINIAPP_CODE_INVALID"
            : "MINIAPP_WECHAT_UNAVAILABLE",
          message: invalidCode
            ? "微信登录凭证已失效，请重新进入小程序。"
            : "微信登录服务暂时不可用，请稍后重试。",
          statusCode: invalidCode ? 401 : 502,
        });
      }
      throw error;
    }

    const identity = await this.identities.observe({
      appId: this.appId,
      bindingCode: bindingCode(),
      openidHash: openidHash(this.appId, openid),
    });
    if (!identity.userId) {
      return { status: "unassigned", bindingCode: identity.bindingCode };
    }

    const session = await this.auth.startMappedMiniappSession(
      identity.userId,
      metadata,
    );
    return {
      status: "authenticated",
      accessToken: session.sessionToken,
      expiresAt: session.expiresAt.toISOString(),
      user: session.user,
    };
  }
}
