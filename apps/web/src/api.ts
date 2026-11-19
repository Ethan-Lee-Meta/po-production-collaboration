import "./import-style-image-review.js";

import {
  applyImportStyleImageDecisions,
  registerImportSourceFile,
} from "./import-style-image-review-domain.js";
import { collectCursorPages } from "./pagination.js";
import type { PurchaseOrderInsights } from "./purchase-order-insights.js";
import { installPurchaseOrderInsights } from "./purchase-order-insights-ui.js";
import { reportNetworkFailure } from "./runtime-error-reporter.js";
import type {
  AccountUser,
  AuditLogPage,
  AuthSession,
  BackupStatus,
  BusinessDocumentTemplateKey,
  CommentImportStatus,
  Customer,
  CustomerMasterWorkspace,
  CustomerProfileCandidate,
  CustomerProfileCandidateDecision,
  DocumentPreflightResult,
  DocumentTemplateKey,
  GenerationBatch,
  ListResponse,
  MissingTranslation,
  OverviewSummary,
  ProgressExportFilters,
  PurchaseOrder,
  PurchaseOrderDocumentData,
  PurchaseOrderDocumentDataRecord,
  PurchaseOrderProgress,
  SourceFileRecord,
  SpecialProcessDelegateResponse,
  TradeProfile,
  TradeProfileData,
  WorkflowTask,
  WorkflowTaskDetail,
} from "./types.js";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
    readonly meta?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function cookie(name: string): string | null {
  const prefix = `${encodeURIComponent(name)}=`;
  const item = document.cookie
    .split("; ")
    .find((value) => value.startsWith(prefix));
  return item ? decodeURIComponent(item.slice(prefix.length)) : null;
}

function csrfToken(): string | null {
  return cookie("__Host-po_csrf") ?? cookie("po_csrf");
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  headers.set("x-client-kind", "web");
  const method = (init.method ?? "GET").toUpperCase();
  if (!(init.body instanceof FormData) && init.body !== undefined) {
    headers.set("content-type", "application/json");
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    const csrf = csrfToken();
    if (csrf) headers.set("x-csrf-token", csrf);
  }
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      ...init,
      credentials: "same-origin",
      headers,
    });
  } catch (error) {
    reportNetworkFailure(path, error);
    throw error;
  }
  if (response.status === 204) return undefined as T;
  const payload = (await response.json().catch(() => null)) as
    | {
        code?: string;
        detail?: string;
        message?: string;
        meta?: Record<string, unknown>;
      }
    | T
    | null;
  if (!response.ok) {
    const problem = payload as {
      code?: string;
      detail?: string;
      message?: string;
      meta?: Record<string, unknown>;
    } | null;
    throw new ApiError(
      problem?.detail ?? problem?.message ?? "请求失败，请稍后重试。",
      problem?.code ?? "REQUEST_FAILED",
      response.status,
      problem?.meta,
    );
  }
  return payload as T;
}

function requestAllPages<T>(path: string): Promise<ListResponse<T>> {
  return collectCursorPages(path, (pagePath) =>
    request<ListResponse<T>>(pagePath),
  );
}

function json(method: string, body: unknown): RequestInit {
  return { method, body: JSON.stringify(body) };
}

async function registeredImports(
  query = "",
): Promise<ListResponse<SourceFileRecord>> {
  const response = await requestAllPages<SourceFileRecord>(`/imports${query}`);
  response.items.forEach(registerImportSourceFile);
  return response;
}

async function registeredImport(id: string): Promise<SourceFileRecord> {
  return registerImportSourceFile(
    await request<SourceFileRecord>(`/imports/${id}`),
  );
}

export const api = {
  session: () => request<AuthSession>("/auth/session"),
  login: (username: string, password: string, rememberMe = false) =>
    request<AuthSession>(
      "/auth/login",
      json("POST", { password, rememberMe, username }),
    ),
  logout: () => request<void>("/auth/logout", { method: "POST" }),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<void>(
      "/account/password",
      json("PUT", { currentPassword, newPassword }),
    ),
  accountUsers: () => request<ListResponse<AccountUser>>("/admin/users"),
  auditEvents: (query = "") =>
    request<AuditLogPage>(`/admin/audit-events${query}`),
  backupStatus: () => request<BackupStatus>("/admin/backup-status"),
  resetAccountPassword: (
    userId: string,
    currentPassword: string,
    reason: string,
  ) =>
    request<{ temporaryPassword: string }>(
      `/admin/users/${userId}/reset-password`,
      json("POST", { currentPassword, reason }),
    ),
  updateAccountState: (
    userId: string,
    state: AccountUser["state"],
    currentPassword: string,
    reason: string,
  ) =>
    request<AccountUser>(
      `/admin/users/${userId}/state`,
      json("PUT", { currentPassword, reason, state }),
    ),
  revokeAccountSessions: (
    userId: string,
    currentPassword: string,
    reason: string,
  ) =>
    request<void>(
      `/admin/users/${userId}/revoke-sessions`,
      json("POST", { currentPassword, reason }),
    ),
  customers: () => request<ListResponse<Customer>>("/customers"),
  overview: () => request<OverviewSummary>("/overview"),
  updateCustomer: (
    id: string,
    body: {
      active: boolean;
      aliases: string[];
      defaultCurrency: string | null;
      expectedVersion: number;
      name: string;
      reason: string;
    },
  ) => request<Customer>(`/customers/${id}`, json("PUT", body)),
  customerWorkspace: (customerId: string) =>
    request<CustomerMasterWorkspace>(`/customers/${customerId}/workspace`),
  unassignedCustomerCandidates: () =>
    request<ListResponse<CustomerProfileCandidate>>(
      "/customer-profile-candidates/unassigned",
    ),
  createCustomerProfile: (
    customerId: string,
    body: {
      active: boolean;
      customerId: string;
      data: TradeProfileData;
      isDefault: boolean;
      kind: Exclude<TradeProfile["kind"], "company">;
      reason: string;
    },
  ) =>
    request<TradeProfile>(
      `/customers/${customerId}/profiles`,
      json("POST", body),
    ),
  updateCustomerProfile: (
    customerId: string,
    profileId: string,
    body: {
      active: boolean;
      data: TradeProfileData;
      expectedVersion: number;
      isDefault: boolean;
      reason: string;
    },
  ) =>
    request<TradeProfile>(
      `/customers/${customerId}/profiles/${profileId}`,
      json("PUT", body),
    ),
  decideCustomerCandidate: (
    candidateId: string,
    body: CustomerProfileCandidateDecision,
  ) =>
    request<{
      candidate: CustomerProfileCandidate;
      profile: TradeProfile | null;
    }>(
      `/customer-profile-candidates/${candidateId}/decision`,
      json("POST", body),
    ),
  missingTranslations: (query = "") =>
    request<ListResponse<MissingTranslation>>(`/translations/missing${query}`),
  specialProcessDelegate: () =>
    request<SpecialProcessDelegateResponse>(
      "/workflow/special-process-delegate",
    ),
  updateSpecialProcessDelegate: (userId: string) =>
    request<{ delegate: SpecialProcessDelegateResponse["delegate"] }>(
      "/workflow/special-process-delegate",
      json("PUT", { userId }),
    ),
  purchaseOrders: (query = "") =>
    requestAllPages<PurchaseOrder>(`/purchase-orders${query}`),
  purchaseOrder: (id: string) =>
    request<PurchaseOrder>(`/purchase-orders/${id}`),
  purchaseOrderInsights: (id: string) =>
    request<PurchaseOrderInsights>(`/purchase-orders/${id}/insights`),
  createPurchaseOrder: (body: Record<string, unknown>) =>
    request<PurchaseOrder>("/purchase-orders", json("POST", body)),
  updatePurchaseOrder: (id: string, body: Record<string, unknown>) =>
    request<PurchaseOrder>(
      `/purchase-orders/${id}/versions`,
      json("POST", body),
    ),
  updateShippingDate: (id: string, body: Record<string, unknown>) =>
    request<PurchaseOrder>(
      `/purchase-orders/${id}/shipping-date`,
      json("PATCH", body),
    ),
  cancelPurchaseOrder: (id: string, body: Record<string, unknown>) =>
    request<PurchaseOrder>(`/purchase-orders/${id}/cancel`, json("POST", body)),
  deleteTestPurchaseOrder: (id: string, body: Record<string, unknown>) =>
    request<{ deleted: true; deletedFileCount: number; poNumber: string }>(
      `/purchase-orders/${id}/test`,
      json("DELETE", body),
    ),
  activateWorkflow: (id: string, expectedRowVersion: number) =>
    request(
      `/purchase-orders/${id}/workflow/activate`,
      json("POST", { expectedRowVersion }),
    ),
  tasks: (query: string) =>
    requestAllPages<WorkflowTask>(`/workflow-tasks${query}`),
  task: (id: string) => request<WorkflowTaskDetail>(`/workflow-tasks/${id}`),
  reviewProgressCorrection: (
    id: string,
    decision: "approve" | "reject",
    note: string,
  ) =>
    request<{ id: string; status: string }>(
      `/progress-corrections/${id}/review`,
      json("POST", { decision, note }),
    ),
  purchaseOrderProgress: (id: string) =>
    request<PurchaseOrderProgress>(`/purchase-orders/${id}/progress`),
  purchaseOrderTimeline: (id: string) =>
    request<Pick<AuditLogPage, "items" | "total">>(
      `/purchase-orders/${id}/timeline`,
    ),
  imports: registeredImports,
  import: registeredImport,
  importBatchNumberContext: (
    drafts: readonly {
      customerCode?: string | undefined;
      poNumber?: string | undefined;
    }[],
  ) =>
    request<{
      nextBatchNumber: string;
      existingOrders: {
        customerCode: string;
        poNumber: string;
        batchNumber: string;
      }[];
    }>("/imports/batch-number-context", {
      method: "POST",
      body: JSON.stringify({ drafts }),
    }),
  acceptImport: async (id: string, body: Record<string, unknown>) => {
    const result = await request<{
      activatedPurchaseOrderIds: string[];
      activationFailures: Array<{ purchaseOrderId: string; message: string }>;
      styleImageFailures?: Array<{ purchaseOrderId: string; message: string }>;
      purchaseOrderIds: string[];
      sourceFile: SourceFileRecord;
    }>(
      `/imports/${id}/accept`,
      json("POST", applyImportStyleImageDecisions(id, body)),
    );
    registerImportSourceFile(result.sourceFile);
    return result;
  },
  documents: (query = "") =>
    requestAllPages<GenerationBatch>(`/documents${query}`),
  document: (id: string) => request<GenerationBatch>(`/documents/${id}`),
  generateDocument: (
    templateKey: DocumentTemplateKey,
    purchaseOrderIds: string[],
    filters: Record<string, unknown>,
  ) =>
    request<GenerationBatch>(
      "/documents",
      json("POST", { filters, purchaseOrderIds, templateKey }),
    ),
  generateProgressDocument: (filters: ProgressExportFilters) =>
    request<GenerationBatch>(
      "/documents/progress",
      json("POST", { filters, templateKey: "internal-progress-v1" }),
    ),
  documentDataSelection: (purchaseOrderIds: string[]) =>
    request<ListResponse<PurchaseOrderDocumentDataRecord>>(
      "/documents/data/selection",
      json("POST", { purchaseOrderIds }),
    ),
  updateDocumentData: (
    purchaseOrderId: string,
    data: PurchaseOrderDocumentData,
    expectedVersion: number,
    reason: string,
  ) =>
    request<PurchaseOrderDocumentDataRecord>(
      `/purchase-orders/${purchaseOrderId}/document-data`,
      json("PUT", { data, expectedVersion, reason }),
    ),
  applyDocumentDefaults: (
    purchaseOrderIds: string[],
    defaults: Partial<PurchaseOrderDocumentData>,
    reason: string,
  ) =>
    request<ListResponse<PurchaseOrderDocumentDataRecord>>(
      "/documents/data/bulk",
      json("POST", { defaults, purchaseOrderIds, reason }),
    ),
  preflightDocument: (
    templateKey: BusinessDocumentTemplateKey,
    purchaseOrderIds: string[],
  ) =>
    request<DocumentPreflightResult>(
      "/documents/preflight",
      json("POST", { purchaseOrderIds, templateKey }),
    ),
  tradeProfiles: (query = "") =>
    request<ListResponse<TradeProfile>>(`/trade-profiles${query}`),
  createTradeProfile: (
    kind: TradeProfile["kind"],
    customerId: string | null,
    data: TradeProfileData,
    reason: string,
  ) =>
    request<TradeProfile>(
      "/trade-profiles",
      json("POST", {
        active: true,
        customerId,
        data,
        isDefault: false,
        kind,
        reason,
      }),
    ),
  updateTradeProfile: (
    id: string,
    data: TradeProfileData,
    expectedVersion: number,
    reason: string,
    active: boolean,
    isDefault: boolean,
  ) =>
    request<TradeProfile>(
      `/trade-profiles/${id}`,
      json("PUT", {
        active,
        data,
        expectedVersion,
        isDefault,
        reason,
      }),
    ),
  importComments: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<{
      duplicate: boolean;
      id: string;
      importedCount: number | null;
      state: CommentImportStatus["state"];
    }>("/documents/comments/import", { body: form, method: "POST" });
  },
  commentImportStatus: (id: string) =>
    request<CommentImportStatus>(`/documents/comments/imports/${id}`),
  upload: async (file: File) => {
    const form = new FormData();
    form.append("file", file);
    const result = await request<{
      jobId: string;
      sourceFile: SourceFileRecord;
    }>("/imports", {
      method: "POST",
      body: form,
    });
    registerImportSourceFile(result.sourceFile);
    return result;
  },
};

if (typeof document !== "undefined") {
  installPurchaseOrderInsights((purchaseOrderId) =>
    api.purchaseOrderInsights(purchaseOrderId),
  );
}
