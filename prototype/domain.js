export function validateQuantityUpdate({ current, upstreamLimit, addition }) {
  const normalizedCurrent = Number(current);
  const normalizedLimit = Number(upstreamLimit);
  const normalizedAddition = Number(addition);

  if (!Number.isFinite(normalizedAddition) || normalizedAddition <= 0) {
    return {
      valid: false,
      code: "INVALID_ADDITION",
      message: "请输入本次新增完成数量。",
      total: normalizedCurrent,
    };
  }

  const total = normalizedCurrent + normalizedAddition;
  const maxAddition = Math.max(0, normalizedLimit - normalizedCurrent);
  if (total > normalizedLimit) {
    return {
      valid: false,
      code: "UPSTREAM_LIMIT",
      message: `超过上游可用数量，最多还可新增 ${maxAddition} 件。`,
      total,
      maxAddition,
    };
  }

  return {
    valid: true,
    code: total === normalizedLimit ? "COMPLETE" : "PARTIAL",
    message: "",
    total,
    maxAddition: normalizedLimit - total,
  };
}

export function calculateReleasedQuantity(requiredNumericValues) {
  if (!requiredNumericValues.length) return 0;
  return Math.min(...requiredNumericValues.map(Number));
}

const dateFields = {
  shipDate: "shipDate",
  orderDate: "orderDate",
  importDate: "importDate",
  latestUpdatedAt: "latestUpdatedAt",
};

export function getDateValue(po, dateType = "shipDate") {
  return po[dateFields[dateType] || dateFields.shipDate] || "";
}

export function getCustomerById(customers, customerId) {
  return customers.find((customer) => customer.id === customerId) || null;
}

export function filterPurchaseOrders(purchaseOrders, filters = {}) {
  const {
    customerId = "all",
    dateType = "shipDate",
    dateFrom = "",
    dateTo = "",
    poState = "all",
    currentStage = "all",
    owner = "all",
    statusCompletion = "all",
    query = "",
  } = filters;
  const normalizedQuery = query.trim().toLowerCase();

  return purchaseOrders.filter((po) => {
    const dateValue = getDateValue(po, dateType);
    const matchesCustomer = customerId === "all" || po.customerId === customerId;
    const matchesState = poState === "all"
      || (poState === "active" && !["review", "cancelled"].includes(po.state))
      || po.state === poState;
    const matchesStage = currentStage === "all" || po.currentStage === currentStage;
    const matchesOwner = owner === "all" || po.owner === owner;
    const values = Object.values(po.statusValues || {});
    const matchesCompletion = statusCompletion === "all"
      || (statusCompletion === "complete" && values.length > 0 && values.every((item) => item.completed))
      || (statusCompletion === "incomplete" && values.some((item) => !item.completed));
    const matchesFrom = !dateFrom || dateValue >= dateFrom;
    const matchesTo = !dateTo || dateValue <= dateTo;
    const haystack = `${po.batch} ${po.customer} ${po.poNumber} ${po.style} ${po.description} ${po.destination}`.toLowerCase();
    const matchesQuery = !normalizedQuery || haystack.includes(normalizedQuery);

    return matchesCustomer && matchesState && matchesStage && matchesOwner
      && matchesCompletion && matchesFrom && matchesTo && matchesQuery;
  });
}

export function validateDocumentSelection(template, selectedPOs) {
  if (!template) return { valid: false, code: "NO_TEMPLATE", message: "请先选择文件类型。" };
  if (!selectedPOs.length) return { valid: false, code: "NO_SELECTION", message: "请至少选择一个 PO。" };
  if (template.scope === "single" && selectedPOs.length > 1) {
    return { valid: false, code: "SINGLE_PO_ONLY", message: `${template.title}每次只能选择一个 PO。` };
  }

  const disallowed = selectedPOs.filter((po) => !template.allowedStates.includes(po.state));
  if (disallowed.length) {
    return { valid: false, code: "PO_STATE_NOT_ALLOWED", message: `有 ${disallowed.length} 个 PO 状态不符合该文件的生成条件。`, poIds: disallowed.map((po) => po.id) };
  }

  const customerIds = new Set(selectedPOs.map((po) => po.customerId));
  if (template.customerPolicy === "single" && customerIds.size > 1) {
    return { valid: false, code: "MIXED_CUSTOMERS", message: "该文件只能包含同一客户的 PO，请按客户分别生成。" };
  }

  return { valid: true, code: template.available ? "READY" : "RESERVED", message: template.available ? "可以生成文件。" : "模板已预留，可保存当前生成方案。" };
}

function formatExportValue(field, status) {
  if (status?.skipped) return "不需要";
  if (!status?.updatedAt && (status?.value == null || status?.value === false)) return "";
  if (!status || status.value == null || status.value === "") return "";
  if (field.booleanMode === "decision") return status.value ? "需要" : "不需要";
  if (field.type === "boolean") return status.value ? "完成" : "未完成";
  return field.unit ? `${status.value} ${field.unit}` : String(status.value);
}

export function buildProgressExportRows(purchaseOrders, customers, workflow) {
  return purchaseOrders.map((po) => {
    const customer = getCustomerById(customers, po.customerId);
    const row = {
      customerCode: customer?.code || "",
      customerName: customer?.name || po.customer || "",
      batch: po.batch,
      poNumber: po.poNumber,
      style: po.style,
      color: po.color,
      destination: po.destination,
      quantity: po.quantity,
      shipDate: po.shipDate,
      poState: po.stateLabel,
    };
    workflow.forEach((stage) => stage.fields.forEach((field) => {
      row[`${stage.id}.${field.id}`] = formatExportValue(field, po.statusValues?.[field.id]);
    }));
    return row;
  });
}

export function buildUpdateEventRows(purchaseOrders, customers, workflow) {
  const fieldDefinitions = new Map();
  workflow.forEach((stage) => stage.fields.forEach((field) => fieldDefinitions.set(field.id, { ...field, stageLabel: stage.label })));
  const rows = [];

  purchaseOrders.forEach((po) => {
    const customer = getCustomerById(customers, po.customerId);
    Object.entries(po.statusValues || {}).forEach(([fieldId, status]) => {
      const field = fieldDefinitions.get(fieldId);
      (status.history || []).forEach((event) => rows.push({
        customerCode: customer?.code || "",
        customerName: customer?.name || po.customer || "",
        batch: po.batch,
        poNumber: po.poNumber,
        stage: field?.stageLabel || "",
        field: field?.label || fieldId,
        oldValue: event.oldValue,
        newValue: event.newValue,
        actor: event.actor,
        updatedAt: event.at,
        note: event.note || "",
      }));
    });
  });

  return rows.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}
