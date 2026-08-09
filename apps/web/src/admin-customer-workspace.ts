import { ApiError, api } from "./api.js";
import { escapeHtml, formatDateTime } from "./domain.js";
import type {
  Customer,
  CustomerCandidateData,
  CustomerMasterCompleteness,
  CustomerMasterWorkspace,
  CustomerProfileCandidate,
  CustomerProfileRole,
  TradeProfile,
  TradeProfileData,
} from "./types.js";

export type CustomerWorkspaceSection =
  | "basic"
  | "billing"
  | "shipping"
  | "trade"
  | "pending"
  | "history";

type Toast = (message: string, type?: "success" | "error") => void;

interface CustomerWorkspaceContext {
  customerId: string;
  onCustomerUpdated: (customer: Customer) => void;
  root: HTMLElement;
  toast: Toast;
}

interface ProfileDraft {
  active: boolean;
  data: TradeProfileData;
  isDefault: boolean;
  profileId: string | null;
  reason: string;
  role: CustomerProfileRole;
  version: number | null;
}

const candidateFieldLabels: Record<keyof CustomerCandidateData, string> = {
  address: "完整地址",
  contactEmail: "联系邮箱",
  contactName: "联系人",
  contactPhone: "联系电话",
  countryCode: "国家代码",
  defaultCurrency: "默认币种",
  defaultIncoterm: "贸易条款",
  defaultPaymentTerms: "付款条款",
  legalName: "法定名称",
  registrationNumber: "注册号",
  taxNumber: "税号",
};

const roleLabels: Record<CustomerProfileRole, string> = {
  consignee: "收货方",
  customer: "账单主体",
  notify_party: "通知方",
};

const sectionLabels: Array<{
  key: CustomerWorkspaceSection;
  label: string;
}> = [
  { key: "basic", label: "基本资料" },
  { key: "billing", label: "开票主体" },
  { key: "shipping", label: "收货 / 通知" },
  { key: "trade", label: "贸易设置" },
  { key: "pending", label: "待审核资料" },
  { key: "history", label: "修改历史" },
];

export function customerSectionForRole(
  role: CustomerProfileRole,
): CustomerWorkspaceSection {
  return role === "customer" ? "billing" : "shipping";
}

export function groupCustomerProfiles(
  profiles: readonly TradeProfile[],
): Record<CustomerProfileRole, TradeProfile[]> {
  return {
    customer: profiles.filter(({ kind }) => kind === "customer"),
    consignee: profiles.filter(({ kind }) => kind === "consignee"),
    notify_party: profiles.filter(({ kind }) => kind === "notify_party"),
  };
}

export function customerCompletenessLabel(
  completeness: CustomerMasterCompleteness,
): string {
  if (completeness.score === 100) return "资料完整";
  if (completeness.score >= 75) return "接近完整";
  if (completeness.score >= 40) return "需要补充";
  return "资料不足";
}

export function customerCompletenessTone(
  completeness: CustomerMasterCompleteness,
): "complete" | "partial" | "empty" {
  if (completeness.score === 100) return "complete";
  return completeness.score >= 40 ? "partial" : "empty";
}

export function candidateDiff(
  current: CustomerCandidateData,
  proposed: CustomerCandidateData,
): Array<{
  current: string | null;
  field: keyof CustomerCandidateData;
  proposed: string | null;
  changed: boolean;
}> {
  return (Object.keys(proposed) as Array<keyof CustomerCandidateData>).map(
    (field) => {
      const currentValue = current[field] ?? null;
      const proposedValue = proposed[field] ?? null;
      return {
        changed:
          String(currentValue ?? "")
            .trim()
            .toLocaleLowerCase() !==
          String(proposedValue ?? "")
            .trim()
            .toLocaleLowerCase(),
        current: currentValue,
        field,
        proposed: proposedValue,
      };
    },
  );
}

export function customerConflictMessage(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const version = error.meta?.currentVersion;
  return typeof version === "number"
    ? `资料已被其他用户更新（当前版本 ${version}）。表单内容已保留，请重新加载后核对。`
    : "资料已被其他用户更新。表单内容已保留，请重新加载后核对。";
}

function nullable(value: FormDataEntryValue | null): string | null {
  const text = String(value ?? "").trim();
  return text || null;
}

function profileDataFromForm(values: FormData): TradeProfileData {
  return {
    address: String(values.get("address") ?? "").trim(),
    bankAccountName: null,
    bankAccountNumber: null,
    bankName: null,
    contactEmail: nullable(values.get("contactEmail")),
    contactName: nullable(values.get("contactName")),
    contactPhone: nullable(values.get("contactPhone")),
    countryCode: String(values.get("countryCode") ?? "")
      .trim()
      .toUpperCase(),
    defaultCurrency:
      nullable(values.get("defaultCurrency"))?.toUpperCase() ?? null,
    defaultIncoterm: nullable(values.get("defaultIncoterm")),
    defaultPaymentTerms: nullable(values.get("defaultPaymentTerms")),
    legalName: String(values.get("legalName") ?? "").trim(),
    registrationNumber: nullable(values.get("registrationNumber")),
    swiftCode: null,
    taxNumber: nullable(values.get("taxNumber")),
  };
}

function emptyProfileData(
  workspace: CustomerMasterWorkspace,
): TradeProfileData {
  return {
    address: "",
    bankAccountName: null,
    bankAccountNumber: null,
    bankName: null,
    contactEmail: null,
    contactName: null,
    contactPhone: null,
    countryCode: "",
    defaultCurrency: workspace.customer.defaultCurrency,
    defaultIncoterm: null,
    defaultPaymentTerms: null,
    legalName: workspace.customer.name,
    registrationNumber: null,
    swiftCode: null,
    taxNumber: null,
  };
}

function profileDraftFrom(
  workspace: CustomerMasterWorkspace,
  role: CustomerProfileRole,
  profile?: TradeProfile,
  copy = false,
): ProfileDraft {
  return {
    active: profile?.active ?? true,
    data: profile ? { ...profile.data } : emptyProfileData(workspace),
    isDefault: copy ? false : (profile?.isDefault ?? false),
    profileId: copy ? null : (profile?.id ?? null),
    reason: copy ? "复制现有资料建立新版本" : "后台管理维护客户主体资料",
    role,
    version: copy ? null : (profile?.version ?? null),
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : "发生未知错误。";
}

function value(value: string | null | undefined): string {
  return escapeHtml(value ?? "");
}

function profileFields(draft: ProfileDraft): string {
  const data = draft.data;
  return `<div class="customer-profile-fields">
    <label class="customer-field-wide"><span>法定名称 *</span><input name="legalName" value="${value(data.legalName)}" required maxlength="240" /></label>
    <label><span>国家代码 *</span><input name="countryCode" value="${value(data.countryCode)}" required minlength="2" maxlength="2" placeholder="GB" /></label>
    <label><span>默认币种</span><input name="defaultCurrency" value="${value(data.defaultCurrency)}" minlength="3" maxlength="3" placeholder="GBP" /></label>
    <label class="customer-field-wide"><span>完整地址 *</span><textarea name="address" required maxlength="2000">${value(data.address)}</textarea></label>
    <label><span>注册号</span><input name="registrationNumber" value="${value(data.registrationNumber)}" /></label>
    <label><span>税号 / VAT</span><input name="taxNumber" value="${value(data.taxNumber)}" /></label>
    <label><span>联系人</span><input name="contactName" value="${value(data.contactName)}" /></label>
    <label><span>联系电话</span><input name="contactPhone" value="${value(data.contactPhone)}" /></label>
    <label class="customer-field-wide"><span>联系邮箱</span><input name="contactEmail" value="${value(data.contactEmail)}" type="email" /></label>
    <label><span>贸易条款</span><input name="defaultIncoterm" value="${value(data.defaultIncoterm)}" placeholder="FOB" /></label>
    <label><span>付款条款</span><input name="defaultPaymentTerms" value="${value(data.defaultPaymentTerms)}" /></label>
    <label><span>启用状态</span><select name="active"><option value="true" ${draft.active ? "selected" : ""}>启用</option><option value="false" ${draft.active ? "" : "selected"}>停用</option></select></label>
    <label class="customer-check"><input name="isDefault" type="checkbox" ${draft.isDefault ? "checked" : ""} /><span>设为该类型默认资料</span></label>
    <label class="customer-field-wide"><span>修改原因 *</span><input name="reason" value="${value(draft.reason)}" required minlength="2" maxlength="1000" /></label>
  </div>`;
}

function profileEditor(draft: ProfileDraft | null): string {
  if (!draft) return "";
  return `<form class="customer-profile-editor" id="customer-profile-editor" data-profile-id="${draft.profileId ?? ""}" data-role="${draft.role}">
    <header><div><p>${draft.profileId ? "EDIT PARTY" : "NEW PARTY"}</p><h3>${draft.profileId ? "编辑" : "新增"}${roleLabels[draft.role]}</h3></div><button type="button" class="customer-icon-button" data-close-profile aria-label="关闭资料编辑">×</button></header>
    <div class="customer-data-boundary"><b>客户资料边界</b><span>这里只保存客户、收货方和通知方资料；供应商银行信息不会进入这里。</span></div>
    ${profileFields(draft)}
    <footer><button class="button button-primary" type="submit">${draft.profileId ? "保存资料" : "建立资料"}</button><button class="button button-secondary" type="button" data-close-profile>取消</button></footer>
  </form>`;
}

function profileCard(profile: TradeProfile): string {
  const data = profile.data;
  return `<article class="customer-profile-card ${profile.active ? "" : "is-inactive"}">
    <header><div><span>${roleLabels[profile.kind as CustomerProfileRole]}</span><h3>${escapeHtml(data.legalName)}</h3></div><div class="customer-badges">${profile.isDefault ? '<b class="is-default">默认</b>' : ""}<b>${profile.active ? "启用" : "停用"}</b></div></header>
    <address>${escapeHtml(data.address)}</address>
    <dl><div><dt>国家</dt><dd>${escapeHtml(data.countryCode)}</dd></div><div><dt>税号</dt><dd>${value(data.taxNumber) || "—"}</dd></div><div><dt>联系人</dt><dd>${value(data.contactName) || "—"}</dd></div><div><dt>币种 / 条款</dt><dd>${value(data.defaultCurrency) || "—"} · ${value(data.defaultIncoterm) || "—"}</dd></div></dl>
    <footer><button type="button" data-edit-profile="${profile.id}">编辑</button><button type="button" data-copy-profile="${profile.id}">复制</button>${profile.active && !profile.isDefault ? `<button type="button" data-default-profile="${profile.id}">设为默认</button>` : ""}${profile.active ? `<button type="button" data-deactivate-profile="${profile.id}">停用</button>` : ""}<small>v${profile.version} · ${formatDateTime(profile.updatedAt)}</small></footer>
  </article>`;
}

function profileCollection(
  profiles: readonly TradeProfile[],
  role: CustomerProfileRole,
): string {
  const items = profiles.filter(({ kind }) => kind === role);
  return `<section class="customer-role-block"><header><div><p>${role.toUpperCase()}</p><h2>${roleLabels[role]}</h2><span>${role === "customer" ? "用于商业发票与开票抬头" : role === "consignee" ? "用于装箱单和交付资料" : "用于物流与报关通知"}</span></div><button type="button" class="button button-secondary" data-new-profile="${role}">新增${roleLabels[role]}</button></header><div class="customer-profile-grid">${items.length ? items.map(profileCard).join("") : `<div class="customer-section-empty"><b>尚未建立${roleLabels[role]}</b><span>新增后可设为默认，也可为单次文件临时选择其他资料。</span></div>`}</div></section>`;
}

function basicSection(workspace: CustomerMasterWorkspace): string {
  const customer = workspace.customer;
  return `<form id="customer-basic-form" class="customer-basic-form">
    <div class="customer-section-title"><div><p>BASIC IDENTITY</p><h2>基本资料</h2></div><span>客户代码建立后不可修改</span></div>
    <div class="customer-profile-fields"><label><span>客户代码</span><input value="${escapeHtml(customer.code)}" disabled /></label><label><span>客户名称 *</span><input name="name" value="${escapeHtml(customer.name)}" required maxlength="120" /></label><label class="customer-field-wide"><span>客户别名</span><textarea name="aliases" placeholder="每行一个别名">${escapeHtml(customer.aliases.join("\n"))}</textarea></label><label><span>默认币种</span><input name="defaultCurrency" value="${value(customer.defaultCurrency)}" minlength="3" maxlength="3" placeholder="GBP" /></label><label><span>启用状态</span><select name="active"><option value="true" ${customer.active ? "selected" : ""}>启用</option><option value="false" ${customer.active ? "" : "selected"}>停用</option></select></label><label class="customer-field-wide"><span>修改原因 *</span><input name="reason" value="后台管理维护客户基本资料" minlength="2" maxlength="500" required /></label></div>
    <footer><button class="button button-primary" type="submit">保存基本资料</button></footer>
  </form>`;
}

function tradeSection(workspace: CustomerMasterWorkspace): string {
  const defaults = workspace.profiles.filter(
    ({ active, isDefault }) => active && isDefault,
  );
  return `<section><div class="customer-section-title"><div><p>TRADE DEFAULTS</p><h2>贸易设置</h2></div><span>正式生成文件前仍可为当前文件单独选择</span></div><div class="customer-trade-summary"><article><span>客户默认币种</span><strong>${value(workspace.customer.defaultCurrency) || "未设置"}</strong><small>在“基本资料”中维护</small></article>${(
    ["customer", "consignee", "notify_party"] as const
  )
    .map((role) => {
      const profile = defaults.find(({ kind }) => kind === role);
      return `<article><span>${roleLabels[role]}默认项</span><strong>${profile ? escapeHtml(profile.data.legalName) : "未设置"}</strong><small>${profile ? `${value(profile.data.defaultIncoterm) || "无贸易条款"} · ${value(profile.data.defaultPaymentTerms) || "无付款条款"}` : `前往${roleLabels[role]}资料设置`}</small></article>`;
    })
    .join(
      "",
    )}</div><div class="customer-data-boundary"><b>默认 ≠ 覆盖</b><span>这里的设置只作为新文件的默认建议；单次文件选择不会反向修改客户资料，已生成文件使用冻结快照。</span></div></section>`;
}

function sourceLabel(candidate: CustomerProfileCandidate): string {
  const locations = candidate.fieldSources.flatMap((source) => {
    const place = [
      source.sheet ? `工作表 ${source.sheet}` : null,
      source.cell ? `单元格 ${source.cell}` : null,
      source.page ? `第 ${source.page} 页` : null,
    ].filter(Boolean);
    return place.length ? [place.join(" · ")] : [];
  });
  return [candidate.sourceOriginalName, ...locations]
    .filter(Boolean)
    .join(" · ");
}

function candidateCard(
  candidate: CustomerProfileCandidate,
  profiles: readonly TradeProfile[],
  unassigned: boolean,
): string {
  const roleProfiles = profiles.filter(
    ({ active, kind }) => active && kind === candidate.role,
  );
  const current =
    roleProfiles.find(({ isDefault }) => isDefault)?.data ??
    roleProfiles[0]?.data ??
    {};
  const rows = candidateDiff(current, candidate.proposedData)
    .map(
      ({ changed, current: currentValue, field, proposed }) =>
        `<tr class="${changed ? "is-changed" : ""}"><th>${candidateFieldLabels[field]}</th><td>${value(currentValue) || "—"}</td><td>${value(proposed) || "—"}</td></tr>`,
    )
    .join("");
  const targetOptions = roleProfiles
    .map(
      (profile) =>
        `<option value="${profile.id}" data-version="${profile.version}">${escapeHtml(profile.data.legalName)}${profile.isDefault ? "（默认）" : ""}</option>`,
    )
    .join("");
  return `<form class="customer-candidate-card" data-candidate-id="${candidate.id}" data-candidate-version="${candidate.version}" data-unassigned="${unassigned}">
    <header><div><span>${roleLabels[candidate.role]}</span><h3>${escapeHtml(String(candidate.proposedData.legalName ?? "未命名候选"))}</h3><small>${escapeHtml(sourceLabel(candidate) || "来源文件")}</small></div><strong>${Math.round(candidate.confidence * 100)}%<small>识别置信度</small></strong></header>
    <div class="customer-candidate-table"><table><thead><tr><th>字段</th><th>当前默认</th><th>来源建议</th></tr></thead><tbody>${rows}</tbody></table></div>
    <details><summary>查看来源证据</summary>${candidate.fieldSources.map((source) => `<p><b>${escapeHtml(candidateFieldLabels[source.key as keyof CustomerCandidateData] ?? source.key)}</b><span>${escapeHtml(source.sourceText ?? "未保留原文")}</span></p>`).join("")}</details>
    <div class="customer-candidate-actions"><label><span>处理原因 *</span><input name="reason" value="核对来源文件后处理客户资料候选" required minlength="2" maxlength="1000" /></label>${unassigned ? `<button class="button button-primary" type="submit" data-candidate-action="assign">分配给当前客户</button>` : `<label><span>合并到</span><select name="targetProfileId"><option value="">选择现有${roleLabels[candidate.role]}</option>${targetOptions}</select></label><label class="customer-check"><input type="checkbox" name="isDefault" /><span>设为默认</span></label><div><button class="button button-primary" type="submit" data-candidate-action="accept">接受为新资料</button>${targetOptions ? '<button class="button button-secondary" type="submit" data-candidate-action="merge">合并到现有资料</button>' : ""}<button class="button button-secondary" type="submit" data-candidate-action="reject">拒绝</button></div>`}</div>
  </form>`;
}

function pendingSection(
  workspace: CustomerMasterWorkspace,
  unassigned: readonly CustomerProfileCandidate[],
): string {
  const candidates = workspace.candidates;
  return `<section><div class="customer-section-title"><div><p>SOURCE REVIEW</p><h2>待审核资料</h2></div><span>所有来源建议必须人工确认，不会自动覆盖正式资料</span></div><div class="customer-candidate-list">${candidates.length ? candidates.map((candidate) => candidateCard(candidate, workspace.profiles, false)).join("") : '<div class="customer-section-empty"><b>当前客户没有待审核资料</b><span>后续 PO 导入识别到明确客户字段时，会在这里显示来源与差异。</span></div>'}</div>${unassigned.length ? `<section class="customer-unassigned"><header><div><p>UNASSIGNED</p><h3>未匹配客户的候选</h3></div><span>${unassigned.length} 条</span></header>${unassigned.map((candidate) => candidateCard(candidate, workspace.profiles, true)).join("")}</section>` : ""}</section>`;
}

function historySection(workspace: CustomerMasterWorkspace): string {
  return `<section><div class="customer-section-title"><div><p>AUDIT TRAIL</p><h2>修改历史</h2></div><span>保留修改人、原因和版本变化</span></div><div class="customer-history">${workspace.history.length ? workspace.history.map((entry) => `<article><i></i><div><header><b>${escapeHtml(entry.action)}</b><time>${formatDateTime(entry.createdAt)}</time></header><p>${escapeHtml(entry.reason ?? "未填写原因")}</p><small>${escapeHtml(entry.actorName ?? "系统任务")} · ${escapeHtml(entry.entityType)}</small></div></article>`).join("") : '<div class="customer-section-empty"><b>暂无修改记录</b><span>首次维护后会在这里形成审计轨迹。</span></div>'}</div></section>`;
}

export async function mountCustomerWorkspace({
  customerId,
  onCustomerUpdated,
  root,
  toast,
}: CustomerWorkspaceContext): Promise<void> {
  let workspace: CustomerMasterWorkspace;
  let unassigned: CustomerProfileCandidate[];
  let section: CustomerWorkspaceSection = "basic";
  let draft: ProfileDraft | null = null;
  let conflict: string | null = null;

  const load = async (): Promise<void> => {
    [workspace, { items: unassigned }] = await Promise.all([
      api.customerWorkspace(customerId),
      api.unassignedCustomerCandidates(),
    ]);
  };

  try {
    root.innerHTML =
      '<div class="customer-workspace-loading"><span></span><p>正在读取完整客户资料...</p></div>';
    await load();
  } catch (error) {
    root.innerHTML = `<div class="customer-section-empty"><b>客户工作台加载失败</b><span>${escapeHtml(errorMessage(error))}</span></div>`;
    return;
  }

  const reload = async (): Promise<void> => {
    await load();
    draft = null;
    conflict = null;
    render();
  };

  const render = (): void => {
    const customer = workspace.customer;
    const tone = customerCompletenessTone(customer.completeness);
    let content = basicSection(workspace);
    if (section === "billing") {
      content = profileCollection(workspace.profiles, "customer");
    } else if (section === "shipping") {
      content = `${profileCollection(workspace.profiles, "consignee")}${profileCollection(workspace.profiles, "notify_party")}`;
    } else if (section === "trade") {
      content = tradeSection(workspace);
    } else if (section === "pending") {
      content = pendingSection(workspace, unassigned);
    } else if (section === "history") {
      content = historySection(workspace);
    }
    root.innerHTML = `<section class="customer-workspace">
      <header class="customer-workspace-hero"><div class="customer-monogram">${escapeHtml(customer.code.slice(0, 2))}</div><div><p>${escapeHtml(customer.code)} · CUSTOMER MASTER</p><h1>${escapeHtml(customer.name)}</h1><span>${customer.active ? "启用客户" : "已停用"} · v${customer.version}</span></div><div class="customer-completeness is-${tone}"><strong>${customer.completeness.score}<small>%</small></strong><span>${customerCompletenessLabel(customer.completeness)}</span><i><b style="width:${customer.completeness.score}%"></b></i></div></header>
      <nav class="customer-workspace-nav" aria-label="客户资料分区">${sectionLabels.map((item) => `<button type="button" data-customer-section="${item.key}" class="${section === item.key ? "active" : ""}">${item.label}${item.key === "pending" && customer.pendingCandidateCount ? `<b>${customer.pendingCandidateCount}</b>` : ""}</button>`).join("")}</nav>
      ${conflict ? `<div class="customer-conflict" role="alert"><div><b>检测到版本冲突</b><span>${escapeHtml(conflict)}</span></div><button class="button button-secondary" type="button" data-reload-workspace>重新加载资料</button></div>` : ""}
      <div class="customer-workspace-body">${content}</div>
      ${profileEditor(draft)}
    </section>`;
    bind();
  };

  const bind = (): void => {
    root
      .querySelectorAll<HTMLButtonElement>("[data-customer-section]")
      .forEach((button) => {
        button.addEventListener("click", () => {
          section = button.dataset.customerSection as CustomerWorkspaceSection;
          draft = null;
          conflict = null;
          render();
        });
      });
    root
      .querySelector<HTMLButtonElement>("[data-reload-workspace]")
      ?.addEventListener("click", () => void reload());
    root
      .querySelectorAll<HTMLElement>("[data-new-profile]")
      .forEach((button) => {
        button.addEventListener("click", () => {
          draft = profileDraftFrom(
            workspace,
            button.dataset.newProfile as CustomerProfileRole,
          );
          conflict = null;
          render();
        });
      });
    root
      .querySelectorAll<HTMLElement>("[data-edit-profile]")
      .forEach((button) => {
        button.addEventListener("click", () => {
          const profile = workspace.profiles.find(
            ({ id }) => id === button.dataset.editProfile,
          );
          if (!profile || profile.kind === "company") return;
          draft = profileDraftFrom(workspace, profile.kind, profile);
          conflict = null;
          render();
        });
      });
    root
      .querySelectorAll<HTMLElement>("[data-copy-profile]")
      .forEach((button) => {
        button.addEventListener("click", () => {
          const profile = workspace.profiles.find(
            ({ id }) => id === button.dataset.copyProfile,
          );
          if (!profile || profile.kind === "company") return;
          draft = profileDraftFrom(workspace, profile.kind, profile, true);
          conflict = null;
          render();
        });
      });
    root
      .querySelectorAll<HTMLElement>("[data-close-profile]")
      .forEach((button) => {
        button.addEventListener("click", () => {
          draft = null;
          conflict = null;
          render();
        });
      });
    root
      .querySelector<HTMLFormElement>("#customer-profile-editor")
      ?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.currentTarget as HTMLFormElement;
        const values = new FormData(form);
        const currentDraft = draft;
        if (!currentDraft) return;
        draft = {
          ...currentDraft,
          active: values.get("active") === "true",
          data: profileDataFromForm(values),
          isDefault: values.get("isDefault") === "on",
          reason: String(values.get("reason") ?? "").trim(),
        };
        const submit = form.querySelector<HTMLButtonElement>(
          "button[type=submit]",
        );
        if (submit) submit.disabled = true;
        try {
          if (draft.profileId && draft.version) {
            await api.updateCustomerProfile(customerId, draft.profileId, {
              active: draft.active,
              data: draft.data,
              expectedVersion: draft.version,
              isDefault: draft.isDefault,
              reason: draft.reason,
            });
            toast(`${roleLabels[draft.role]}已更新。`);
          } else {
            await api.createCustomerProfile(customerId, {
              active: draft.active,
              customerId,
              data: draft.data,
              isDefault: draft.isDefault,
              kind: draft.role,
              reason: draft.reason,
            });
            toast(`${roleLabels[draft.role]}已建立。`);
          }
          await reload();
        } catch (error) {
          conflict = customerConflictMessage(error);
          if (!conflict) toast(errorMessage(error), "error");
          render();
        }
      });

    const quickProfileUpdate = async (
      profileId: string | undefined,
      action: "default" | "deactivate",
    ): Promise<void> => {
      const profile = workspace.profiles.find(({ id }) => id === profileId);
      if (!profile) return;
      const reason = window.prompt(
        action === "default" ? "请输入设为默认的原因：" : "请输入停用原因：",
        action === "default" ? "设为客户默认资料" : "停用已不再使用的资料",
      );
      if (!reason?.trim()) return;
      try {
        await api.updateCustomerProfile(customerId, profile.id, {
          active: action === "default",
          data: profile.data,
          expectedVersion: profile.version,
          isDefault: action === "default",
          reason: reason.trim(),
        });
        toast(action === "default" ? "默认资料已切换。" : "资料已停用。");
        await reload();
      } catch (error) {
        conflict = customerConflictMessage(error);
        if (!conflict) toast(errorMessage(error), "error");
        render();
      }
    };
    root
      .querySelectorAll<HTMLElement>("[data-default-profile]")
      .forEach((button) => {
        button.addEventListener(
          "click",
          () =>
            void quickProfileUpdate(button.dataset.defaultProfile, "default"),
        );
      });
    root
      .querySelectorAll<HTMLElement>("[data-deactivate-profile]")
      .forEach((button) => {
        button.addEventListener(
          "click",
          () =>
            void quickProfileUpdate(
              button.dataset.deactivateProfile,
              "deactivate",
            ),
        );
      });

    root
      .querySelector<HTMLFormElement>("#customer-basic-form")
      ?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.currentTarget as HTMLFormElement;
        const values = new FormData(form);
        const aliases = String(values.get("aliases") ?? "")
          .split(/[\n,，;；]+/)
          .map((item) => item.trim())
          .filter(Boolean);
        try {
          const updated = await api.updateCustomer(customerId, {
            active: values.get("active") === "true",
            aliases,
            defaultCurrency:
              nullable(values.get("defaultCurrency"))?.toUpperCase() ?? null,
            expectedVersion: workspace.customer.version,
            name: String(values.get("name") ?? "").trim(),
            reason: String(values.get("reason") ?? "").trim(),
          });
          onCustomerUpdated(updated);
          toast("客户基本资料已更新。");
          await reload();
        } catch (error) {
          conflict = customerConflictMessage(error);
          if (!conflict) toast(errorMessage(error), "error");
          render();
        }
      });

    root
      .querySelectorAll<HTMLFormElement>("[data-candidate-id]")
      .forEach((form) => {
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          const submitter = (event as SubmitEvent)
            .submitter as HTMLButtonElement | null;
          const action = submitter?.dataset.candidateAction;
          const candidate = [...workspace.candidates, ...unassigned].find(
            ({ id }) => id === form.dataset.candidateId,
          );
          if (!candidate || !action) return;
          const values = new FormData(form);
          const reason = String(values.get("reason") ?? "").trim();
          const base = {
            expectedCandidateVersion: candidate.version,
            reason,
          };
          try {
            if (action === "assign") {
              await api.decideCustomerCandidate(candidate.id, {
                ...base,
                action: "assign",
                customerId,
              });
            } else if (action === "accept") {
              await api.decideCustomerCandidate(candidate.id, {
                ...base,
                action: "accept",
                customerId,
                isDefault: values.get("isDefault") === "on",
              });
            } else if (action === "reject") {
              await api.decideCustomerCandidate(candidate.id, {
                ...base,
                action: "reject",
              });
            } else {
              const targetProfileId = String(
                values.get("targetProfileId") ?? "",
              );
              const target = workspace.profiles.find(
                ({ id }) => id === targetProfileId,
              );
              if (!target) throw new Error("请先选择要合并的现有资料。");
              await api.decideCustomerCandidate(candidate.id, {
                ...base,
                action: "merge",
                customerId,
                expectedProfileVersion: target.version,
                isDefault: values.get("isDefault") === "on",
                targetProfileId,
              });
            }
            toast("候选资料已处理。正式资料和审计历史已刷新。");
            await reload();
          } catch (error) {
            conflict = customerConflictMessage(error);
            if (!conflict) toast(errorMessage(error), "error");
            render();
          }
        });
      });
  };

  render();
}
