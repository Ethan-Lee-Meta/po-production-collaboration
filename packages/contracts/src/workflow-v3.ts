import type { RoleKey } from "./identity.js";
import type { WorkflowFieldType } from "./progress.js";

export const V3_SOURCE = {
  fileName: "订单生产进度表V3.xlsx",
  sha256: "29dee583f3945052763b0b5a90c667b9e529214e7f80e1f4edb491d12c345f34",
  sourceRange: "表一!A1:BA42",
  exportRange: "表二!A1:O30",
} as const;

export const SPECIAL_PROCESS_DECISION_RESPONSIBILITY_KEY =
  "special_process_decision" as const;

export type V3AssignmentStrategy = "administrator" | "fixed" | "batch_parity";

export interface V3Responsibility {
  key: string;
  person: string;
  sourceLabel: string;
  roleKey: RoleKey;
  variant: "default" | "odd" | "even";
}

export const V3_RESPONSIBILITIES = [
  {
    key: "jeven",
    person: "Jeven",
    sourceLabel: "营业-Jeven",
    roleKey: "administrator",
    variant: "default",
  },
  {
    key: "liu_liang",
    person: "刘良",
    sourceLabel: "营业-刘良",
    roleKey: "sales",
    variant: "default",
  },
  {
    key: "xue_wangge",
    person: "薛旺革",
    sourceLabel: "毛仓-薛旺革",
    roleKey: "yarn_warehouse",
    variant: "default",
  },
  {
    key: "peng_jiawei",
    person: "彭加伟",
    sourceLabel: "前整-彭加伟-单号",
    roleKey: "front_finishing",
    variant: "odd",
  },
  {
    key: "ke_xiaojun",
    person: "柯小君",
    sourceLabel: "前整-柯小君-双号",
    roleKey: "front_finishing",
    variant: "even",
  },
  {
    key: "hong",
    person: "洪总",
    sourceLabel: "后整/洪总",
    roleKey: "back_finishing",
    variant: "default",
  },
  {
    key: "tang_debing",
    person: "唐德兵",
    sourceLabel: "辅料/唐德兵",
    roleKey: "accessories",
    variant: "default",
  },
  {
    key: "lisa",
    person: "Lisa",
    sourceLabel: "船务-lisa",
    roleKey: "shipping",
    variant: "default",
  },
] as const satisfies readonly V3Responsibility[];

export interface V3StageDefinition {
  key: string;
  label: string;
  sequence: number;
  roleKey: RoleKey;
  responsibilityKeys: readonly string[];
  sourceColumns: string;
  assignmentStrategy: V3AssignmentStrategy;
  conditional?: "special_process_required";
}

export const V3_STAGES = [
  {
    key: "po_setup",
    label: "PO 建档",
    sequence: 1,
    roleKey: "administrator",
    responsibilityKeys: ["jeven"],
    sourceColumns: "A:I",
    assignmentStrategy: "administrator",
  },
  {
    key: "production_order",
    label: "开生产单",
    sequence: 2,
    roleKey: "sales",
    responsibilityKeys: ["liu_liang"],
    sourceColumns: "J",
    assignmentStrategy: "fixed",
  },
  {
    key: "yarn_arrival",
    label: "毛料到厂",
    sequence: 3,
    roleKey: "yarn_warehouse",
    responsibilityKeys: ["xue_wangge"],
    sourceColumns: "K",
    assignmentStrategy: "fixed",
  },
  {
    key: "front_finishing",
    label: "前整",
    sequence: 4,
    roleKey: "front_finishing",
    responsibilityKeys: ["peng_jiawei", "ke_xiaojun"],
    sourceColumns: "L:S",
    assignmentStrategy: "batch_parity",
  },
  {
    key: "back_preparation",
    label: "后整前段",
    sequence: 5,
    roleKey: "back_finishing",
    responsibilityKeys: ["hong"],
    sourceColumns: "T:U",
    assignmentStrategy: "fixed",
  },
  {
    key: "accessories_arrival",
    label: "辅料到厂",
    sequence: 6,
    roleKey: "accessories",
    responsibilityKeys: ["tang_debing"],
    sourceColumns: "V",
    assignmentStrategy: "fixed",
  },
  {
    key: "back_finishing",
    label: "后整主段",
    sequence: 7,
    roleKey: "back_finishing",
    responsibilityKeys: ["hong"],
    sourceColumns: "W:AC",
    assignmentStrategy: "fixed",
  },
  {
    key: "special_back",
    label: "特殊工序前段",
    sequence: 8,
    roleKey: "back_finishing",
    responsibilityKeys: ["hong"],
    sourceColumns: "AF:AK",
    assignmentStrategy: "fixed",
    conditional: "special_process_required",
  },
  {
    key: "special_front",
    label: "埋夹 02",
    sequence: 9,
    roleKey: "front_finishing",
    responsibilityKeys: ["peng_jiawei", "ke_xiaojun"],
    sourceColumns: "AD:AE",
    assignmentStrategy: "batch_parity",
    conditional: "special_process_required",
  },
  {
    key: "special_back_post",
    label: "特殊工序后段",
    sequence: 10,
    roleKey: "back_finishing",
    responsibilityKeys: ["hong"],
    sourceColumns: "AL:AS",
    assignmentStrategy: "fixed",
    conditional: "special_process_required",
  },
  {
    key: "sales_samples",
    label: "样办与船头办",
    sequence: 11,
    roleKey: "sales",
    responsibilityKeys: ["liu_liang"],
    sourceColumns: "AT:AX",
    assignmentStrategy: "fixed",
  },
  {
    key: "shipping",
    label: "船务",
    sequence: 12,
    roleKey: "shipping",
    responsibilityKeys: ["lisa"],
    sourceColumns: "AY:AZ",
    assignmentStrategy: "fixed",
  },
  {
    key: "delivery",
    label: "交货",
    sequence: 13,
    roleKey: "back_finishing",
    responsibilityKeys: ["hong"],
    sourceColumns: "BA",
    assignmentStrategy: "fixed",
  },
] as const satisfies readonly V3StageDefinition[];

export type V3FieldVariant = "all" | "odd" | "even";

export interface V3FieldDefinition {
  key: string;
  label: string;
  column: string;
  sequence: number;
  stageKey: string;
  type: WorkflowFieldType;
  required: boolean;
  controlsRelease: boolean;
  sourceFormat: string;
  sourceRole: string;
  variant: V3FieldVariant;
  unit?: string;
}

type FieldOptions = Partial<
  Pick<
    V3FieldDefinition,
    "required" | "controlsRelease" | "variant" | "unit"
  >
>;

function field(
  key: string,
  label: string,
  column: string,
  stageKey: string,
  type: WorkflowFieldType,
  sourceFormat: string,
  sourceRole: string,
  options: FieldOptions = {},
): Omit<V3FieldDefinition, "sequence"> {
  return {
    key,
    label,
    column,
    stageKey,
    type,
    required: options.required ?? true,
    controlsRelease: options.controlsRelease ?? false,
    sourceFormat,
    sourceRole,
    variant: options.variant ?? "all",
    ...(options.unit ? { unit: options.unit } : {}),
  };
}

export const V3_FIELDS = [
  field("image", "图片", "A", "po_setup", "image", "格式", "营业-Jeven", { required: false }),
  field("factory_number", "本厂批号", "B", "po_setup", "text", "", "营业-Jeven"),
  field("po_number", "合同号", "C", "po_setup", "text", "", "营业-Jeven"),
  field("item_number", "客款号", "D", "po_setup", "text", "", "营业-Jeven"),
  field("order_quantity", "订单数量", "E", "po_setup", "number", "数字", "营业-Jeven", { unit: "件" }),
  field("color", "颜色", "F", "po_setup", "text", "", "营业-Jeven"),
  field("freight_method", "出货方式", "G", "po_setup", "text", "", "营业-Jeven"),
  field("ex_factory_date", "货期", "H", "po_setup", "text", "", "营业-Jeven"),
  field("order_received_at", "收到订单时间", "I", "po_setup", "text", "", "营业-Jeven"),
  field("production_order_opened_at", "开生产单时间", "J", "production_order", "text", "", "营业-刘良"),
  field("yarn_arrived_at", "毛料到厂时间", "K", "yarn_arrival", "text", "", "毛仓-薛旺革"),
  field("front_odd_knitting_order_at", "发织单时间", "L", "front_finishing", "text", "", "前整-彭加伟-单号", { variant: "odd" }),
  field("front_odd_machine_sample_at", "开机办时间", "M", "front_finishing", "text", "", "前整-彭加伟-单号", { variant: "odd" }),
  field("front_odd_knitting_quantity", "织片/工厂名", "N", "front_finishing", "number", "数字", "前整-彭加伟-单号", { controlsRelease: true, variant: "odd", unit: "件" }),
  field("front_odd_linking_quantity", "缝挑/工厂名", "O", "front_finishing", "number", "数字", "前整-彭加伟-单号", { controlsRelease: true, variant: "odd", unit: "件" }),
  field("front_even_knitting_order_at", "发织单时间", "P", "front_finishing", "text", "", "前整-柯小君-双号", { variant: "even" }),
  field("front_even_machine_sample_at", "开机办时间", "Q", "front_finishing", "text", "", "前整-柯小君-双号", { variant: "even" }),
  field("front_even_knitting_quantity", "织片/工厂名", "R", "front_finishing", "number", "数字", "前整-柯小君-双号", { controlsRelease: true, variant: "even", unit: "件" }),
  field("front_even_linking_quantity", "缝挑/工厂名", "S", "front_finishing", "number", "数字", "前整-柯小君-双号", { controlsRelease: true, variant: "even", unit: "件" }),
  field("washing_quantity", "洗水/工厂名", "T", "back_preparation", "number", "数字", "后整/洪总", { controlsRelease: true, unit: "件" }),
  field("size_sorting_01", "分码 01", "U", "back_preparation", "boolean", "未完成/完成", "后整/洪总"),
  field("accessories_arrived_at", "辅料到厂时间", "V", "accessories_arrival", "datetime", "时间节点", "辅料/唐德兵"),
  field("label_attached_01", "车唛", "W", "back_finishing", "boolean", "未完成/完成", "后整/洪总"),
  field("initial_inspection_01_quantity", "初查 01", "X", "back_finishing", "number", "数字", "后整/洪总", { controlsRelease: true, unit: "件" }),
  field("mending_01_quantity", "补衣 01", "Y", "back_finishing", "number", "数字", "后整/洪总", { controlsRelease: true, unit: "件" }),
  field("ironing_01_quantity", "烫衣 01", "Z", "back_finishing", "number", "数字", "后整/洪总", { controlsRelease: true, unit: "件" }),
  field("final_inspection_01_quantity", "总查", "AA", "back_finishing", "number", "数字", "后整/洪总", { controlsRelease: true, unit: "件" }),
  field("quality_inspection_01_quantity", "质检", "AB", "back_finishing", "number", "数字", "后整/洪总", { controlsRelease: true, unit: "件" }),
  field("packing_01_quantity", "包装", "AC", "back_finishing", "number", "数字", "后整/洪总", { controlsRelease: true, unit: "件" }),
  field("bury_seam_02_odd_quantity", "埋夹 02", "AD", "special_front", "number", "数字", "前整-彭加伟-单号", { controlsRelease: true, variant: "odd", unit: "件" }),
  field("bury_seam_02_even_quantity", "埋夹 02", "AE", "special_front", "number", "数字", "前整-柯小君-双号", { controlsRelease: true, variant: "even", unit: "件" }),
  field("checking_repair_02_quantity", "查补 02", "AF", "special_back", "number", "数字", "后整/洪总", { controlsRelease: true, unit: "件" }),
  field("blank_ironing_02_quantity", "烫胚 02", "AG", "special_back", "number", "数字", "后整/洪总", { controlsRelease: true, unit: "件" }),
  field("seam_removal_02_quantity", "拆夹 02", "AH", "special_back", "number", "数字", "后整/洪总", { controlsRelease: true, unit: "件" }),
  field("special_process_factory", "特殊工序/工厂名", "AI", "special_back", "text", "", "后整/洪总"),
  field("special_process_sent_at", "特殊工序发出时间", "AJ", "special_back", "text", "", "后整/洪总"),
  field("special_process_completed_at", "特殊工序完成时间", "AK", "special_back", "text", "", "后整/洪总"),
  field("size_sorting_02", "分码 02", "AL", "special_back_post", "boolean", "未完成/完成", "后整/洪总"),
  field("label_attached_02", "车唛 02", "AM", "special_back_post", "boolean", "未完成/完成", "后整/洪总"),
  field("initial_inspection_02_quantity", "初查 02", "AN", "special_back_post", "number", "数字", "后整/洪总", { controlsRelease: true, unit: "件" }),
  field("mending_02_quantity", "补衣 02", "AO", "special_back_post", "number", "数字", "后整/洪总", { controlsRelease: true, unit: "件" }),
  field("ironing_02_quantity", "烫衣 02", "AP", "special_back_post", "number", "数字", "后整/洪总", { controlsRelease: true, unit: "件" }),
  field("final_inspection_02_quantity", "总查 02", "AQ", "special_back_post", "number", "数字", "后整/洪总", { controlsRelease: true, unit: "件" }),
  field("quality_inspection_02_quantity", "质检 02", "AR", "special_back_post", "number", "数字", "后整/洪总", { controlsRelease: true, unit: "件" }),
  field("packing_02_quantity", "包装 02", "AS", "special_back_post", "number", "数字", "后整/洪总", { controlsRelease: true, unit: "件" }),
  field("test_sample_date", "测试办", "AT", "sales_samples", "date", "日期", "营业-刘良"),
  field("meeting_sample_date", "开会办", "AU", "sales_samples", "date", "日期", "营业-刘良"),
  field("photo_sample_date", "影像办", "AV", "sales_samples", "date", "日期", "营业-刘良"),
  field("shipment_sample_sent_date", "船头办发出时间", "AW", "sales_samples", "date", "日期", "营业-刘良"),
  field("shipment_sample_ok_date", "船头办OK时间", "AX", "sales_samples", "date", "日期", "营业-刘良"),
  field("booking_date", "订舱时间", "AY", "shipping", "date", "日期", "船务-lisa"),
  field("asn_so_date", "ASN/SO时间", "AZ", "shipping", "date", "日期", "船务-lisa"),
  field("delivery_date", "交货时间", "BA", "delivery", "date", "日期", "洪总"),
].map((definition, index) => ({
  ...definition,
  sequence: index + 1,
})) satisfies readonly V3FieldDefinition[];

export const V3_EXPORT_COLUMNS = [
  "Image",
  "Factory No.",
  "PO No.",
  "ITEM No.",
  "QTY",
  "Color",
  "SEA/AIR",
  "XF DATE",
  "Description",
  "Current Progress",
  "Current Role",
  "Current Node",
  "Last Updated",
  "Comments Summary",
  "New Comments",
] as const;
