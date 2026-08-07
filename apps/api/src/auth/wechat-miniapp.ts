import { z } from "zod";

const responseSchema = z.object({
  openid: z.string().min(1).optional(),
  session_key: z.string().min(1).optional(),
  unionid: z.string().min(1).optional(),
  errcode: z.number().int().optional(),
  errmsg: z.string().optional(),
});

export class WechatMiniappExchangeError extends Error {
  constructor(
    message: string,
    readonly errcode: number | null = null,
  ) {
    super(message);
    this.name = "WechatMiniappExchangeError";
  }
}

export interface WechatMiniappCodeExchange {
  exchange(code: string): Promise<{ openid: string }>;
}

export function createWechatMiniappCodeExchange(input: {
  appId: string;
  appSecret: string;
  fetchImpl?: typeof fetch;
}): WechatMiniappCodeExchange {
  const fetchImpl = input.fetchImpl ?? fetch;
  return {
    async exchange(code: string) {
      const query = new URLSearchParams({
        appid: input.appId,
        secret: input.appSecret,
        js_code: code,
        grant_type: "authorization_code",
      });
      let response: Response;
      try {
        response = await fetchImpl(
          `https://api.weixin.qq.com/sns/jscode2session?${query.toString()}`,
          {
            method: "GET",
            headers: { accept: "application/json" },
            signal: AbortSignal.timeout(8_000),
          },
        );
      } catch {
        throw new WechatMiniappExchangeError("微信登录服务暂时不可用。");
      }
      if (!response.ok) {
        throw new WechatMiniappExchangeError("微信登录服务暂时不可用。");
      }
      const parsed = responseSchema.safeParse(
        await response.json().catch(() => null),
      );
      if (!parsed.success) {
        throw new WechatMiniappExchangeError("微信登录响应格式无效。");
      }
      if (parsed.data.errcode && parsed.data.errcode !== 0) {
        throw new WechatMiniappExchangeError(
          parsed.data.errmsg || "微信登录凭证无效。",
          parsed.data.errcode,
        );
      }
      if (!parsed.data.openid) {
        throw new WechatMiniappExchangeError("微信登录未返回用户标识。");
      }
      return { openid: parsed.data.openid };
    },
  };
}
