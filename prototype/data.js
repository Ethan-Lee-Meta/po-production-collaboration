export const customers = [
  { id: "customer-wallis", code: "WAL", name: "Wallis", nameZh: "Wallis", aliases: ["wallis"], currency: "GBP", language: "en-GB", color: "#2f7467", address: "United Kingdom" },
  { id: "customer-burton", code: "BUR", name: "Burton", nameZh: "Burton", aliases: ["burton menswear"], currency: "GBP", language: "en-GB", color: "#3f6f87", address: "United Kingdom" },
  { id: "customer-debenhams", code: "DEB", name: "Debenhams", nameZh: "Debenhams", aliases: ["debenhams.com"], currency: "GBP", language: "en-GB", color: "#bd762d", address: "United Kingdom" },
  { id: "customer-next", code: "NXT", name: "NEXT UK", nameZh: "NEXT 英国", aliases: ["next", "next uk"], currency: "GBP", language: "en-GB", color: "#566450", address: "United Kingdom" },
  { id: "customer-jaded", code: "JAD", name: "Jaded London", nameZh: "Jaded London", aliases: ["jaded londo"], currency: "GBP", language: "en-GB", color: "#9a5b42", address: "United Kingdom" },
  { id: "customer-urban", code: "URB", name: "Urban Outfitters", nameZh: "URBAN OUTFITTERS", aliases: ["urban outfitters", "ur"], currency: "USD", language: "en-US", color: "#355d63", address: "United States" },
];

export const workflow = [
  {
    id: "sales",
    label: "营业确认",
    owner: "刘良",
    fields: [
      { id: "po_confirmed", label: "PO 已确认", type: "boolean", required: true, releaseGate: true },
      { id: "special_required", label: "需要特殊工序", type: "boolean", booleanMode: "decision", required: true, releaseGate: false },
      { id: "ship_date_confirmed", label: "出货日期确认", type: "date", required: true, releaseGate: true },
    ],
  },
  {
    id: "front",
    label: "前整",
    owner: "单双号分配",
    fields: [
      { id: "front_materials", label: "前整资料确认", type: "boolean", required: true, releaseGate: true },
      { id: "front_qty", label: "前整完成数量", type: "number", required: true, releaseGate: true, unit: "件" },
      { id: "front_date", label: "前整完成日期", type: "date", required: false, releaseGate: false },
    ],
  },
  {
    id: "special",
    label: "特殊工序",
    owner: "按工序分配",
    fields: [
      { id: "process_name", label: "特殊工序名称", type: "text", required: true, releaseGate: false },
      { id: "special_qty", label: "特殊工序数量", type: "number", required: true, releaseGate: true, unit: "件" },
      { id: "special_confirmed", label: "特殊工序确认", type: "boolean", required: true, releaseGate: true },
    ],
  },
  {
    id: "back",
    label: "后整",
    owner: "王敏",
    fields: [
      { id: "back_qty", label: "后整完成数量", type: "number", required: true, releaseGate: true, unit: "件" },
      { id: "inspection_status", label: "验货完成", type: "boolean", required: true, releaseGate: true },
      { id: "inspection_date", label: "验货日期", type: "date", required: false, releaseGate: false },
      { id: "inspection_photo", label: "验货图片", type: "image", required: false, releaseGate: false },
    ],
  },
  {
    id: "packing",
    label: "包装",
    owner: "陈晓",
    fields: [
      { id: "packing_qty", label: "包装完成数量", type: "number", required: true, releaseGate: true, unit: "件" },
      { id: "packing_list", label: "装箱单确认", type: "boolean", required: true, releaseGate: true },
      { id: "carton_count", label: "箱数", type: "number", required: false, releaseGate: false, unit: "箱" },
    ],
  },
  {
    id: "shipping",
    label: "出货",
    owner: "Jeven",
    fields: [
      { id: "shipping_docs", label: "出货资料确认", type: "boolean", required: true, releaseGate: true },
      { id: "booking_no", label: "订舱号", type: "text", required: false, releaseGate: false },
      { id: "shipped_qty", label: "实际出货数量", type: "number", required: true, releaseGate: true, unit: "件" },
      { id: "actual_ship_date", label: "实际出货日期", type: "date", required: true, releaseGate: true },
    ],
  },
];

export const purchaseOrders = [
  {
    id: "po-1087",
    batch: "K1087",
    customer: "Wallis",
    poNumber: "0003446123",
    style: "BYY15526",
    description: "Longline Seam Cardigan",
    descriptionZh: "长款缝线开衫",
    color: "Oatmeal",
    destination: "英国",
    quantity: 1000,
    orderDate: "2026-06-18",
    shipDate: "2026-08-20",
    freight: "海运",
    currentStage: "后整",
    owner: "王敏",
    state: "risk",
    stateLabel: "临近出货",
    progress: 62,
    image: true,
    stages: {
      sales: { state: "complete", done: 1000, limit: 1000, updated: "07-20 09:12" },
      front: { state: "partial", done: 700, limit: 1000, updated: "今天 14:32" },
      special: { state: "skip", done: null, limit: 700, updated: "07-22 10:05" },
      back: { state: "partial", done: 300, limit: 700, updated: "今天 15:08" },
      packing: { state: "locked", done: 0, limit: 300, updated: "--" },
      shipping: { state: "locked", done: 0, limit: 0, updated: "--" },
    },
    files: [
      { name: "Wallis_0003446123_V2_2026-07-28.pdf", version: "V2", note: "数量由 900 调整为 1000" },
      { name: "Wallis_0003446123_V1_2026-06-18.pdf", version: "V1", note: "初始版本" },
    ],
    comments: [
      { date: "2026-07-18", text: "Please confirm the finishing schedule.", source: "客户回传" },
      { date: "2026-07-25", text: "Need updated packing status next week.", source: "客户回传" },
    ],
  },
  {
    id: "po-1088",
    batch: "K1088",
    customer: "NEXT UK",
    poNumber: "V89146",
    style: "89146",
    description: "Textured Knit Polo",
    descriptionZh: "肌理针织 Polo 衫",
    color: "Navy",
    destination: "英国",
    quantity: 600,
    orderDate: "2026-06-26",
    shipDate: "2026-08-18",
    freight: "空运",
    currentStage: "特殊工序",
    owner: "周林",
    state: "risk",
    stateLabel: "临期",
    progress: 58,
    image: true,
    stages: {
      sales: { state: "complete", done: 600, limit: 600, updated: "07-18 12:30" },
      front: { state: "complete", done: 600, limit: 600, updated: "07-29 17:42" },
      special: { state: "partial", done: 400, limit: 600, updated: "今天 11:18", process: "埋夹 02" },
      back: { state: "ready", done: 0, limit: 400, updated: "--" },
      packing: { state: "locked", done: 0, limit: 0, updated: "--" },
      shipping: { state: "locked", done: 0, limit: 0, updated: "--" },
    },
    files: [{ name: "NEXTUK_V89146_V1_2026-06-26.xlsx", version: "V1", note: "初始版本" }],
    comments: [{ date: "2026-07-26", text: "Please prioritize this order.", source: "客户回传" }],
  },
  {
    id: "po-1089",
    batch: "K1089",
    customer: "Jaded London",
    poNumber: "3079722",
    style: "JMKW6915",
    description: "LS HENLEY KNIT",
    descriptionZh: "长袖亨利领针织衫",
    color: "Charcoal",
    destination: "英国",
    quantity: 850,
    orderDate: "2026-07-02",
    shipDate: "2026-08-28",
    freight: "海运",
    currentStage: "后整",
    owner: "王敏",
    state: "normal",
    stateLabel: "进行中",
    progress: 35,
    image: false,
    stages: {
      sales: { state: "complete", done: 850, limit: 850, updated: "07-10 10:20" },
      front: { state: "partial", done: 300, limit: 850, updated: "昨天 16:05" },
      special: { state: "skip", done: null, limit: 300, updated: "07-10 10:22" },
      back: { state: "ready", done: 0, limit: 300, updated: "--" },
      packing: { state: "locked", done: 0, limit: 0, updated: "--" },
      shipping: { state: "locked", done: 0, limit: 0, updated: "--" },
    },
    files: [{ name: "JadedLondon_3079722_V1_2026-07-02.pdf", version: "V1", note: "初始版本" }],
    comments: [],
  },
  {
    id: "po-1090",
    batch: "K1090",
    customer: "Urban Outfitters",
    poNumber: "4500831267",
    style: "UO-KN-204",
    description: "LOOM ZIP THRU LOOSE KNIT",
    descriptionZh: "宽松拉链针织衫",
    color: "Moss Green",
    destination: "美国",
    quantity: 450,
    orderDate: "2026-07-05",
    shipDate: "2026-08-15",
    freight: "空运",
    currentStage: "营业确认",
    owner: "刘良",
    state: "blocked",
    stateLabel: "流程卡住",
    progress: 12,
    image: false,
    stages: {
      sales: { state: "attention", done: 450, limit: 450, updated: "昨天 09:40", process: "待确认特殊工序" },
      front: { state: "locked", done: 0, limit: 0, updated: "--" },
      special: { state: "locked", done: 0, limit: 0, updated: "--" },
      back: { state: "locked", done: 0, limit: 0, updated: "--" },
      packing: { state: "locked", done: 0, limit: 0, updated: "--" },
      shipping: { state: "locked", done: 0, limit: 0, updated: "--" },
    },
    files: [{ name: "UrbanOutfitters_4500831267_V1_2026-07-05.pdf", version: "V1", note: "初始版本" }],
    comments: [],
  },
  {
    id: "po-1091",
    batch: "K1091",
    customer: "Burton",
    poNumber: "0003449280",
    style: "BRK10217",
    description: "Cable Crew Neck Jumper",
    descriptionZh: "绞花圆领套头衫",
    color: "Stone",
    destination: "英国",
    quantity: 720,
    orderDate: "2026-07-08",
    shipDate: "2026-09-02",
    freight: "海运",
    currentStage: "包装",
    owner: "陈晓",
    state: "normal",
    stateLabel: "进行中",
    progress: 82,
    image: true,
    stages: {
      sales: { state: "complete", done: 720, limit: 720, updated: "07-12 14:20" },
      front: { state: "complete", done: 735, limit: 735, updated: "07-24 18:10" },
      special: { state: "skip", done: null, limit: 735, updated: "07-12 14:22" },
      back: { state: "complete", done: 728, limit: 735, updated: "07-30 12:02" },
      packing: { state: "partial", done: 640, limit: 728, updated: "今天 10:28" },
      shipping: { state: "locked", done: 0, limit: 640, updated: "--" },
    },
    files: [{ name: "Burton_0003449280_V1_2026-07-08.pdf", version: "V1", note: "初始版本" }],
    comments: [{ date: "2026-07-30", text: "Please share packed quantity on Friday.", source: "客户回传" }],
  },
  {
    id: "po-1092",
    batch: "K1092",
    customer: "Debenhams",
    poNumber: "0003451012",
    style: "DBM88302",
    description: "Soft Touch Rib Cardigan",
    descriptionZh: "柔软罗纹开衫",
    color: "Dusty Rose",
    destination: "英国",
    quantity: 520,
    orderDate: "2026-07-12",
    shipDate: "2026-09-10",
    freight: "海运",
    currentStage: "待核对",
    owner: "Jeven",
    state: "review",
    stateLabel: "待核对",
    progress: 0,
    image: false,
    stages: {
      sales: { state: "locked", done: 0, limit: 0, updated: "--" },
      front: { state: "locked", done: 0, limit: 0, updated: "--" },
      special: { state: "locked", done: 0, limit: 0, updated: "--" },
      back: { state: "locked", done: 0, limit: 0, updated: "--" },
      packing: { state: "locked", done: 0, limit: 0, updated: "--" },
      shipping: { state: "locked", done: 0, limit: 0, updated: "--" },
    },
    files: [{ name: "DON014_wallis_Wal Knitwear_0003451012_v1.pdf", version: "待确认", note: "识别到出货日期冲突" }],
    comments: [],
  },
  {
    id: "po-1079",
    batch: "K1079",
    customer: "Wallis",
    poNumber: "0003438901",
    style: "WAL77109",
    description: "Open Stitch Knit Vest",
    descriptionZh: "镂空针织背心",
    color: "Black",
    destination: "英国",
    quantity: 380,
    orderDate: "2026-05-20",
    shipDate: "2026-07-31",
    freight: "空运",
    currentStage: "已取消",
    owner: "Jeven",
    state: "cancelled",
    stateLabel: "已取消",
    progress: 44,
    image: false,
    stages: {
      sales: { state: "complete", done: 380, limit: 380, updated: "05-22 09:02" },
      front: { state: "partial", done: 170, limit: 380, updated: "06-05 16:48" },
      special: { state: "skip", done: null, limit: 170, updated: "05-22 09:05" },
      back: { state: "locked", done: 0, limit: 170, updated: "--" },
      packing: { state: "locked", done: 0, limit: 0, updated: "--" },
      shipping: { state: "locked", done: 0, limit: 0, updated: "--" },
    },
    files: [{ name: "Wallis_0003438901_V1_2026-05-20.pdf", version: "V1", note: "初始版本" }],
    comments: [],
  },
];

const customerIds = Object.fromEntries(customers.map((customer) => [customer.name, customer.id]));
const operators = { sales: "刘良", front: "李强", special: "周林", back: "王敏", packing: "陈晓", shipping: "Jeven" };

function statusValue(field, stage, po) {
  const isPending = ["locked", "ready"].includes(stage.state);
  const isSkipped = stage.state === "skip";
  let value = null;

  if (field.type === "number" && !isPending && !isSkipped) value = field.id === "carton_count" ? Math.ceil((stage.done || 0) / 20) : stage.done || 0;
  if (field.type === "boolean") {
    if (isPending) value = null;
    else if (isSkipped) value = false;
    else if (field.id === "special_required") value = stage.state === "complete" ? po.stages.special.state !== "skip" : null;
    else value = ["complete", "partial"].includes(stage.state);
  }
  if (field.type === "date" && !isPending) value = field.id === "ship_date_confirmed" ? po.shipDate : po.latestUpdatedAt;
  if (field.type === "text" && !isPending) value = field.id === "process_name" ? stage.process || (isSkipped ? "不需要" : "常规工序") : field.id === "booking_no" ? "BK-2608-018" : "已确认";
  if (field.type === "image") value = po.image && !isPending ? "验货图 2 张" : null;

  const completed = isSkipped || (!isPending && (field.type === "number" ? Number(value) > 0 : field.booleanMode === "decision" ? value != null : Boolean(value)));
  const updatedAt = isPending ? null : stage.updated;
  const actor = isPending ? null : operators[field.stageId] || po.owner;
  const history = !updatedAt ? [] : [{
    at: updatedAt,
    actor,
    oldValue: field.type === "number" ? Math.max(0, Number(value) - Math.min(120, Number(value))) : null,
    newValue: value,
    note: isSkipped ? "营业确认该 PO 不需要此工序" : `${field.label}已更新`,
  }];

  return { value, completed, skipped: isSkipped, actor, updatedAt, note: completed ? "按计划执行" : "", history };
}

purchaseOrders.forEach((po, index) => {
  po.customerId = customerIds[po.customer];
  po.importDate = index < 2 ? "2026-07-28" : `2026-07-${String(20 + Math.min(index, 9)).padStart(2, "0")}`;
  po.latestUpdatedAt = index % 2 === 0 ? "2026-08-01" : "2026-07-31";
  po.statusValues = {};
  workflow.forEach((stageDefinition) => {
    const stage = po.stages[stageDefinition.id];
    stageDefinition.fields.forEach((field) => {
      po.statusValues[field.id] = statusValue({ ...field, stageId: stageDefinition.id }, stage, po);
    });
  });
});

export const documentTemplates = [
  { id: "customer-progress", category: "progress", title: "客户进度表", description: "图片、英文进度描述与按时间保留的 Comments", scope: "multi", customerPolicy: "single", allowedStates: ["normal", "risk", "blocked"], requiredFields: ["customerId", "shipDate"], format: "XLSX", version: "V3", available: true },
  { id: "internal-progress", category: "progress", title: "内部完整进度", description: "完整进度与更新明细两个工作表", scope: "multi", customerPolicy: "mixed", allowedStates: ["normal", "risk", "blocked", "cancelled"], requiredFields: ["customerId"], format: "XLSX", version: "V3", available: true },
  { id: "invoice", category: "trade", title: "商业发票", description: "同一客户的一个或多个待出货 PO", scope: "multi", customerPolicy: "single", allowedStates: ["normal", "risk"], requiredFields: ["customerId", "quantity", "shipDate"], format: "XLSX / PDF", version: "预留", available: false },
  { id: "packing-list", category: "shipping", title: "装箱单", description: "从包装完成数量选择多个 PO", scope: "multi", customerPolicy: "single", allowedStates: ["normal", "risk"], requiredFields: ["customerId", "packing_qty", "carton_count"], format: "XLSX / PDF", version: "预留", available: false },
  { id: "customs-invoice", category: "trade", title: "清关发票", description: "按客户、目的国家与币种生成", scope: "multi", customerPolicy: "single", allowedStates: ["normal", "risk"], requiredFields: ["customerId", "destination", "quantity"], format: "XLSX / PDF", version: "预留", available: false },
  { id: "yarn-calculation", category: "production", title: "毛料计算表", description: "单个 PO 的生产用料计算入口", scope: "single", customerPolicy: "single", allowedStates: ["normal", "risk", "blocked"], requiredFields: ["customerId", "style", "quantity"], format: "XLSX", version: "预留", available: false },
  { id: "source-po", category: "source", title: "原始 PO 文件", description: "按客户建立文件夹并打包全部版本", scope: "multi", customerPolicy: "grouped", allowedStates: ["normal", "risk", "blocked", "review", "cancelled"], requiredFields: ["customerId"], format: "ZIP", version: "全部版本", available: true },
];

export const priorityItems = [
  { type: "review", poId: "po-1092", title: "Debenhams PO 等待核对", detail: "出货日期在两处出现不同值", action: "核对字段", age: "18 分钟" },
  { type: "blocked", poId: "po-1090", title: "K1090 等待特殊工序确认", detail: "确认后才能分配前整与后整", action: "立即确认", age: "1 天" },
  { type: "risk", poId: "po-1088", title: "K1088 距出货还有 17 天", detail: "特殊工序尚余 200 件", action: "查看进度", age: "今天" },
  { type: "change", poId: "po-1087", title: "K1087 收到 PO 新版本", detail: "订单数量 900 → 1000，已由 Jeven 确认", action: "查看差异", age: "2 小时" },
];

export const activities = [
  { time: "15:08", actor: "王敏", action: "更新后整数量", target: "K1087", value: "+120 · 累计 300" },
  { time: "14:32", actor: "李强", action: "更新前整数量", target: "K1087", value: "+200 · 累计 700" },
  { time: "13:10", actor: "Jeven", action: "修改出货日期", target: "K1088", value: "08-16 → 08-18" },
  { time: "11:18", actor: "周林", action: "更新埋夹 02", target: "K1088", value: "+150 · 累计 400" },
  { time: "09:40", actor: "刘良", action: "打开特殊工序确认", target: "K1090", value: "等待处理" },
];

export const importFiles = [
  { name: "PO-3079722.pdf", customer: "Jaded London", result: "recognized", label: "识别成功", detail: "8 个关键字段已识别" },
  { name: "UR PO.pdf", customer: "Urban Outfitters", result: "review", label: "需要核对", detail: "Ship Date 置信度较低" },
  { name: "DON014_wallis_0003446123_v1.pdf", customer: "Wallis", result: "duplicate", label: "重复文件", detail: "与 2026-07-28 导入文件完全相同" },
  { name: "V89146.xlsx", customer: "NEXT UK", result: "changed", label: "发现新版本", detail: "数量 580 → 600" },
  { name: "scan-po-0801.pdf", customer: "未知客户", result: "failed", label: "识别失败", detail: "需要人工选择客户模板" },
];

export const exportHistory = [
  { id: "EX-260801-03", name: "Wallis_Progress_2026-08-01.xlsx", type: "客户进度表", scope: "Wallis · 8 个 PO", time: "今天 14:10", by: "Jeven" },
  { id: "EX-260731-08", name: "All_PO_Progress_2026-07-31.xlsx", type: "内部完整进度", scope: "全部客户 · 42 个 PO", time: "昨天 18:05", by: "Jeven" },
  { id: "EX-260730-02", name: "NEXTUK_Source_PO_2026-07-30.zip", type: "原始 PO", scope: "NEXT UK · 11 个文件", time: "07-30 11:20", by: "Jeven" },
];
