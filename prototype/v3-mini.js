function field(
  id,
  label,
  type = "text",
  { required = true, releaseGate = false, unit = "", column = "" } = {},
) {
  return { id, label, type, required, releaseGate, unit, column };
}

export const miniRoles = [
  {
    key: "jeven",
    name: "Jeven",
    responsibility: "营业 / 管理员",
    initials: "J",
    roleKey: "administrator",
  },
  {
    key: "liu_liang",
    name: "刘良",
    responsibility: "营业",
    initials: "刘",
    roleKey: "sales",
  },
  {
    key: "xue_wangge",
    name: "薛旺革",
    responsibility: "毛仓",
    initials: "薛",
    roleKey: "yarn_warehouse",
  },
  {
    key: "peng_jiawei",
    name: "彭加伟",
    responsibility: "前整 / 单号",
    initials: "彭",
    roleKey: "front_finishing",
  },
  {
    key: "ke_xiaojun",
    name: "柯小君",
    responsibility: "前整 / 双号",
    initials: "柯",
    roleKey: "front_finishing",
  },
  {
    key: "hong",
    name: "洪总",
    responsibility: "后整",
    initials: "洪",
    roleKey: "back_finishing",
  },
  {
    key: "tang_debing",
    name: "唐德兵",
    responsibility: "辅料",
    initials: "唐",
    roleKey: "accessories",
  },
  {
    key: "lisa",
    name: "Lisa",
    responsibility: "船务",
    initials: "L",
    roleKey: "shipping",
  },
];

export const miniTasks = [
  {
    id: "mini-po-setup",
    roleKey: "jeven",
    poId: "po-1092",
    stageKey: "po_setup",
    stageLabel: "PO 建档",
    sequence: 1,
    state: "ready",
    stateLabel: "待核对",
    done: 0,
    limit: 520,
    fields: [
      field("image", "图片", "image", { required: false, column: "A" }),
      field("factory_number", "本厂批号", "text", { column: "B" }),
      field("po_number", "合同号", "text", { column: "C" }),
      field("item_number", "客款号", "text", { column: "D" }),
      field("order_quantity", "订单数量", "number", {
        unit: "件",
        column: "E",
      }),
      field("color", "颜色", "text", { column: "F" }),
      field("freight_method", "出货方式", "text", { column: "G" }),
      field("ex_factory_date", "货期", "text", { column: "H" }),
      field("order_received_at", "收到订单时间", "text", { column: "I" }),
    ],
  },
  {
    id: "mini-production-order",
    roleKey: "liu_liang",
    poId: "po-1090",
    stageKey: "production_order",
    stageLabel: "开生产单",
    sequence: 2,
    state: "ready",
    stateLabel: "可处理",
    done: 0,
    limit: 450,
    fields: [
      field("production_order_opened_at", "开生产单时间", "text", {
        column: "J",
      }),
    ],
  },
  {
    id: "mini-yarn-arrival",
    roleKey: "xue_wangge",
    poId: "po-1090",
    stageKey: "yarn_arrival",
    stageLabel: "毛料到厂",
    sequence: 3,
    state: "ready",
    stateLabel: "可处理",
    done: 0,
    limit: 450,
    fields: [field("yarn_arrived_at", "毛料到厂时间", "text", { column: "K" })],
  },
  {
    id: "mini-front-odd",
    roleKey: "peng_jiawei",
    poId: "po-1087",
    stageKey: "front_finishing",
    stageLabel: "前整 / 单号",
    sequence: 4,
    state: "partial",
    stateLabel: "部分完成",
    done: 700,
    limit: 1_000,
    fields: [
      field("front_odd_knitting_order_at", "发织单时间", "text", {
        column: "L",
      }),
      field("front_odd_machine_sample_at", "开机办时间", "text", {
        column: "M",
      }),
      field("front_odd_knitting_quantity", "织片/工厂名", "number", {
        releaseGate: true,
        unit: "件",
        column: "N",
      }),
      field("front_odd_linking_quantity", "缝挑/工厂名", "number", {
        releaseGate: true,
        unit: "件",
        column: "O",
      }),
    ],
  },
  {
    id: "mini-special-front-odd",
    roleKey: "peng_jiawei",
    poId: "po-1089",
    stageKey: "special_front",
    stageLabel: "埋夹 02 / 单号",
    sequence: 8,
    state: "ready",
    stateLabel: "可处理",
    done: 0,
    limit: 300,
    fields: [
      field("bury_seam_02_odd_quantity", "埋夹 02", "number", {
        releaseGate: true,
        unit: "件",
        column: "AD",
      }),
    ],
  },
  {
    id: "mini-front-even",
    roleKey: "ke_xiaojun",
    poId: "po-1088",
    stageKey: "front_finishing",
    stageLabel: "前整 / 双号",
    sequence: 4,
    state: "partial",
    stateLabel: "部分完成",
    done: 420,
    limit: 600,
    fields: [
      field("front_even_knitting_order_at", "发织单时间", "text", {
        column: "P",
      }),
      field("front_even_machine_sample_at", "开机办时间", "text", {
        column: "Q",
      }),
      field("front_even_knitting_quantity", "织片/工厂名", "number", {
        releaseGate: true,
        unit: "件",
        column: "R",
      }),
      field("front_even_linking_quantity", "缝挑/工厂名", "number", {
        releaseGate: true,
        unit: "件",
        column: "S",
      }),
    ],
  },
  {
    id: "mini-special-front-even",
    roleKey: "ke_xiaojun",
    poId: "po-1090",
    stageKey: "special_front",
    stageLabel: "埋夹 02 / 双号",
    sequence: 8,
    state: "ready",
    stateLabel: "可处理",
    done: 0,
    limit: 200,
    fields: [
      field("bury_seam_02_even_quantity", "埋夹 02", "number", {
        releaseGate: true,
        unit: "件",
        column: "AE",
      }),
    ],
  },
  {
    id: "mini-back-preparation",
    roleKey: "hong",
    poId: "po-1089",
    stageKey: "back_preparation",
    stageLabel: "后整前段",
    sequence: 5,
    state: "ready",
    stateLabel: "可处理",
    done: 0,
    limit: 300,
    fields: [
      field("washing_quantity", "洗水/工厂名", "number", {
        releaseGate: true,
        unit: "件",
        column: "T",
      }),
      field("size_sorting_01", "分码 01", "boolean", { column: "U" }),
    ],
  },
  {
    id: "mini-back-finishing",
    roleKey: "hong",
    poId: "po-1087",
    stageKey: "back_finishing",
    stageLabel: "后整主段",
    sequence: 7,
    state: "partial",
    stateLabel: "部分完成",
    done: 300,
    limit: 700,
    fields: [
      field("label_attached_01", "车唛", "boolean", { column: "W" }),
      field("initial_inspection_01_quantity", "初查 01", "number", {
        releaseGate: true,
        unit: "件",
        column: "X",
      }),
      field("mending_01_quantity", "补衣 01", "number", {
        releaseGate: true,
        unit: "件",
        column: "Y",
      }),
      field("ironing_01_quantity", "烫衣 01", "number", {
        releaseGate: true,
        unit: "件",
        column: "Z",
      }),
      field("final_inspection_01_quantity", "总查", "number", {
        releaseGate: true,
        unit: "件",
        column: "AA",
      }),
      field("quality_inspection_01_quantity", "质检", "number", {
        releaseGate: true,
        unit: "件",
        column: "AB",
      }),
      field("packing_01_quantity", "包装", "number", {
        releaseGate: true,
        unit: "件",
        column: "AC",
      }),
    ],
  },
  {
    id: "mini-special-back",
    roleKey: "hong",
    poId: "po-1088",
    stageKey: "special_back",
    stageLabel: "其他特殊工序",
    sequence: 9,
    state: "partial",
    stateLabel: "部分完成",
    done: 400,
    limit: 600,
    fields: [
      field("checking_repair_02_quantity", "查补 02", "number", {
        releaseGate: true,
        unit: "件",
        column: "AF",
      }),
      field("blank_ironing_02_quantity", "烫胚 02", "number", {
        releaseGate: true,
        unit: "件",
        column: "AG",
      }),
      field("seam_removal_02_quantity", "拆夹 02", "number", {
        releaseGate: true,
        unit: "件",
        column: "AH",
      }),
      field("special_process_factory", "特殊工序/工厂名", "text", {
        column: "AI",
      }),
      field("special_process_sent_at", "特殊工序发出时间", "text", {
        column: "AJ",
      }),
      field("special_process_completed_at", "特殊工序完成时间", "text", {
        column: "AK",
      }),
      field("size_sorting_02", "分码 02", "boolean", { column: "AL" }),
      field("label_attached_02", "车唛 02", "boolean", { column: "AM" }),
      field("initial_inspection_02_quantity", "初查 02", "number", {
        releaseGate: true,
        unit: "件",
        column: "AN",
      }),
      field("mending_02_quantity", "补衣 02", "number", {
        releaseGate: true,
        unit: "件",
        column: "AO",
      }),
      field("ironing_02_quantity", "烫衣 02", "number", {
        releaseGate: true,
        unit: "件",
        column: "AP",
      }),
      field("final_inspection_02_quantity", "总查 02", "number", {
        releaseGate: true,
        unit: "件",
        column: "AQ",
      }),
      field("quality_inspection_02_quantity", "质检 02", "number", {
        releaseGate: true,
        unit: "件",
        column: "AR",
      }),
      field("packing_02_quantity", "包装 02", "number", {
        releaseGate: true,
        unit: "件",
        column: "AS",
      }),
    ],
  },
  {
    id: "mini-delivery",
    roleKey: "hong",
    poId: "po-1091",
    stageKey: "delivery",
    stageLabel: "交货",
    sequence: 12,
    state: "ready",
    stateLabel: "可处理",
    done: 0,
    limit: 640,
    fields: [field("delivery_date", "交货时间", "date", { column: "BA" })],
  },
  {
    id: "mini-accessories",
    roleKey: "tang_debing",
    poId: "po-1091",
    stageKey: "accessories_arrival",
    stageLabel: "辅料到厂",
    sequence: 6,
    state: "ready",
    stateLabel: "可处理",
    done: 0,
    limit: 720,
    fields: [
      field("accessories_arrived_at", "辅料到厂时间", "datetime", {
        column: "V",
      }),
    ],
  },
  {
    id: "mini-sales-samples",
    roleKey: "liu_liang",
    poId: "po-1088",
    stageKey: "sales_samples",
    stageLabel: "样办与船头办",
    sequence: 10,
    state: "ready",
    stateLabel: "可处理",
    done: 0,
    limit: 400,
    fields: [
      field("test_sample_date", "测试办", "date", { column: "AT" }),
      field("meeting_sample_date", "开会办", "date", { column: "AU" }),
      field("photo_sample_date", "影像办", "date", { column: "AV" }),
      field("shipment_sample_sent_date", "船头办发出时间", "date", {
        column: "AW",
      }),
      field("shipment_sample_ok_date", "船头办OK时间", "date", {
        column: "AX",
      }),
    ],
  },
  {
    id: "mini-shipping",
    roleKey: "lisa",
    poId: "po-1091",
    stageKey: "shipping",
    stageLabel: "船务",
    sequence: 11,
    state: "ready",
    stateLabel: "可处理",
    done: 0,
    limit: 640,
    fields: [
      field("booking_date", "订舱时间", "date", { column: "AY" }),
      field("asn_so_date", "ASN/SO时间", "date", { column: "AZ" }),
    ],
  },
];

export function getMiniRole(roleKey) {
  return miniRoles.find((role) => role.key === roleKey) ?? miniRoles[0];
}

export function getMiniTask(taskId) {
  return miniTasks.find((task) => task.id === taskId);
}

export function getMiniTasksForRole(roleKey) {
  if (roleKey === "jeven") {
    return miniTasks.filter((task) => task.roleKey === "jeven");
  }
  return miniTasks.filter((task) => task.roleKey === roleKey);
}
