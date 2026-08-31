import { describe, expect, it, vi } from "vitest";

import { createWechatMiniappInvitationArtifactProvider } from "./wechat-miniapp-invitation-artifacts.js";

const token = "AbCdEfGhIjKlMnOpQrStUvWx";

describe("WeChat miniapp invitation artifacts", () => {
  it("generates an official URL Link and unlimited mini program code", async () => {
    const fetchImpl = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/cgi-bin/token")) {
          return Response.json({
            access_token: "access-token",
            expires_in: 7200,
          });
        }
        if (url.includes("/wxa/generate_urllink")) {
          expect(JSON.parse(String(init?.body))).toMatchObject({
            env_version: "trial",
            is_expire: false,
            path: "pages/login/index",
            query: `invite=${token}`,
          });
          return Response.json({
            errcode: 0,
            url_link: "https://wxaurl.cn/example",
          });
        }
        if (url.includes("/wxa/getwxacodeunlimit")) {
          expect(JSON.parse(String(init?.body))).toMatchObject({
            env_version: "trial",
            page: "pages/login/index",
            scene: `invite=${token}`,
          });
          return new Response(new Uint8Array([137, 80, 78, 71]), {
            headers: { "content-type": "image/png" },
          });
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
    ) as typeof fetch;
    const provider = createWechatMiniappInvitationArtifactProvider({
      appId: "wx0123456789abcdef",
      appSecret: "test-secret",
      envVersion: "trial",
      fetchImpl,
    });

    await expect(provider.createArtifacts({ token })).resolves.toEqual({
      miniProgramCodeDataUrl: "data:image/png;base64,iVBORw==",
      urlLink: "https://wxaurl.cn/example",
      warnings: [],
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("returns a warning and keeps the invitation usable when WeChat is unavailable", async () => {
    const provider = createWechatMiniappInvitationArtifactProvider({
      appId: "wx0123456789abcdef",
      appSecret: "test-secret",
      fetchImpl: vi.fn(
        async () => new Response(null, { status: 503 }),
      ) as typeof fetch,
    });

    await expect(provider.createArtifacts({ token })).resolves.toEqual({
      miniProgramCodeDataUrl: null,
      urlLink: null,
      warnings: ["微信邀请凭证服务暂时不可用"],
    });
  });
});
