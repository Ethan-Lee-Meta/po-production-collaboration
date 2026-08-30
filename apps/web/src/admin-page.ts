import {
  customerRowClassName,
  isCustomerRowActivationKey,
} from "./admin-customer-row.js";
import { mountCustomerWorkspace } from "./admin-customer-workspace.js";
import { ApiError, api } from "./api.js";
import { openMiniappIdentityManager } from "./miniapp-identity-admin.js";
import { mountAuditLogAdmin } from "./audit-log-admin.js";
import { mountBackupStatusAdmin } from "./backup-status-admin.js";
import {
  buildQuery,
  escapeHtml,
  formatDate,
  formatDateTime,
  formatQuantity,
  poStateLabel,
} from "./domain.js";
import type {
  AccountUser,
  AuthSession,
  Customer,
  PurchaseOrder,
  SpecialProcessDelegateResponse,
  TradeProfile,
  TradeProfileData,
} from "./types.js";

type AdminTab =
  | "overview"
  | "translations"
  | "test-pos"
  | "special-process"
  | "profiles"
  | "customers"
  | "accounts"
  | "audit-log"
  | "backup-status";

type Toast = (message: string, type?: "success" | "error") => void;

interface AdminPageContext {
  customers: Customer[];
  openPurchaseOrder: (purchaseOrderId: string) => void;
  root: HTMLElement;
  session: AuthSession;
  toast: Toast;
}

interface AdminData {
  accounts: AccountUser[];
  missingTranslations: number;
  purchaseOrders: PurchaseOrder[];
  specialProcess: SpecialProcessDelegateResponse;
  tradeProfiles: TradeProfile[];
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : "发生未知错误。";
}

function isTestPurchaseOrder(po: PurchaseOrder): boolean {
  return (
    po.extraData?.isTest === true || po.extraData?.localWorkflowDemo === true
  );
}

function profileKindLabel(kind: TradeProfile["kind"]): string {
  if (kind === "company") return "我方主体";
  if (kind === "customer") return "客户主体";
  return kind === "consignee" ? "收货人" : "通知方";
}

function nullable(value: FormDataEntryValue | null): string | null {
  const text = String(value ?? "").trim();
  return text || null;
}

function profileDataFromForm(form: FormData): TradeProfileData {
  return {
    legalName: String(form.get("legalName") ?? "").trim(),
    address: String(form.get("address") ?? "").trim(),
    countryCode: String(form.get("countryCode") ?? "")
      .trim()
      .toUpperCase(),
    contactName: nullable(form.get("contactName")),
    contactEmail: nullable(form.get("contactEmail")),
    contactPhone: nullable(form.get("contactPhone")),
    registrationNumber: nullable(form.get("registrationNumber")),
    taxNumber: nullable(form.get("taxNumber")),
    defaultCurrency:
      nullable(form.get("defaultCurrency"))?.toUpperCase() ?? null,
    defaultIncoterm: nullable(form.get("defaultIncoterm")),
    defaultPaymentTerms: nullable(form.get("defaultPaymentTerms")),
    bankName: nullable(form.get("bankName")),
    bankAccountName: nullable(form.get("bankAccountName")),
    bankAccountNumber: nullable(form.get("bankAccountNumber")),
    swiftCode: nullable(form.get("swiftCode")),
  };
}

function profileFields(profile: TradeProfile | null): string {
  const data = profile?.data;
  return `
    <div class="admin-form-grid">
      <label><span>资料类型</span><select name="kind" disabled><option value="company">我方主体</option></select></label>
      <label><span>资料边界</span><input value="我方公司 / 出口方" disabled /></label>
      <label class="admin-span-2"><span>法定名称 *</span><input name="legalName" value="${escapeHtml(data?.legalName ?? "")}" required maxlength="240" /></label>
      <label><span>国家代码 *</span><input name="countryCode" value="${escapeHtml(data?.countryCode ?? "")}" minlength="2" maxlength="2" required placeholder="CN" /></label>
      <label><span>默认币种</span><input name="defaultCurrency" value="${escapeHtml(data?.defaultCurrency ?? "")}" minlength="3" maxlength="3" placeholder="USD" /></label>
      <label class="admin-span-2"><span>完整地址 *</span><textarea name="address" required maxlength="2000">${escapeHtml(data?.address ?? "")}</textarea></label>
      <label><span>联系人</span><input name="contactName" value="${escapeHtml(data?.contactName ?? "")}" /></label>
      <label><span>联系电话</span><input name="contactPhone" value="${escapeHtml(data?.contactPhone ?? "")}" /></label>
      <label><span>联系邮箱</span><input name="contactEmail" value="${escapeHtml(data?.contactEmail ?? "")}" type="email" /></label>
      <label><span>注册号</span><input name="registrationNumber" value="${escapeHtml(data?.registrationNumber ?? "")}" /></label>
      <label><span>税号</span><input name="taxNumber" value="${escapeHtml(data?.taxNumber ?? "")}" /></label>
      <label><span>默认贸易条款</span><input name="defaultIncoterm" value="${escapeHtml(data?.defaultIncoterm ?? "")}" /></label>
      <label class="admin-span-2"><span>默认付款条款</span><input name="defaultPaymentTerms" value="${escapeHtml(data?.defaultPaymentTerms ?? "")}" /></label>
      <label><span>开户银行</span><input name="bankName" value="${escapeHtml(data?.bankName ?? "")}" /></label>
      <label><span>账户名称</span><input name="bankAccountName" value="${escapeHtml(data?.bankAccountName ?? "")}" /></label>
      <label><span>银行账号</span><input name="bankAccountNumber" value="${escapeHtml(data?.bankAccountNumber ?? "")}" /></label>
      <label><span>SWIFT</span><input name="swiftCode" value="${escapeHtml(data?.swiftCode ?? "")}" /></label>
    </div>`;
}

async function loadData(): Promise<AdminData> {
  const [purchaseOrders, missing, tradeProfiles, specialProcess, accounts] =
    await Promise.all([
      api.purchaseOrders(buildQuery({ limit: 100 })),
      api.missingTranslations("?limit=1000"),
      api.tradeProfiles(),
      api.specialProcessDelegate(),
      api.accountUsers(),
    ]);
  return {
    accounts: accounts.items,
    missingTranslations: missing.items.length,
    purchaseOrders: purchaseOrders.items,
    specialProcess,
    tradeProfiles: tradeProfiles.items,
  };
}

function tabButton(tab: AdminTab, active: AdminTab, label: string): string {
  return `<button type="button" data-admin-tab="${tab}" class="${tab === active ? "active" : ""}">${label}</button>`;
}

function overviewMarkup(data: AdminData, customers: Customer[]): string {
  const testPos = data.purchaseOrders.filter(isTestPurchaseOrder);
  const missingProfiles = customers.filter(
    (customer) =>
      !data.tradeProfiles.some(
        (profile) =>
          profile.customerId === customer.id && profile.kind === "customer",
      ),
  ).length;
  return `
    <section class="admin-metrics" aria-label="后台管理待办">
      <button type="button" data-admin-tab="translations"><small>待补充翻译</small><strong>${data.missingTranslations}</strong><span>颜色或款式词条</span></button>
      <button type="button" data-admin-tab="test-pos"><small>测试 PO</small><strong>${testPos.length}</strong><span>仅管理员可永久删除</span></button>
      <button type="button" data-admin-tab="profiles"><small>缺少客户主体</small><strong>${missingProfiles}</strong><span>用于发票与装箱资料</span></button>
      <button type="button" data-admin-tab="customers"><small>有效客户</small><strong>${customers.filter(({ active }) => active).length}</strong><span>客户资料总览</span></button>
    </section>
    <section class="admin-module-grid">
      <button type="button" data-open-miniapp-identities><span>01</span><div><b>微信小程序身份</b><small>按身份编号绑定人员与角色，并可指定小程序管理员。</small></div></button>
      <button type="button" data-admin-tab="translations"><span>02</span><div><b>中英文对照</b><small>颜色优先、款式随后，处理客户专属和公共翻译。</small></div></button>
      <button type="button" data-admin-tab="test-pos"><span>03</span><div><b>测试 PO 管理</b><small>集中查看测试数据、关联状态并执行安全删除。</small></div></button>
      <button type="button" data-admin-tab="special-process"><span>04</span><div><b>特殊工序授权</b><small>指定日常负责人；管理员本人始终保留决定权。</small></div></button>
      <button type="button" data-admin-tab="profiles"><span>05</span><div><b>我方主体资料</b><small>维护出口方公司、税号、银行账户与开票资料。</small></div></button>
      <button type="button" data-admin-tab="customers"><span>06</span><div><b>客户资料工作台</b><small>维护开票主体、收货方、通知方、贸易默认值和来源候选。</small></div></button>
      <button type="button" data-admin-tab="accounts"><span>07</span><div><b>账号与会话</b><small>重置密码、停用账号并撤销已登录设备。</small></div></button>
      <button type="button" data-admin-tab="audit-log"><span>08</span><div><b>统一操作日志</b><small>查询网页、小程序、Worker 与系统操作及节点更新时间。</small></div></button>
      <button type="button" data-admin-tab="backup-status"><span>09</span><div><b>备份与恢复门禁</b><small>查看最近备份、隔离恢复凭证与生产上线阻断状态。</small></div></button>
    </section>`;
}

function accountsMarkup(accounts: AccountUser[]): string {
  const rows = accounts
    .map(
      (account) => `
        <tr>
          <td><b>${escapeHtml(account.displayName)}</b><br /><small>${escapeHtml(account.username)}</small></td>
          <td>${account.roles.map(escapeHtml).join("、") || "—"}</td>
          <td>${account.mustChangePassword ? '<span class="admin-pending-count">待改密码</span>' : "正常"}</td>
          <td>${account.activeSessionCount}</td>
          <td>${account.state === "active" ? '<span class="admin-status-on">启用</span>' : '<span class="admin-status-off">停用</span>'}</td>
          <td>
            <div class="admin-row-actions">
              <button type="button" class="button button-secondary" data-reset-account="${account.id}">重置密码</button>
              <button type="button" class="button button-secondary" data-revoke-account="${account.id}">撤销会话</button>
              <button type="button" class="button ${account.state === "active" ? "button-danger" : "button-secondary"}" data-toggle-account="${account.id}">${account.state === "active" ? "停用" : "启用"}</button>
            </div>
          </td>
        </tr>`,
    )
    .join("");
  return `
    <section class="admin-panel">
      <header><div><p class="section-code">ACCOUNT SECURITY</p><h2>账号与会话</h2></div><small>危险操作需再次输入当前管理员密码；最后一个启用的管理员不能被停用。</small></header>
      <div class="admin-table-wrap"><table><thead><tr><th>人员</th><th>角色</th><th>密码状态</th><th>有效会话</th><th>账号状态</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div>
    </section>`;
}

function testPosMarkup(data: AdminData): string {
  const items = data.purchaseOrders.filter(isTestPurchaseOrder);
  if (items.length === 0) {
    return '<section class="admin-empty"><b>没有测试 PO</b><span>正式 PO 不会出现在这里，也不能被永久删除。</span></section>';
  }
  return `<section class="admin-panel"><header><div><p class="section-code">TEST DATA</p><h2>测试 PO 管理</h2></div><small>当前批次读取前 100 张 PO；全量分页将在阶段 3 接通。</small></header><div class="admin-table-wrap"><table><thead><tr><th>客户</th><th>PO / 批号</th><th>款号 / 颜色</th><th>数量</th><th>状态</th><th>更新时间</th><th>操作</th></tr></thead><tbody>${items
    .map(
      (po) =>
        `<tr><td><b>${escapeHtml(po.customerCode)}</b><br /><small>${escapeHtml(po.customerName)}</small></td><td><b>${escapeHtml(po.poNumber)}</b><br /><small>${escapeHtml(po.batchNumber)}</small></td><td>${escapeHtml(po.customerStyle)}<br /><small>${escapeHtml(po.colorZh || po.colorOriginal || "—")}</small></td><td>${formatQuantity(po.orderedQuantity)}</td><td>${poStateLabel[po.state]}</td><td>${formatDateTime(po.updatedAt)}</td><td><button type="button" class="button button-danger" data-delete-test-po="${po.id}">删除测试 PO</button></td></tr>`,
    )
    .join("")}</tbody></table></div></section>`;
}

function specialProcessMarkup(data: AdminData): string {
  const selected = data.specialProcess.delegate?.userId ?? "";
  const options = data.specialProcess.eligibleUsers
    .map(
      (user) =>
        `<option value="${user.id}" ${user.id === selected ? "selected" : ""}>${escapeHtml(user.displayName)}（${escapeHtml(user.username)}）</option>`,
    )
    .join("");
  return `
    <section class="admin-panel admin-narrow">
      <header><div><p class="section-code">WORKFLOW AUTHORIZATION</p><h2>特殊工序授权</h2></div></header>
      <div class="admin-rule-callout"><b>权限规则</b><span>管理员始终可以决定特殊工序；下方指定的负责人也可以决定。修改负责人不会取消管理员权限。</span></div>
      <form id="special-process-form" class="admin-stack-form">
        <label><span>指定负责人</span><select name="userId" required>${options}</select></label>
        <p>当前负责人：<b>${escapeHtml(data.specialProcess.delegate?.displayName ?? "尚未分配")}</b></p>
        <button class="button button-primary" type="submit">保存特殊工序负责人</button>
      </form>
    </section>`;
}

function profilesMarkup(
  data: AdminData,
  editingProfileId: string | null,
): string {
  const editing =
    data.tradeProfiles.find(({ id }) => id === editingProfileId) ?? null;
  const companyProfiles = data.tradeProfiles.filter(
    ({ kind }) => kind === "company",
  );
  const rows = companyProfiles.length
    ? companyProfiles
        .map(
          (profile) =>
            `<tr><td>${profileKindLabel(profile.kind)}</td><td><b>${escapeHtml(profile.data.legalName)}</b><br /><small>我方公司 / 出口方</small></td><td>${escapeHtml(profile.data.countryCode)}</td><td>${escapeHtml(profile.data.defaultCurrency ?? "—")}</td><td>${profile.active ? "启用" : "停用"}</td><td>${formatDate(profile.updatedAt)}</td><td><button type="button" class="button button-secondary" data-edit-profile="${profile.id}">编辑</button></td></tr>`,
        )
        .join("")
    : '<tr><td colspan="7">尚未建立主体资料。</td></tr>';
  return `
    <section class="admin-split">
      <div class="admin-panel"><header><div><p class="section-code">COMPANY PROFILES</p><h2>我方主体资料</h2></div><button type="button" class="button button-secondary" data-new-profile>新增资料</button></header><div class="admin-table-wrap"><table><thead><tr><th>类型</th><th>法定名称</th><th>国家</th><th>币种</th><th>状态</th><th>更新日期</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div></div>
      <form id="trade-profile-form" class="admin-panel admin-profile-form" data-profile-id="${editing?.id ?? ""}"><header><div><p class="section-code">${editing ? "EDIT COMPANY" : "NEW COMPANY"}</p><h2>${editing ? "编辑我方主体" : "新增我方主体"}</h2></div></header>${profileFields(editing)}<label><span>修改原因</span><input name="reason" value="后台管理维护我方主体资料" minlength="2" required /></label><div class="admin-form-actions"><button class="button button-primary" type="submit">${editing ? "保存修改" : "新增资料"}</button>${editing ? '<button class="button button-secondary" type="button" data-new-profile>取消编辑</button>' : ""}</div></form>
    </section>`;
}

function customersMarkup(
  customers: Customer[],
  editingCustomerId: string | null,
): string {
  const editing = customers.find(({ id }) => id === editingCustomerId) ?? null;
  const rows = customers
    .map(
      (customer) =>
        `<tr class="${customerRowClassName(customer.id, editing?.id ?? null)}" data-customer-row="${customer.id}" tabindex="0" aria-label="打开客户 ${escapeHtml(customer.code)} 的完整资料"><td><b>${escapeHtml(customer.code)}</b></td><td>${escapeHtml(customer.name)}</td><td>${customer.aliases.length ? customer.aliases.map(escapeHtml).join("、") : "—"}</td><td>${escapeHtml(customer.defaultCurrency ?? "—")}</td><td>${customer.profileCount ?? 0} 条</td><td><span class="admin-completeness"><i><b style="width:${customer.completeness?.score ?? 0}%"></b></i>${customer.completeness?.score ?? 0}%</span></td><td>${customer.pendingCandidateCount ? `<span class="admin-pending-count">${customer.pendingCandidateCount}</span>` : "—"}</td><td>${customer.active ? '<span class="admin-status-on">启用</span>' : '<span class="admin-status-off">停用</span>'}</td><td><button type="button" class="button button-secondary" data-edit-customer="${customer.id}">打开资料</button></td></tr>`,
    )
    .join("");
  const editor = editing
    ? `<div id="customer-master-workspace" data-customer-id="${editing.id}"></div>`
    : '<section class="admin-empty"><b>选择一个客户进入完整资料工作台</b><span>可维护开票主体、收货方、通知方、贸易设置、导入候选和修改历史。</span></section>';
  return `<section class="admin-customer-directory"><div class="admin-panel"><header><div><p class="section-code">CUSTOMER MASTER DATA</p><h2>客户资料</h2></div><small>点击整行或“打开资料”；客户代码保持不可修改，其他变更采用版本校验并记录原因。</small></header><div class="admin-table-wrap"><table><thead><tr><th>客户代码</th><th>客户名称</th><th>别名</th><th>币种</th><th>资料</th><th>完整度</th><th>待审核</th><th>状态</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div></div>${editor}</section>`;
}

export async function renderAdminPage({
  customers,
  openPurchaseOrder,
  root,
  session,
  toast,
}: AdminPageContext): Promise<void> {
  if (!session.user.permissions.includes("system.admin")) {
    root.innerHTML =
      '<section class="admin-empty"><b>无权访问后台管理</b><span>该页面仅对管理员开放。</span></section>';
    return;
  }
  root.innerHTML =
    '<section class="loading-state"><span></span><p>正在读取后台管理数据...</p></section>';
  let data: AdminData;
  try {
    data = await loadData();
  } catch (error) {
    root.innerHTML = `<section class="admin-empty"><b>后台管理数据加载失败</b><span>${escapeHtml(errorMessage(error))}</span></section>`;
    return;
  }

  let activeTab: AdminTab = "overview";
  let editingProfileId: string | null = null;
  let editingCustomerId: string | null = null;

  const render = (): void => {
    let content = overviewMarkup(data, customers);
    if (activeTab === "translations") {
      content =
        '<section class="admin-translation-frame"><header><div><p class="section-code">TRANSLATION DICTIONARY</p><h2>中英文对照</h2></div><a class="button button-secondary" href="/translations.html" target="_blank" rel="noreferrer">在新窗口打开</a></header><iframe src="/translations.html" title="中英文翻译词库"></iframe></section>';
    } else if (activeTab === "test-pos") {
      content = testPosMarkup(data);
    } else if (activeTab === "special-process") {
      content = specialProcessMarkup(data);
    } else if (activeTab === "profiles") {
      content = profilesMarkup(data, editingProfileId);
    } else if (activeTab === "customers") {
      content = customersMarkup(customers, editingCustomerId);
    } else if (activeTab === "accounts") {
      content = accountsMarkup(data.accounts);
    } else if (activeTab === "audit-log") {
      content = '<div id="admin-audit-log"></div>';
    } else if (activeTab === "backup-status") {
      content = '<div id="admin-backup-status"></div>';
    }
    root.innerHTML = `
      <header class="admin-heading"><div><p class="section-code">06 · ADMINISTRATION</p><h1>后台管理</h1><p>集中处理微信身份、翻译、测试数据、权限、主体客户资料、操作日志与恢复门禁。</p></div><span>${escapeHtml(session.user.displayName)}</span></header>
      <nav class="admin-tabs" aria-label="后台管理模块">
        ${tabButton("overview", activeTab, "管理首页")}
        <button type="button" data-open-miniapp-identities>微信身份</button>
        ${tabButton("translations", activeTab, "中英文对照")}
        ${tabButton("test-pos", activeTab, "测试 PO")}
        ${tabButton("special-process", activeTab, "特殊工序授权")}
        ${tabButton("profiles", activeTab, "主体资料")}
        ${tabButton("customers", activeTab, "客户资料")}
        ${tabButton("accounts", activeTab, "账号安全")}
        ${tabButton("audit-log", activeTab, "操作日志")}
        ${tabButton("backup-status", activeTab, "备份与恢复")}
      </nav>
      <div class="admin-content">${content}</div>`;
    bind();
  };

  const bind = (): void => {
    const administratorConfirmation = (
      defaultReason: string,
    ): { currentPassword: string; reason: string } | null => {
      const currentPassword = window.prompt("请输入当前管理员密码确认操作：");
      if (currentPassword === null) return null;
      const reason = window.prompt(
        "请输入操作原因（至少 2 个字）：",
        defaultReason,
      );
      if (reason === null) return null;
      return { currentPassword, reason: reason.trim() };
    };
    const beginCustomerEdit = (customerId: string | undefined): void => {
      if (!customerId) return;
      editingCustomerId = customerId;
      render();
      root
        .querySelector("#customer-master-workspace")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    };

    root.querySelectorAll<HTMLElement>("[data-admin-tab]").forEach((button) => {
      button.addEventListener("click", () => {
        const next = button.dataset.adminTab as AdminTab | undefined;
        if (!next) return;
        activeTab = next;
        editingProfileId = null;
        editingCustomerId = null;
        render();
      });
    });

    root
      .querySelectorAll<HTMLButtonElement>("[data-open-miniapp-identities]")
      .forEach((button) => {
        button.addEventListener(
          "click",
          () => void openMiniappIdentityManager(),
        );
      });

    const auditLogRoot = root.querySelector<HTMLElement>("#admin-audit-log");
    if (auditLogRoot) {
      mountAuditLogAdmin({
        accounts: data.accounts,
        onOpenPurchaseOrder: openPurchaseOrder,
        root: auditLogRoot,
      });
    }

    const backupStatusRoot = root.querySelector<HTMLElement>(
      "#admin-backup-status",
    );
    if (backupStatusRoot) {
      void mountBackupStatusAdmin(backupStatusRoot);
    }

    root
      .querySelectorAll<HTMLButtonElement>("[data-delete-test-po]")
      .forEach((button) => {
        button.addEventListener("click", async () => {
          const id = button.dataset.deleteTestPo;
          const po = data.purchaseOrders.find((item) => item.id === id);
          if (!po) return;
          const confirmation = window.prompt(
            `这是永久删除操作。请输入 PO 号 ${po.poNumber} 确认：`,
          );
          if (confirmation === null) return;
          const reason = window.prompt("请输入删除原因（至少 2 个字）：");
          if (reason === null) return;
          button.disabled = true;
          button.textContent = "正在删除...";
          try {
            const result = await api.deleteTestPurchaseOrder(po.id, {
              confirmationPoNumber: confirmation.trim(),
              reason: reason.trim(),
              rowVersion: po.rowVersion,
            });
            data.purchaseOrders = data.purchaseOrders.filter(
              (item) => item.id !== po.id,
            );
            toast(
              `测试 PO ${result.poNumber} 已删除，同时清理 ${result.deletedFileCount} 个文件。`,
            );
            render();
          } catch (error) {
            toast(errorMessage(error), "error");
            button.disabled = false;
            button.textContent = "删除测试 PO";
          }
        });
      });

    root
      .querySelectorAll<HTMLButtonElement>("[data-reset-account]")
      .forEach((button) => {
        button.addEventListener("click", async () => {
          const userId = button.dataset.resetAccount;
          if (!userId) return;
          const confirmation = administratorConfirmation("用户密码重置");
          if (!confirmation) return;
          button.disabled = true;
          try {
            const result = await api.resetAccountPassword(
              userId,
              confirmation.currentPassword,
              confirmation.reason,
            );
            const account = data.accounts.find(({ id }) => id === userId);
            if (account) {
              account.mustChangePassword = true;
              account.activeSessionCount = 0;
            }
            window.prompt(
              "临时密码只显示这一次，请立即复制并安全交给用户：",
              result.temporaryPassword,
            );
            render();
          } catch (error) {
            toast(errorMessage(error), "error");
            button.disabled = false;
          }
        });
      });

    root
      .querySelectorAll<HTMLButtonElement>("[data-revoke-account]")
      .forEach((button) => {
        button.addEventListener("click", async () => {
          const userId = button.dataset.revokeAccount;
          if (!userId) return;
          const confirmation = administratorConfirmation("撤销账号全部会话");
          if (!confirmation) return;
          button.disabled = true;
          try {
            await api.revokeAccountSessions(
              userId,
              confirmation.currentPassword,
              confirmation.reason,
            );
            const account = data.accounts.find(({ id }) => id === userId);
            if (account) account.activeSessionCount = 0;
            toast("该账号的全部登录会话已撤销。");
            render();
          } catch (error) {
            toast(errorMessage(error), "error");
            button.disabled = false;
          }
        });
      });

    root
      .querySelectorAll<HTMLButtonElement>("[data-toggle-account]")
      .forEach((button) => {
        button.addEventListener("click", async () => {
          const userId = button.dataset.toggleAccount;
          const account = data.accounts.find(({ id }) => id === userId);
          if (!userId || !account) return;
          const nextState = account.state === "active" ? "disabled" : "active";
          const confirmation = administratorConfirmation(
            nextState === "active" ? "重新启用人员账号" : "停用人员账号",
          );
          if (!confirmation) return;
          button.disabled = true;
          try {
            const updated = await api.updateAccountState(
              userId,
              nextState,
              confirmation.currentPassword,
              confirmation.reason,
            );
            data.accounts = data.accounts.map((item) =>
              item.id === updated.id ? updated : item,
            );
            toast(nextState === "active" ? "账号已启用。" : "账号已停用。");
            render();
          } catch (error) {
            toast(errorMessage(error), "error");
            button.disabled = false;
          }
        });
      });

    root
      .querySelector<HTMLFormElement>("#special-process-form")
      ?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.currentTarget as HTMLFormElement;
        const userId = String(new FormData(form).get("userId") ?? "");
        const button = form.querySelector<HTMLButtonElement>(
          "button[type=submit]",
        );
        if (button) button.disabled = true;
        try {
          const response = await api.updateSpecialProcessDelegate(userId);
          data.specialProcess.delegate = response.delegate;
          toast("特殊工序负责人已更新；管理员决定权保持不变。");
          render();
        } catch (error) {
          toast(errorMessage(error), "error");
          if (button) button.disabled = false;
        }
      });

    root
      .querySelectorAll<HTMLElement>("[data-edit-customer]")
      .forEach((button) => {
        button.addEventListener("click", () => {
          beginCustomerEdit(button.dataset.editCustomer);
        });
      });

    root.querySelectorAll<HTMLElement>("[data-customer-row]").forEach((row) => {
      row.addEventListener("click", (event) => {
        const target = event.target;
        if (
          target instanceof Element &&
          target.closest("button, a, input, select, textarea")
        ) {
          return;
        }
        beginCustomerEdit(row.dataset.customerRow);
      });
      row.addEventListener("keydown", (event) => {
        if (event.target !== row || !isCustomerRowActivationKey(event.key)) {
          return;
        }
        event.preventDefault();
        beginCustomerEdit(row.dataset.customerRow);
      });
    });

    const customerWorkspaceRoot = root.querySelector<HTMLElement>(
      "#customer-master-workspace",
    );
    if (customerWorkspaceRoot && editingCustomerId) {
      void mountCustomerWorkspace({
        customerId: editingCustomerId,
        onCustomerUpdated: (updated) => {
          const index = customers.findIndex(({ id }) => id === updated.id);
          if (index < 0) return;
          customers.splice(index, 1, { ...customers[index], ...updated });
        },
        root: customerWorkspaceRoot,
        toast,
      });
    }

    root
      .querySelectorAll<HTMLElement>("[data-new-profile]")
      .forEach((button) => {
        button.addEventListener("click", () => {
          editingProfileId = null;
          render();
        });
      });
    root
      .querySelectorAll<HTMLElement>("[data-edit-profile]")
      .forEach((button) => {
        button.addEventListener("click", () => {
          editingProfileId = button.dataset.editProfile ?? null;
          render();
          root
            .querySelector("#trade-profile-form")
            ?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      });

    root
      .querySelector<HTMLFormElement>("#trade-profile-form")
      ?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.currentTarget as HTMLFormElement;
        const values = new FormData(form);
        const profile = data.tradeProfiles.find(
          ({ id }) => id === form.dataset.profileId,
        );
        const submit = form.querySelector<HTMLButtonElement>(
          "button[type=submit]",
        );
        if (submit) submit.disabled = true;
        try {
          if (profile) {
            const updated = await api.updateTradeProfile(
              profile.id,
              profileDataFromForm(values),
              profile.version,
              String(values.get("reason") ?? "后台管理维护主体资料"),
              profile.active,
              profile.isDefault,
            );
            data.tradeProfiles = data.tradeProfiles.map((item) =>
              item.id === updated.id ? updated : item,
            );
            toast("主体资料已更新。");
          } else {
            const kind = String(values.get("kind")) as TradeProfile["kind"];
            const customerId = String(values.get("customerId") ?? "") || null;
            if (kind !== "company" && !customerId) {
              throw new Error("客户主体和收货人必须选择所属客户。");
            }
            const created = await api.createTradeProfile(
              kind,
              kind === "company" ? null : customerId,
              profileDataFromForm(values),
              String(values.get("reason") ?? "后台管理维护我方主体资料"),
            );
            data.tradeProfiles = [...data.tradeProfiles, created];
            toast("主体资料已新增。");
          }
          editingProfileId = null;
          render();
        } catch (error) {
          toast(errorMessage(error), "error");
          if (submit) submit.disabled = false;
        }
      });
  };

  render();
}
