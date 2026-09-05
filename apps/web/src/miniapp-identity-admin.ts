export interface MiniappIdentity {
  bindingCode: string;
  boundAt: string | null;
  firstSeenAt: string;
  id: string;
  lastSeenAt: string;
  userDisplayName: string | null;
  roleKeys: string[];
  userId: string | null;
  username: string | null;
  wechatNickname: string | null;
}

export interface MiniappRole {
  key: string;
  name: string;
}

export interface MiniappInvitation {
  claimedAt: string | null;
  claimedByIdentityId: string | null;
  createdAt: string;
  displayName: string;
  id: string;
  revokedAt: string | null;
  roleKeys: string[];
}

interface MiniappInvitationCreation {
  fallbackUrl: string;
  invitation: MiniappInvitation;
  invitationToken: string;
  miniappPath: string;
  miniProgramCodeDataUrl: string | null;
  urlLink: string | null;
  warnings: string[];
}

export interface MiniappIdentityAdminData {
  configured: boolean;
  identities: MiniappIdentity[];
  invitations: MiniappInvitation[];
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

export function identityMayArchive(identity: MiniappIdentity): boolean {
  return !identity.userId;
}

function identityRows(data: MiniappIdentityAdminData): string {
  if (data.identities.length === 0) {
    return '<tr><td colspan="8" class="miniapp-identity-empty">尚未发现微信身份。员工首次打开正式小程序后，会自动出现在这里。</td></tr>';
  }
  return data.identities
    .map(
      (identity) => `<tr>
        <td><b>${escapeHtml(identity.bindingCode)}</b></td>
        <td>${identity.wechatNickname ? `<b>${escapeHtml(identity.wechatNickname)}</b>` : '<span class="miniapp-identity-muted">未填写</span>'}</td>
        <td>${identity.userId ? `<b>${escapeHtml(identity.userDisplayName)}</b><br /><small>${escapeHtml(identity.roleKeys.join(" / ") || "无角色")}</small>` : '<span class="miniapp-identity-pending">待分配</span>'}</td>
        <td>${escapeHtml(formatTime(identity.firstSeenAt))}</td>
        <td>${escapeHtml(formatTime(identity.lastSeenAt))}</td>
        <td><input class="miniapp-identity-name" maxlength="120" placeholder="人员姓名" value="${escapeHtml(identity.userDisplayName)}" data-miniapp-identity-name="${escapeHtml(identity.id)}" /></td>
        <td><div class="miniapp-identity-roles">${roleOptions(identity, data.roles)}</div></td>
        <td><div class="miniapp-identity-actions"><button type="button" class="button button-primary" data-miniapp-identity-save="${escapeHtml(identity.id)}">保存分配</button>${identity.userId ? `<button type="button" class="button" data-miniapp-identity-unassign="${escapeHtml(identity.id)}">取消分配</button>` : `<button type="button" class="button button-danger" data-miniapp-identity-archive="${escapeHtml(identity.id)}">从列表移除</button>`}</div></td>
      </tr>`,
    )
    .join("");
}

export function invitationStatus(invitation: MiniappInvitation): {
  active: boolean;
  label: string;
} {
  if (invitation.claimedAt) return { active: false, label: "已领取" };
  if (invitation.revokedAt) return { active: false, label: "已撤销" };
  return { active: true, label: "待使用" };
}

export function invitationHistoryCount(
  invitations: MiniappInvitation[],
): number {
  return invitations.filter(
    (invitation) => !invitationStatus(invitation).active,
  ).length;
}

export function visibleInvitations(
  invitations: MiniappInvitation[],
  showHistory: boolean,
): MiniappInvitation[] {
  return showHistory
    ? invitations
    : invitations.filter((invitation) => invitationStatus(invitation).active);
}

function invitationRows(
  data: MiniappIdentityAdminData,
  showHistory: boolean,
): string {
  if (data.invitations.length === 0) {
    return '<div class="miniapp-invitation-empty">尚未生成邀请。</div>';
  }
  const invitations = visibleInvitations(data.invitations, showHistory);
  if (invitations.length === 0) {
    return '<div class="miniapp-invitation-empty">当前没有待使用邀请。打开“显示历史邀请”可查看已领取或已撤销记录。</div>';
  }
  return invitations
    .map((invitation) => {
      const status = invitationStatus(invitation);
      return `<article class="miniapp-invitation-row">
        <div class="miniapp-invitation-summary"><b>${escapeHtml(invitation.displayName)}</b><small>${escapeHtml(invitation.roleKeys.join(" / "))}</small></div>
        <div class="miniapp-invitation-meta"><span class="miniapp-invitation-status ${status.active ? "active" : ""}">${status.label}</span><small>创建于 ${escapeHtml(formatTime(invitation.createdAt))} · 领取前长期有效</small></div>
        ${status.active ? `<div class="miniapp-invitation-row-actions"><button type="button" class="button button-secondary" data-miniapp-invitation-regenerate="${escapeHtml(invitation.id)}">重新生成链接</button><button type="button" class="button button-quiet" data-miniapp-invitation-revoke="${escapeHtml(invitation.id)}">撤销</button></div>` : '<div class="miniapp-invitation-row-actions miniapp-invitation-row-actions-history" aria-hidden="true"></div>'}
      </article>`;
    })
    .join("");
}

function invitationRoleOptions(roles: MiniappRole[]): string {
  return roles
    .map(
      (role) =>
        `<label class="miniapp-identity-role"><input type="checkbox" name="roleKeys" value="${escapeHtml(role.key)}" /><span>${escapeHtml(role.name)}</span></label>`,
    )
    .join("");
}

function invitationResult(result: MiniappInvitationCreation): string {
  const primaryLink = result.urlLink ?? result.fallbackUrl;
  return `<section class="miniapp-invitation-result">
    <header><div><p class="section-code">INVITATION READY</p><h3>${escapeHtml(result.invitation.displayName)}的邀请已生成</h3></div><span>一次性 · 领取前长期有效</span></header>
    <div class="miniapp-invitation-materials">
      ${result.miniProgramCodeDataUrl ? `<figure><img src="${escapeHtml(result.miniProgramCodeDataUrl)}" alt="微信小程序邀请二维码" /><figcaption>使用微信扫一扫</figcaption></figure>` : '<div class="miniapp-invitation-no-code">微信暂未返回小程序码，可先复制邀请链接。</div>'}
      <div class="miniapp-invitation-links">
        <label><span>邀请链接</span><input readonly value="${escapeHtml(primaryLink)}" /></label>
        <button type="button" class="button button-primary" data-copy-invitation="${escapeHtml(primaryLink)}">复制邀请链接</button>
        <label><span>备用链接</span><input readonly value="${escapeHtml(result.fallbackUrl)}" /></label>
        <button type="button" class="button button-secondary" data-copy-invitation="${escapeHtml(result.fallbackUrl)}">复制备用链接</button>
        <details><summary>开发工具调试路径</summary><code>${escapeHtml(result.miniappPath)}</code></details>
      </div>
    </div>
    ${result.warnings.length ? `<p class="miniapp-invitation-warning">${escapeHtml(result.warnings.join("；"))}</p>` : ""}
  </section>`;
}

async function copyInvitation(value: string): Promise<void> {
  await navigator.clipboard.writeText(value);
}

function showInvitationResult(
  overlay: HTMLElement,
  result: MiniappInvitationCreation,
): void {
  const resultRoot = overlay.querySelector<HTMLElement>(
    "#miniapp-invitation-result",
  );
  if (!resultRoot) return;
  resultRoot.innerHTML = invitationResult(result);
  resultRoot
    .querySelectorAll<HTMLButtonElement>("[data-copy-invitation]")
    .forEach((copyButton) => {
      copyButton.addEventListener("click", async () => {
        const value = copyButton.dataset.copyInvitation;
        if (!value) return;
        try {
          await copyInvitation(value);
          copyButton.textContent = "已复制";
        } catch {
          window.alert("复制失败，请手动选择链接复制。");
        }
      });
    });
  resultRoot.scrollIntoView({ behavior: "smooth", block: "nearest" });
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
      <section class="miniapp-invitation-create">
        <div><p class="section-code">INVITE · 邀请</p><h3>先分配角色，再发送邀请</h3><p>邀请领取前长期有效；领取一次或撤销后立即失效。</p></div>
        <form id="miniapp-invitation-form" class="miniapp-invitation-form">
          <label class="miniapp-invitation-name"><span>称呼</span><input name="displayName" maxlength="120" required placeholder="例如：前整李师傅" /></label>
          <div class="miniapp-invitation-permissions"><span>权限（可多选）</span><div class="miniapp-identity-roles">${invitationRoleOptions(data.roles)}</div><button type="submit" class="button button-primary" ${data.configured ? "" : "disabled"}>生成邀请链接和二维码</button></div>
        </form>
        <div id="miniapp-invitation-result"></div>
      </section>
      <section class="miniapp-invitation-history"><header><h3>最近邀请</h3><div class="miniapp-invitation-history-controls"><small>待使用 ${data.invitations.length - invitationHistoryCount(data.invitations)} 条 · 历史 ${invitationHistoryCount(data.invitations)} 条</small><label><input type="checkbox" data-miniapp-invitation-history-toggle /><span>显示历史邀请</span></label></div></header><div data-miniapp-invitation-list>${invitationRows(data, false)}</div></section>
      <div class="miniapp-identity-table-wrap"><table><colgroup><col class="miniapp-identity-col-code" /><col class="miniapp-identity-col-nickname" /><col class="miniapp-identity-col-current" /><col class="miniapp-identity-col-time" /><col class="miniapp-identity-col-time" /><col class="miniapp-identity-col-name" /><col class="miniapp-identity-col-roles" /><col class="miniapp-identity-col-actions" /></colgroup><thead><tr><th>身份编号</th><th>微信昵称</th><th>当前身份</th><th>首次出现</th><th>最近出现</th><th>人员姓名</th><th>角色（可多选）</th><th>操作</th></tr></thead><tbody>${identityRows(data)}</tbody></table></div>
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
    await openMiniappIdentityManager();
  } catch (error) {
    window.alert(error instanceof Error ? error.message : "保存失败。");
    button.disabled = false;
    button.textContent = unassign ? "取消分配" : "保存分配";
  }
}

function bindInvitationActionButtons(overlay: HTMLElement): void {
  overlay
    .querySelectorAll<HTMLButtonElement>("[data-miniapp-invitation-regenerate]")
    .forEach((button) => {
      button.addEventListener("click", async () => {
        const invitationId = button.dataset.miniappInvitationRegenerate;
        if (
          !invitationId ||
          !window.confirm(
            "重新生成后，之前的邀请链接和二维码会立即失效。继续吗？",
          )
        ) {
          return;
        }
        button.disabled = true;
        button.textContent = "生成中...";
        try {
          const result = await request<MiniappInvitationCreation>(
            `/admin/miniapp-identities/invitations/${encodeURIComponent(invitationId)}/regenerate`,
            { method: "POST" },
          );
          showInvitationResult(overlay, result);
          button.textContent = "已重新生成";
        } catch (error) {
          window.alert(
            error instanceof Error ? error.message : "重新生成失败。",
          );
          button.disabled = false;
          button.textContent = "重新生成链接";
        }
      });
    });
  overlay
    .querySelectorAll<HTMLButtonElement>("[data-miniapp-invitation-revoke]")
    .forEach((button) => {
      button.addEventListener("click", async () => {
        const invitationId = button.dataset.miniappInvitationRevoke;
        if (
          !invitationId ||
          !window.confirm("确定撤销这个尚未使用的邀请吗？")
        ) {
          return;
        }
        button.disabled = true;
        try {
          await request(
            `/admin/miniapp-identities/invitations/${encodeURIComponent(invitationId)}`,
            { method: "DELETE" },
          );
          await openMiniappIdentityManager();
        } catch (error) {
          window.alert(
            error instanceof Error ? error.message : "邀请撤销失败。",
          );
          button.disabled = false;
        }
      });
    });
}

export async function openMiniappIdentityManager(): Promise<void> {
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
    const invitationList = overlay.querySelector<HTMLElement>(
      "[data-miniapp-invitation-list]",
    );
    const historyToggle = overlay.querySelector<HTMLInputElement>(
      "[data-miniapp-invitation-history-toggle]",
    );
    bindInvitationActionButtons(overlay);
    historyToggle?.addEventListener("change", () => {
      if (!invitationList) return;
      invitationList.innerHTML = invitationRows(data, historyToggle.checked);
      bindInvitationActionButtons(overlay);
    });
    overlay
      .querySelector<HTMLFormElement>("#miniapp-invitation-form")
      ?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.currentTarget as HTMLFormElement;
        const button = form.querySelector<HTMLButtonElement>(
          "button[type=submit]",
        );
        const values = new FormData(form);
        const displayName = String(values.get("displayName") ?? "").trim();
        const roleKeys = values.getAll("roleKeys").map(String);
        if (!displayName || roleKeys.length === 0) {
          window.alert("请填写称呼，并至少选择一个角色。");
          return;
        }
        if (button) {
          button.disabled = true;
          button.textContent = "正在生成...";
        }
        try {
          const result = await request<MiniappInvitationCreation>(
            "/admin/miniapp-identities/invitations",
            {
              method: "POST",
              body: JSON.stringify({
                displayName,
                roleKeys,
              }),
            },
          );
          showInvitationResult(overlay, result);
          form.reset();
        } catch (error) {
          window.alert(
            error instanceof Error ? error.message : "邀请生成失败。",
          );
        } finally {
          if (button) {
            button.disabled = false;
            button.textContent = "生成邀请链接和二维码";
          }
        }
      });
    overlay
      .querySelectorAll<HTMLButtonElement>("[data-miniapp-identity-archive]")
      .forEach((button) => {
        button.addEventListener("click", async () => {
          const identityId = button.dataset.miniappIdentityArchive;
          if (
            !identityId ||
            !window.confirm(
              "确定从待分配列表移除这个微信身份吗？该微信再次打开小程序时会重新出现。",
            )
          ) {
            return;
          }
          button.disabled = true;
          try {
            await request(
              `/admin/miniapp-identities/${encodeURIComponent(identityId)}`,
              { method: "DELETE" },
            );
            await openMiniappIdentityManager();
          } catch (error) {
            window.alert(error instanceof Error ? error.message : "移除失败。");
            button.disabled = false;
          }
        });
      });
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
