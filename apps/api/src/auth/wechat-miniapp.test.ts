import { describe, expect, it } from "vitest";

import {
  createWechatMiniappCodeExchange,
  WechatMiniappExchangeError,
} from "./wechat-miniapp.js";

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("WeChat miniapp code exchange", () => {
  it("returns only the openid from a successful jscode2session response", async () => {
    let callCount = 0;
    let requestedUrl = "";
    const fetchImpl: typeof fetch = async (input) => {
      callCount += 1;
      requestedUrl = String(input);
      return jsonResponse({
        openid: "openid-123",
        session_key: "must-not-leave-exchange-layer",
        unionid: "union-123",
      });
    };
    const exchange = createWechatMiniappCodeExchange({
      appId: "wx0123456789abcdef",
      appSecret: "server-secret",
      fetchImpl,
    });

    await expect(exchange.exchange("one-time-code")).resolves.toEqual({
      openid: "openid-123",
    });
    expect(callCount).toBe(1);
    const requestUrl = new URL(requestedUrl);
    expect(requestUrl.origin).toBe("https://api.weixin.qq.com");
    expect(requestUrl.pathname).toBe("/sns/jscode2session");
    expect(requestUrl.searchParams.get("appid")).toBe("wx0123456789abcdef");
    expect(requestUrl.searchParams.get("js_code")).toBe("one-time-code");
    expect(requestUrl.searchParams.get("secret")).toBe("server-secret");
  });

  it("preserves WeChat error codes without exposing response secrets", async () => {
    const exchange = createWechatMiniappCodeExchange({
      appId: "wx0123456789abcdef",
      appSecret: "server-secret",
      fetchImpl: (async () =>
        jsonResponse({
          errcode: 40029,
          errmsg: "invalid code",
        })) as typeof fetch,
    });

    await expect(exchange.exchange("invalid-code")).rejects.toMatchObject({
      name: "WechatMiniappExchangeError",
      errcode: 40029,
    });
  });

  it("maps transport failures to a stable exchange error", async () => {
    const exchange = createWechatMiniappCodeExchange({
      appId: "wx0123456789abcdef",
      appSecret: "server-secret",
      fetchImpl: (async () => {
        throw new Error("network details");
      }) as typeof fetch,
    });

    await expect(exchange.exchange("code")).rejects.toBeInstanceOf(
      WechatMiniappExchangeError,
    );
  });
});
