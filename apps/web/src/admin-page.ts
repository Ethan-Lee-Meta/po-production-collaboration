import { ApiError, api } from "./api.js";
import {
  buildQuery,
  escapeHtml,
  formatDate,
  formatDateTime,
  formatQuantity,
  poStateLabel,
} from "./domain.js";
import type {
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
  | "customers";

type Toast = (message: string, type?: "success" | "error") => void;

interface AdminPageContext {
  customers: Customer[];
  root: HTMLElement;
  session: AuthSession;
  toast: Toast;
}

interface AdminData {
  missingTranslations: number;
  purchaseOrderNextCursor: string | null;
  purchaseOrderTotalCount: number;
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

function customerLabel(
  customerId: string | null,
  customers: Customer[],
): string {
  if (!customerId) return "我方主体";
  const customer = customers.find(({ id }) => id === customerId);
  return customer
    ? `${customer.code} · ${customer.name}`
    : `未知客户 ${customerId.slice(0, 8)}`;
}

function profileKindLabel(kind: TradeProfile["kind"]): string {
  if (kind === "company") return "我方主体";
  if (kind === "customer") return "客户主体";
  return "收货人";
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

function profileFields(
  customers: Customer[],
  profile: TradeProfile | null,
): string {
  const data = profile?.data;
  const kind = profile?.kind ?? "company";
  const customerId = profile?.customerId ?? "";
  const customerOptions = customers
    .map(
      (customer) =>
        `<option value="${customer.id}" ${customer.id === customerId ? "selected" : ""}>${escapeHtml(customer.code)} · ${escapeHtml(customer.name)}</option>`,
    )
    .join("");
  return `
    <div class="admin-form-grid">
      <label><span>资料类型</span><select name="kind" ${profile ? "disabled" : ""}><option value="company" ${kind === "company" ? "selected" : ""}>我方主体</option><option value="customer" ${kind === "customer" ? "selected" : ""}>客户主体</option><option value="consignee" ${kind === "consignee" ? "selected" : ""}>收货人</option></select></label>
      <label><span>所属客户</span><select name="customerId" ${profile ? "disabled" : ""}><option value="">不关联客户</option>${customerOptions}</select></label>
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
  const [purchaseOrders, missing, tradeProfiles, specialProcess] =
    await Promise.all([
      api.purchaseOrders(buildQuery({ limit: 100, testOnly: "true" })),
      api.missingTranslations("?limit=1000"),
      api.tradeProfiles(),
      api.specialProcessDelegate(),
    ]);
  return {
    missingTranslations: missing.items.length,
    purchaseOrderNextCursor: purchaseOrders.nextCursor ?? null,
    purchaseOrderTotalCount:
      purchaseOrders.totalCount ?? purchaseOrders.items.length,
    purchaseOrders: purchaseOrders.items,
    specialProcess,
    tradeProfiles: tradeProfiles.items,
  };
}

function tabButton(tab: AdminTab, active: AdminTab, label: string): string {
  return `<button type="button" data-admin-tab="${tab}" class="${tab === active ? "active" : ""}">${label}</button>`;
}

function overviewMarkup(data: AdminData, customers: Customer[]): string {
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
      <button type="button" data-admin-tab="test-pos"><small>测试 PO</small><strong>${data.purchaseOrderTotalCount}</strong><span>仅管理员可永久删除</span></button>
      <button type="button" data-admin-tab="profiles"><small>缺少客户主体</small><strong>${missingProfiles}</strong><span>用于发票与装箱资料</span></button>
      <button type="button" data-admin-tab="customers"><small>有效客户</small><strong>${customers.filter(({ active }) => active).length}</strong><span>客户资料总览</span></button>
    </section>
    <section class="admin-module-grid">
      <button type="button" data-admin-tab="translations"><span>01</span><div><b>中英文对照</b><small>颜色优先、款式随后，处理客户专属和公共翻译。</small></div></button>
      <button type="button" data-admin-tab="test-pos"><span>02</span><div><b>测试 PO 管理</b><small>集中查看测试数据、关联状态并执行安全删除。</small></div></button>
      <button type="button" data-admin-tab="special-process"><span>03</span><div><b>特殊工序授权</b><small>指定日常负责人；管理员本人始终保留决定权。</small></div></button>
      <button type="button" data-admin-tab="profiles"><span>04</span><div><b>主体资料</b><small>维护我方主体、客户主体与收货人资料。</small></div></button>
      <button type="button" data-admin-tab="customers"><span>05</span><div><b>客户资料</b><small>查看客户代码、名称、别名、币种与启用状态。</small></div></button>
    </section>`;
}

function testPosMarkup(data: AdminData): string {
  const items = data.purchaseOrders.filter(isTestPurchaseOrder);
  if (items.length === 0 && data.purchaseOrderTotalCount === 0) {
    return '<section class="admin-empty"><b>没有测试 PO</b><span>正式 PO 不会出现在这里，也不能被永久删除。</span></section>';
  }
  const rows = items.length
    ? items
        .map(
          (po) =>
            `<tr><td><b>${escapeHtml(po.customerCode)}</b><br /><small>${escapeHtml(po.customerName)}</small></td><td><b>${escapeHtml(po.poNumber)}</b><br /><small>${escapeHtml(po.batchNumber)}</small></td><td>${escapeHtml(po.customerStyle)}<br /><small>${escapeHtml(po.colorZh || po.colorOriginal || "—")}</small></td><td>${formatQuantity(po.orderedQuantity)}</td><td>${poStateLabel[po.state]}</td><td>${formatDateTime(po.updatedAt)}</td><td><button type="button" class="button button-danger" data-delete-test-po="${po.id}">删除测试 PO</button></td></tr>`,
        )
        .join("")
    : '<tr><td colspan="7">当前页没有记录，可继续加载下一页。</td></tr>';
  const loadMore = data.purchaseOrderNextCursor
    ? '<button type="button" class="button button-secondary" data-load-more-test-pos>继续加载测试 PO</button>'
    : "<small>已加载全部测试 PO</small>";
  return `<section class="admin-panel"><header><div><p class="section-code">TEST DATA</p><h2>测试 PO 管理</h2></div><small>已加载 ${items.length} / 共 ${data.purchaseOrderTotalCount} 张测试 PO</small></header><div class="admin-table-wrap"><table><thead><tr><th>客户</th><th>PO / 批号</th><th>款号 / 颜色</th><th>数量</th><th>状态</th><th>更新时间</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div><div class="admin-form-actions">${loadMore}</div></section>`;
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
  customers: Customer[],
  editingProfileId: string | null,
): string {
  const editing =
    data.tradeProfiles.find(({ id }) => id === editingProfileId) ?? null;
  const rows = data.tradeProfiles.length
    ? data.tradeProfiles
        .map(
          (profile) =>
            `<tr><td>${profileKindLabel(profile.kind)}</td><td><b>${escapeHtml(profile.data.legalName)}</b><br /><small>${escapeHtml(customerLabel(profile.customerId, customers))}</small></td><td>${escapeHtml(profile.data.countryCode)}</td><td>${escapeHtml(profile.data.defaultCurrency ?? "—")}</td><td>${profile.active ? "启用" : "停用"}</td><td>${formatDate(profile.updatedAt)}</td><td><button type="button" class="button button-secondary" data-edit-profile="${profile.id}">编辑</button></td></tr>`,
        )
        .join("")
    : '<tr><td colspan="7">尚未建立主体资料。</td></tr>';
  return `
    <section class="admin-split">
      <div class="admin-panel"><header><div><p class="section-code">TRADE PROFILES</p><h2>主体资料</h2></div><button type="button" class="button button-secondary" data-new-profile>新增资料</button></header><div class="admin-table-wrap"><table><thead><tr><th>类型</th><th>名称 / 客户</th><th>国家</th><th>币种</th><th>状态</th><th>更新日期</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div></div>
      <form id="trade-profile-form" class="admin-panel admin-profile-form" data-profile-id="${editing?.id ?? ""}"><header><div><p class="section-code">${editing ? "EDIT PROFILE" : "NEW PROFILE"}</p><h2>${editing ? "编辑主体资料" : "新增主体资料"}</h2></div></header>${profileFields(customers, editing)}<label><span>修改原因</span><input name="reason" value="后台管理维护主体资料" minlength="2" required /></label><div class="admin-form-actions"><button class="button button-primary" type="submit">${editing ? "保存修改" : "新增资料"}</button>${editing ? '<button class="button button-secondary" type="button" data-new-profile>取消编辑</button>' : ""}</div></form>
    </section>`;
}

function customersMarkup(
  customers: Customer[],
  profiles: TradeProfile[],
  editingCustomerId: string | null,
): string {
  const editing = customers.find(({ id }) => id === editingCustomerId) ?? null;
  const rows = customers
    .map(
      (customer) =>
        `<tr><td><b>${escapeHtml(customer.code)}</b></td><td>${escapeHtml(customer.name)}</td><td>${customer.aliases.length ? customer.aliases.map(escapeHtml).join("、") : "—"}</td><td>${escapeHtml(customer.defaultCurrency ?? "—")}</td><td>${profiles.filter(({ customerId }) => customerId === customer.id).length} 条</td><td>${customer.active ? '<span class="admin-status-on">启用</span>' : '<span class="admin-status-off">停用</span>'}</td><td><button type="button" class="button button-secondary" data-edit-customer="${customer.id}">编辑</button></td></tr>`,
    )
    .join("");
  const editor = editing
    ? `<form id="customer-maintenance-form" class="admin-panel admin-profile-form" data-customer-id="${editing.id}"><header><div><p class="section-code">EDIT CUSTOMER</p><h2>编辑客户资料</h2></div></header><div class="admin-form-grid"><label><span>客户代码</span><input value="${escapeHtml(editing.code)}" disabled /></label><label><span>客户名称 *</span><input name="name" value="${escapeHtml(editing.name)}" required maxlength="120" /></label><label class="admin-span-2"><span>客户别名</span><textarea name="aliases" placeholder="每行或用逗号分隔">${escapeHtml(editing.aliases.join("\n"))}</textarea></label><label><span>默认币种</span><input name="defaultCurrency" value="${escapeHtml(editing.defaultCurrency ?? "")}" minlength="3" maxlength="3" placeholder="GBP" /></label><label><span>启用状态</span><select name="active"><option value="true" ${editing.active ? "selected" : ""}>启用</option><option value="false" ${editing.active ? "" : "selected"}>停用</option></select></label></div><label><span>修改原因 *</span><input name="reason" value="后台管理维护客户资料" minlength="2" maxlength="500" required /></label><div class="admin-form-actions"><button class="button button-primary" type="submit">保存客户资料</button><button class="button button-secondary" type="button" data-cancel-customer>取消</button></div></form>`
    : '<section class="admin-empty"><b>选择一个客户进行维护</b><span>可修改客户名称、别名、默认币种和启用状态；所有修改都会记录版本和审计。</span></section>';
  return `<section class="admin-split"><div class="admin-panel"><header><div><p class="section-code">CUSTOMER MASTER DATA</p><h2>客户资料</h2></div><small>客户代码保持不可修改；其他资料采用版本校验并记录修改原因。</small></header><div class="admin-table-wrap"><table><thead><tr><th>客户代码</th><th>客户名称</th><th>别名</th><th>默认币种</th><th>主体资料</th><th>状态</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div></div>${editor}</section>`;
}

export async function renderAdminPage({
  customers,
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
      content = profilesMarkup(data, customers, editingProfileId);
    } else if (activeTab === "customers") {
      content = customersMarkup(
        customers,
        data.tradeProfiles,
        editingCustomerId,
      );
    }
    root.innerHTML = `
      <header class="admin-heading"><div><p class="section-code">06 · ADMINISTRATION</p><h1>后台管理</h1><p>集中处理翻译、测试数据、特殊工序权限、主体资料与客户资料。</p></div><span>${escapeHtml(session.user.displayName)}</span></header>
      <nav class="admin-tabs" aria-label="后台管理模块">
        ${tabButton("overview", activeTab, "管理首页")}
        ${tabButton("translations", activeTab, "中英文对照")}
        ${tabButton("test-pos", activeTab, "测试 PO")}
        ${tabButton("special-process", activeTab, "特殊工序授权")}
        ${tabButton("profiles", activeTab, "主体资料")}
        ${tabButton("customers", activeTab, "客户资料")}
      </nav>
      <div class="admin-content">${content}</div>`;
    bind();
  };

  const bind = (): void => {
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
      .querySelector<HTMLButtonElement>("[data-load-more-test-pos]")
      ?.addEventListener("click", async (event) => {
        const button = event.currentTarget as HTMLButtonElement;
        const cursor = data.purchaseOrderNextCursor;
        if (!cursor) return;
        button.disabled = true;
        button.textContent = "正在加载...";
        try {
          const response = await api.purchaseOrders(
            buildQuery({
              cursor,
              limit: 100,
              testOnly: "true",
            }),
          );
          const knownIds = new Set(data.purchaseOrders.map(({ id }) => id));
          data.purchaseOrders = [
            ...data.purchaseOrders,
            ...response.items.filter(({ id }) => !knownIds.has(id)),
          ];
          data.purchaseOrderNextCursor = response.nextCursor ?? null;
          data.purchaseOrderTotalCount = Math.max(
            response.totalCount ?? data.purchaseOrders.length,
            data.purchaseOrders.length,
          );
          render();
        } catch (error) {
          toast(errorMessage(error), "error");
          button.disabled = false;
          button.textContent = "继续加载测试 PO";
        }
      });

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
            data.purchaseOrderTotalCount = Math.max(
              0,
              data.purchaseOrderTotalCount - 1,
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
          editingCustomerId = button.dataset.editCustomer ?? null;
          render();
          root
            .querySelector("#customer-maintenance-form")
            ?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      });

    root
      .querySelector<HTMLElement>("[data-cancel-customer]")
      ?.addEventListener("click", () => {
        editingCustomerId = null;
        render();
      });

    root
      .querySelector<HTMLFormElement>("#customer-maintenance-form")
      ?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.currentTarget as HTMLFormElement;
        const customer = customers.find(
          ({ id }) => id === form.dataset.customerId,
        );
        if (!customer) return;
        const values = new FormData(form);
        const aliases = String(values.get("aliases") ?? "")
          .split(/[\n,，;；]+/)
          .map((value) => value.trim())
          .filter(Boolean);
        const currency = String(values.get("defaultCurrency") ?? "")
          .trim()
          .toUpperCase();
        const submit = form.querySelector<HTMLButtonElement>(
          "button[type=submit]",
        );
        if (submit) submit.disabled = true;
        try {
          const updated = await api.updateCustomer(customer.id, {
            active: values.get("active") === "true",
            aliases,
            defaultCurrency: currency || null,
            expectedVersion: customer.version,
            name: String(values.get("name") ?? "").trim(),
            reason: String(values.get("reason") ?? "").trim(),
          });
          const index = customers.findIndex(({ id }) => id === updated.id);
          if (index >= 0) customers.splice(index, 1, updated);
          editingCustomerId = null;
          toast(`客户 ${updated.code} 的资料已更新。`);
          render();
        } catch (error) {
          toast(errorMessage(error), "error");
          if (submit) submit.disabled = false;
        }
      });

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
