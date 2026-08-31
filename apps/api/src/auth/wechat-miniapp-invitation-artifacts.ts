import { Buffer } from "node:buffer";
import { z } from "zod";

const tokenSchema = z.object({
  access_token: z.string().min(1).optional(),
  expires_in: z.number().int().positive().optional(),
  errcode: z.number().int().optional(),
  errmsg: z.string().optional(),
});
const linkSchema = z.object({
  url_link: z.string().url().optional(),
  errcode: z.number().int().optional(),
  errmsg: z.string().optional(),
});

export interface WechatMiniappInvitationArtifacts {
  miniProgramCodeDataUrl: string | null;
  urlLink: string | null;
  warnings: string[];
}

export interface WechatMiniappInvitationArtifactProvider {
  createArtifacts(input: {
    token: string;
  }): Promise<WechatMiniappInvitationArtifacts>;
}

class WechatArtifactError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WechatArtifactError";
  }
}

function apiError(
  value: { errmsg?: string | undefined },
  fallback: string,
): WechatArtifactError {
  return new WechatArtifactError(
    value.errmsg ? `${fallback}：${value.errmsg}` : fallback,
  );
}

export function createWechatMiniappInvitationArtifactProvider(input: {
  appId: string;
  appSecret: string;
  envVersion?: "develop" | "trial" | "release";
  fetchImpl?: typeof fetch;
}): WechatMiniappInvitationArtifactProvider {
  const fetchImpl = input.fetchImpl ?? fetch;
  const envVersion = input.envVersion ?? "release";
  let cachedToken: { value: string; expiresAt: number } | null = null;

  async function accessToken(): Promise<string> {
    const now = Date.now();
    if (cachedToken && cachedToken.expiresAt > now + 60_000) {
      return cachedToken.value;
    }
    const query = new URLSearchParams({
      grant_type: "client_credential",
      appid: input.appId,
      secret: input.appSecret,
    });
    let response: Response;
    try {
      response = await fetchImpl(
        `https://api.weixin.qq.com/cgi-bin/token?${query.toString()}`,
        { signal: AbortSignal.timeout(8_000) },
      );
    } catch {
      throw new WechatArtifactError("微信邀请凭证服务暂时不可用");
    }
    if (!response.ok) {
      throw new WechatArtifactError("微信邀请凭证服务暂时不可用");
    }
    const parsed = tokenSchema.safeParse(
      await response.json().catch(() => null),
    );
    if (!parsed.success) {
      throw new WechatArtifactError("微信邀请凭证响应格式无效");
    }
    if (parsed.data.errcode && parsed.data.errcode !== 0) {
      throw apiError(parsed.data, "微信邀请凭证申请失败");
    }
    if (!parsed.data.access_token || !parsed.data.expires_in) {
      throw new WechatArtifactError("微信邀请凭证响应缺少必要字段");
    }
    cachedToken = {
      value: parsed.data.access_token,
      expiresAt: now + parsed.data.expires_in * 1_000,
    };
    return cachedToken.value;
  }

  async function generateUrlLink(
    token: string,
    accessTokenValue: string,
  ): Promise<string> {
    let response: Response;
    try {
      response = await fetchImpl(
        `https://api.weixin.qq.com/wxa/generate_urllink?access_token=${encodeURIComponent(accessTokenValue)}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            path: "pages/login/index",
            query: new URLSearchParams({ invite: token }).toString(),
            env_version: envVersion,
            expire_type: 1,
            expire_interval: 30,
          }),
          signal: AbortSignal.timeout(10_000),
        },
      );
    } catch {
      throw new WechatArtifactError("微信邀请链接服务暂时不可用");
    }
    const parsed = linkSchema.safeParse(
      response.ok ? await response.json().catch(() => null) : null,
    );
    if (!parsed.success) {
      throw new WechatArtifactError("微信邀请链接响应格式无效");
    }
    if (parsed.data.errcode && parsed.data.errcode !== 0) {
      throw apiError(parsed.data, "微信邀请链接生成失败");
    }
    if (!parsed.data.url_link) {
      throw new WechatArtifactError("微信邀请链接响应缺少链接");
    }
    return parsed.data.url_link;
  }

  async function generateMiniProgramCode(
    token: string,
    accessTokenValue: string,
  ): Promise<string> {
    let response: Response;
    try {
      response = await fetchImpl(
        `https://api.weixin.qq.com/wxa/getwxacodeunlimit?access_token=${encodeURIComponent(accessTokenValue)}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            scene: `invite=${token}`,
            page: "pages/login/index",
            check_path: false,
            env_version: envVersion,
            width: 430,
          }),
          signal: AbortSignal.timeout(12_000),
        },
      );
    } catch {
      throw new WechatArtifactError("微信邀请二维码服务暂时不可用");
    }
    if (!response.ok) {
      throw new WechatArtifactError("微信邀请二维码服务暂时不可用");
    }
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const parsed = tokenSchema.safeParse(
        await response.json().catch(() => null),
      );
      throw parsed.success
        ? apiError(parsed.data, "微信邀请二维码生成失败")
        : new WechatArtifactError("微信邀请二维码响应格式无效");
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length === 0 || bytes.length > 1024 * 1024) {
      throw new WechatArtifactError("微信邀请二维码图片大小无效");
    }
    const declaredMediaType = contentType.split(";", 1)[0]?.toLowerCase();
    const mediaType = ["image/jpeg", "image/png"].includes(
      declaredMediaType ?? "",
    )
      ? declaredMediaType
      : "image/png";
    return `data:${mediaType};base64,${bytes.toString("base64")}`;
  }

  return {
    async createArtifacts({ token }) {
      let tokenValue: string;
      try {
        tokenValue = await accessToken();
      } catch (error) {
        return {
          miniProgramCodeDataUrl: null,
          urlLink: null,
          warnings: [
            error instanceof Error ? error.message : "微信邀请服务暂时不可用",
          ],
        };
      }
      const [link, code] = await Promise.allSettled([
        generateUrlLink(token, tokenValue),
        generateMiniProgramCode(token, tokenValue),
      ]);
      const warnings = [link, code]
        .filter((result) => result.status === "rejected")
        .map((result) =>
          result.status === "rejected" && result.reason instanceof Error
            ? result.reason.message
            : "微信邀请材料生成失败",
        );
      return {
        miniProgramCodeDataUrl: code.status === "fulfilled" ? code.value : null,
        urlLink: link.status === "fulfilled" ? link.value : null,
        warnings,
      };
    },
  };
}
