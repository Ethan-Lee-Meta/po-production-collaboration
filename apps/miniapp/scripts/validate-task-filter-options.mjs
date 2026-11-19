import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  stageOptions,
  taskScopeForRoles,
  taskScopeLabelForRoles,
} = require("../services/task-filter-options.js");

assert.deepEqual(
  stageOptions.map(({ key }) => key),
  [
    "",
    "po_setup",
    "production_order",
    "yarn_arrival",
    "front_finishing",
    "back_preparation",
    "accessories_arrival",
    "back_finishing",
    "special_back",
    "special_front",
    "special_back_post",
    "sales_samples",
    "shipping",
    "delivery",
  ],
  "小程序节点筛选必须与 V3 的 13 个生产节点顺序一致。",
);

assert.deepEqual(
  stageOptions.slice(8, 11).map(({ label }) => label),
  ["特殊工序前段", "埋夹 02", "特殊工序后段"],
  "三段特殊工序名称必须统一。",
);

assert.equal(taskScopeForRoles(["administrator"]), "all");
assert.equal(taskScopeForRoles(["sales"]), "all");
assert.equal(taskScopeForRoles(["viewer"]), "all");
assert.equal(taskScopeForRoles(["front_finishing"]), "mine");
assert.equal(taskScopeForRoles([]), "mine");
assert.equal(taskScopeLabelForRoles(["administrator"]), "全部 PO 与全部节点");
assert.equal(taskScopeLabelForRoles(["sales"]), "全部 PO 与全部节点");
assert.equal(taskScopeLabelForRoles(["viewer"]), "全部 PO 与全部节点");
assert.equal(taskScopeLabelForRoles(["front_finishing"]), "我的岗位负责的节点");

console.log("小程序节点筛选与账号范围校验通过。");
