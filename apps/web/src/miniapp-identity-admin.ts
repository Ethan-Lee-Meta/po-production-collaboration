export {};

interface MiniappIdentity {
  bindingCode: string;
  boundAt: string | null;
  firstSeenAt: string;
  id: string;
  lastSeenAt: string;
  userDisplayName: string | null;
  roleKeys: string[];
  userId: string | null;
  username: string | null;
}

interface MiniappRole {
  key: string;
  name: string;
}

interface MiniappIdentityAdminData {
  configured: boolean;
  identities: MiniappIdentity[];
  roles: MiniappRole[];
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
    !["GET", "HEAD", "OPTIONS"].includes((init.method ?? "GET").toUpperCase())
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

function roleOptions(identity: MiniappIdentity, roles: MiniappRole[]): string {
  return roles
    .map(
      (role) =>
        `<label class="miniapp-identity-role"><input type="checkbox" value="${escapeHtml(role.key)}" data-miniapp-identity-role="${escapeHtml(identity.id)}" ${identity.roleKeys.includes(role.key) ? "checked" : ""} /><span>${escapeHtml(role.name)}</span></label>`,
    )
    .join("");
}

function identityRows(data: MiniappIdentityAdminData): string {
  if (data.identities.length === 0) {
    return '<tr><td colspan="7" class="miniapp-identity-empty">尚未发现微信身份。员工首次打开正式小程序后，会自动出现在这里。</td></tr>';
  }
  return data.identities
    .map(
      (identity) => `<tr>
        <td><b>${escapeHtml(identity.bindingCode)}</b></td>
        <td>${identity.userId ? `<b>${escapeHtml(identity.userDisplayName)}</b><br /><small>${escapeHtml(identity.roleKeys.join(" / ") || "无角色")}</small>` : '<span class="miniapp-identity-pending">待分配</span>'}</td>
        <td>${escapeHtml(formatTime(identity.firstSeenAt))}</td>
        <td>${escapeHtml(formatTime(identity.lastSeenAt))}</td>
        <td><input class="miniapp-identity-name" maxlength="120" placeholder="人员姓名" value="${escapeHtml(identity.userDisplayName)}" data-miniapp-identity-name="${escapeHtml(identity.id)}" /></td>
        <td><div class="miniapp-identity-roles">${roleOptions(identity, data.roles)}</div></td>
        <td><div class="miniapp-identity-actions"><button type="button" class="button button-primary" data-miniapp-identity-save="${escapeHtml(identity.id)}">保存分配</button><button type="button" class="button" data-miniapp-identity-unassign="${escapeHtml(identity.id)}" ${identity.userId ? "" : "disabled"}>取消分配</button></div></td>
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
      <header><div><p class="section-code">WECHAT MINIAPP IDENTITY</p><h2>微信小程序身份分配</h2><p>员工首次打开小程序后，网页管理员可直接填写姓名并指定角色；被指定为“微信小程序管理员”的人员也可在小程序内继续分配。</p></div><button type="button" class="miniapp-identity-close" data-miniapp-identity-close>×</button></header>
      ${data.configured ? "" : '<div class="miniapp-identity-warning"><b>尚未配置正式微信认证</b><span>API 服务器需要设置 WECHAT_MINIAPP_APP_ID 与 WECHAT_MINIAPP_APP_SECRET。AppSecret 不会进入网页或小程序。</span></div>'}
      <div class="miniapp-identity-table-wrap"><table><thead><tr><th>身份编号</th><th>当前身份</th><th>首次出现</th><th>最近出现</th><th>人员姓名</th><th>角色（可多选）</th><th>操作</th></tr></thead><tbody>${identityRows(data)}</tbody></table></div>
      <p class="miniapp-identity-note">身份变更会立即撤销该微信用户原有会话，重新打开小程序后按最新角色登录。系统自动维护内部账号，不需要另设密码。</p>
    </section>`;
  document.body.append(overlay);
  overlay
    .querySelectorAll("[data-miniapp-identity-close]")
    .forEach((element) => {
      element.addEventListener("click", () => overlay.remove());
    });
  return overlay;
}
function nameInput(
  overlay: HTMLElement,
  identityId: string,
): HTMLInputElement | undefined {
  return [
    ...overlay.querySelectorAll<HTMLInputElement>(
      "[data-miniapp-identity-name]",
    ),
  ].find((candidate) => candidate.dataset.miniappIdentityName === identityId);
}

async function saveAssignment(
  overlay: HTMLElement,
  identityId: string,
  button: HTMLButtonElement,
  unassign = false,
): Promise<void> {
  const displayName = unassign
    ? null
    : (nameInput(overlay, identityId)?.value.trim() ?? "");
  const roleKeys = unassign
    ? []
    : [
        ...overlay.querySelectorAll<HTMLInputElement>(
          "[data-miniapp-identity-role]",
        ),
      ]
        .filter(
          (input) =>
            input.dataset.miniappIdentityRole === identityId && input.checked,
        )
        .map((input) => input.value);
  if (!unassign && (!displayName || roleKeys.length === 0)) {
    window.alert("请填写人员姓名，并至少选择一个角色。");
    return;
  }
  if (unassign && !window.confirm("确定取消该微信用户的全部身份吗？")) return;
  button.disabled = true;
  button.textContent = unassign ? "取消中..." : "保存中...";
  try {
    await request(
      `/admin/miniapp-identities/${encodeURIComponent(identityId)}/assignment`,
      {
        method: "PUT",
        body: JSON.stringify({ displayName, roleKeys }),
      },
    );
    await openManager();
  } catch (error) {
    window.alert(error instanceof Error ? error.message : "保存失败。");
    button.disabled = false;
    button.textContent = unassign ? "取消分配" : "保存分配";
  }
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
        button.addEventListener("click", () => {
          const identityId = button.dataset.miniappIdentitySave;
          if (identityId) void saveAssignment(overlay, identityId, button);
        });
      });
    overlay
      .querySelectorAll<HTMLButtonElement>("[data-miniapp-identity-unassign]")
      .forEach((button) => {
        button.addEventListener("click", () => {
          const identityId = button.dataset.miniappIdentityUnassign;
          if (identityId)
            void saveAssignment(overlay, identityId, button, true);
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
