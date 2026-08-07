interface MiniappIdentity {
  bindingCode: string;
  boundAt: string | null;
  firstSeenAt: string;
  id: string;
  lastSeenAt: string;
  userDisplayName: string | null;
  userId: string | null;
  username: string | null;
}

interface MiniappUser {
  displayName: string;
  id: string;
  roleKeys: string[];
  username: string;
}

interface MiniappIdentityAdminData {
  configured: boolean;
  identities: MiniappIdentity[];
  users: MiniappUser[];
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function csrfToken(): string | null {
  const pair = document.cookie
    .split("; ")
    .find(
      (value) =>
        value.startsWith("__Host-po_csrf=") || value.startsWith("po_csrf="),
    );
  return pair ? decodeURIComponent(pair.slice(pair.indexOf("=") + 1)) : null;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  headers.set("x-client-kind", "web");
  if (init.body !== undefined) headers.set("content-type", "application/json");
  const csrf = csrfToken();
  if (
    csrf &&
    !["GET", "HEAD", "OPTIONS"].includes(
      (init.method ?? "GET").toUpperCase(),
    )
  ) {
    headers.set("x-csrf-token", csrf);
  }
  const response = await fetch(`/api/v1${path}`, {
    ...init,
    credentials: "same-origin",
    headers,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload?.detail ?? payload?.message ?? "请求失败，请稍后重试。";
    throw new Error(message);
  }
  return payload as T;
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? value
    : new Intl.DateTimeFormat("zh-CN", {
        dateStyle: "short",
        timeStyle: "short",
      }).format(date);
}

function userOptions(users: MiniappUser[], selected: string | null): string {
  return [
    '<option value="">未分配</option>',
    ...users.map(
      (user) =>
        `<option value="${escapeHtml(user.id)}" ${user.id === selected ? "selected" : ""}>${escapeHtml(user.displayName)}（${escapeHtml(user.username)} · ${escapeHtml(user.roleKeys.join(" / ") || "无角色")}）</option>`,
    ),
  ].join("");
}

function identityRows(data: MiniappIdentityAdminData): string {
  if (data.identities.length === 0) {
    return '<tr><td colspan="6" class="miniapp-identity-empty">尚未发现微信身份。员工首次打开正式小程序后，会自动出现在这里。</td></tr>';
  }
  return data.identities
    .map(
      (identity) => `<tr>
        <td><b>${escapeHtml(identity.bindingCode)}</b></td>
        <td>${identity.userId ? `<b>${escapeHtml(identity.userDisplayName)}</b><br /><small>${escapeHtml(identity.username)}</small>` : '<span class="miniapp-identity-pending">待分配</span>'}</td>
        <td>${escapeHtml(formatTime(identity.firstSeenAt))}</td>
        <td>${escapeHtml(formatTime(identity.lastSeenAt))}</td>
        <td><select data-miniapp-identity-user="${escapeHtml(identity.id)}">${userOptions(data.users, identity.userId)}</select></td>
        <td><button type="button" class="button button-primary" data-miniapp-identity-save="${escapeHtml(identity.id)}">保存</button></td>
      </tr>`,
    )
    .join("");
}

function renderOverlay(data: MiniappIdentityAdminData): HTMLElement {
  document.querySelector("#miniapp-identity-admin-overlay")?.remove();
  const overlay = document.createElement("div");
  overlay.id = "miniapp-identity-admin-overlay";
  overlay.className = "miniapp-identity-overlay";
  overlay.innerHTML = `
    <button class="miniapp-identity-backdrop" data-miniapp-identity-close aria-label="关闭"></button>
    <section class="miniapp-identity-panel">
      <header><div><p class="section-code">WECHAT MINIAPP IDENTITY</p><h2>微信小程序身份分配</h2><p>员工无需账号密码。首次打开小程序后，用身份编号在这里分配到后台人员。</p></div><button type="button" class="miniapp-identity-close" data-miniapp-identity-close>×</button></header>
      ${data.configured ? "" : '<div class="miniapp-identity-warning"><b>尚未配置正式微信认证</b><span>API 服务器需要设置 WECHAT_MINIAPP_APP_ID 与 WECHAT_MINIAPP_APP_SECRET。AppSecret 不会进入网页或小程序。</span></div>'}
      <div class="miniapp-identity-table-wrap"><table><thead><tr><th>身份编号</th><th>当前人员</th><th>首次出现</th><th>最近出现</th><th>分配人员</th><th>操作</th></tr></thead><tbody>${identityRows(data)}</tbody></table></div>
      <p class="miniapp-identity-note">改绑或解绑会立即撤销原人员的现有登录会话，避免离职、误绑后继续访问。</p>
    </section>`;
  document.body.append(overlay);
  overlay
    .querySelectorAll("[data-miniapp-identity-close]")
    .forEach((element) => {
      element.addEventListener("click", () => overlay.remove());
    });
  return overlay;
}

async function openManager(): Promise<void> {
  const existing = document.querySelector("#miniapp-identity-admin-overlay");
  if (existing) existing.remove();
  const loading = document.createElement("div");
  loading.id = "miniapp-identity-admin-overlay";
  loading.className = "miniapp-identity-overlay";
  loading.innerHTML =
    '<div class="miniapp-identity-loading">正在读取微信身份分配...</div>';
  document.body.append(loading);
  try {
    const data = await request<MiniappIdentityAdminData>(
      "/admin/miniapp-identities",
    );
    const overlay = renderOverlay(data);
    overlay
      .querySelectorAll<HTMLButtonElement>("[data-miniapp-identity-save]")
      .forEach((button) => {
        button.addEventListener("click", async () => {
          const identityId = button.dataset.miniappIdentitySave;
          if (!identityId) return;
          const select = [
            ...overlay.querySelectorAll<HTMLSelectElement>(
              "[data-miniapp-identity-user]",
            ),
          ].find(
            (candidate) => candidate.dataset.miniappIdentityUser === identityId,
          );
          if (!select) return;
          button.disabled = true;
          button.textContent = "保存中...";
          try {
            await request(
              `/admin/miniapp-identities/${encodeURIComponent(identityId)}/binding`,
              {
                method: "PUT",
                body: JSON.stringify({ userId: select.value || null }),
              },
            );
            await openManager();
          } catch (error) {
            window.alert(error instanceof Error ? error.message : "保存失败。");
            button.disabled = false;
            button.textContent = "保存";
          }
        });
      });
  } catch (error) {
    loading.innerHTML = `<div class="miniapp-identity-loading miniapp-identity-error">${escapeHtml(error instanceof Error ? error.message : "读取失败。")}</div>`;
  }
}

function installEntry(): void {
  const tabs = document.querySelector<HTMLElement>(".admin-tabs");
  if (!tabs || tabs.querySelector("[data-miniapp-identity-admin]")) return;
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.miniappIdentityAdmin = "true";
  button.textContent = "微信小程序身份";
  button.addEventListener("click", () => void openManager());
  tabs.append(button);
}

const observer = new MutationObserver(installEntry);
observer.observe(document.documentElement, { childList: true, subtree: true });
installEntry();
