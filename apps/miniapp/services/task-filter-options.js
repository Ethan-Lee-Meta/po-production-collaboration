const globalTaskScopeRoles = new Set(["administrator", "sales", "viewer"]);

const stageOptions = [
  { key: "", label: "全部节点" },
  { key: "po_setup", label: "PO 建档" },
  { key: "production_order", label: "开生产单" },
  { key: "yarn_arrival", label: "毛料到厂" },
  { key: "front_finishing", label: "前整" },
  { key: "back_preparation", label: "后整前段" },
  { key: "accessories_arrival", label: "辅料到厂" },
  { key: "back_finishing", label: "后整主段" },
  { key: "special_back", label: "特殊工序前段" },
  { key: "special_front", label: "埋夹 02" },
  { key: "special_back_post", label: "特殊工序后段" },
  { key: "sales_samples", label: "样办与船头办" },
  { key: "shipping", label: "船务" },
  { key: "delivery", label: "交货" },
];

function taskScopeForRoles(roles) {
  const roleKeys = Array.isArray(roles) ? roles : [];
  return roleKeys.some((roleKey) => globalTaskScopeRoles.has(roleKey))
    ? "all"
    : "mine";
}

function taskScopeLabelForRoles(roles) {
  return taskScopeForRoles(roles) === "all"
    ? "全部 PO 与全部节点"
    : "我的岗位负责的节点";
}

module.exports = {
  stageOptions,
  taskScopeForRoles,
  taskScopeLabelForRoles,
};
