const config = require("../../config");
const api = require("../../services/api");
const session = require("../../services/session");
const { buildQuery, progressPercent } = require("../../services/task-domain");

const buckets = [
  { key: "ready", label: "可处理" },
  { key: "waiting", label: "未解锁" },
  { key: "completed", label: "已完成" },
];

const roleLabels = {
  administrator: "管理员",
  sales: "营业",
  yarn_warehouse: "毛仓",
  front_finishing: "前整",
  back_finishing: "后整",
  accessories: "辅料",
  shipping: "船务",
  production: "生产",
  viewer: "只读",
};

const stageOptions = [
  { key: "", label: "全部节点" },
  { key: "po_setup", label: "PO 建档" },
  { key: "production_order", label: "开生产单" },
  { key: "yarn_arrival", label: "毛料到厂" },
  { key: "front_finishing", label: "前整" },
  { key: "back_preparation", label: "后整前段" },
  { key: "accessories_arrival", label: "辅料到厂" },
  { key: "back_finishing", label: "后整主段" },
  { key: "special_front", label: "埋夹 02" },
  { key: "special_back", label: "其他特殊工序" },
  { key: "sales_samples", label: "样办与船头办" },
  { key: "shipping", label: "船务" },
  { key: "delivery", label: "交货" },
];

const sortOptions = [
  { key: "ex_factory_asc", label: "货期：早到晚" },
  { key: "ex_factory_desc", label: "货期：晚到早" },
  { key: "updated_desc", label: "最近更新" },
  { key: "batch_asc", label: "批号：从小到大" },
];

function displayRole(roles) {
  return roles.map((role) => roleLabels[role] || role).join(" / ") || "未分配";
}

function sortTasks(tasks, sortKey) {
  const sorted = [...tasks];
  const deadline = (task) => task.exFactoryDate || "9999-12-31";
  switch (sortKey) {
    case "ex_factory_desc":
      return sorted.sort((left, right) =>
        deadline(right).localeCompare(deadline(left)),
      );
    case "updated_desc":
      return sorted.sort((left, right) =>
        String(right.updatedAt).localeCompare(String(left.updatedAt)),
      );
    case "batch_asc":
      return sorted.sort((left, right) =>
        String(left.batchNumber).localeCompare(
          String(right.batchNumber),
          undefined,
          { numeric: true },
        ),
      );
    default:
      return sorted.sort((left, right) =>
        deadline(left).localeCompare(deadline(right)),
      );
  }
}

Page({
  data: {
    buckets,
    stageOptions,
    sortOptions,
    activeBucket: "ready",
    stageIndex: 0,
    sortIndex: 0,
    user: null,
    userRoleLabel: "",
    rolePreviewEnabled: config.ROLE_PREVIEW_ENABLED,
    isRolePreview: false,
    customers: [{ id: "", label: "全部客户" }],
    customerIndex: 0,
    keyword: "",
    tasks: [],
    nextCursor: "",
    totalCount: 0,
    loading: true,
    loadingMore: false,
    error: "",
  },

  async onShow() {
    const token = session.getAccessToken();
    const user = session.getUser();
    if (!token || !user) {
      session.clear();
      this.setData({
        user: null,
        userRoleLabel: "",
        loading: false,
        error: "",
      });
      wx.reLaunch({ url: "/pages/login/index" });
      return;
    }

    const isRolePreview = Boolean(
      config.ROLE_PREVIEW_ENABLED && session.getRolePreview(),
    );
    const roles = Array.isArray(user.roles) ? user.roles : [];
    this.setData({
      user,
      isRolePreview,
      userRoleLabel: `${isRolePreview ? "测试身份 / " : "本机角色 / "}${displayRole(roles)}`,
    });
    if (this.data.customers.length === 1) await this.loadCustomers();
    await this.loadTasks();
  },

  onPullDownRefresh() {
    this.loadTasks(true).finally(() => wx.stopPullDownRefresh());
  },

  onReachBottom() {
    if (this.data.nextCursor && !this.data.loading && !this.data.loadingMore) {
      this.loadTasks(false);
    }
  },

  selectBucket(event) {
    const activeBucket = event.currentTarget.dataset.bucket;
    if (activeBucket === this.data.activeBucket) return;
    this.setData({ activeBucket });
    this.loadTasks();
  },

  selectStage(event) {
    this.setData({ stageIndex: Number(event.detail.value) });
    this.loadTasks();
  },

  selectSort(event) {
    const sortIndex = Number(event.detail.value);
    this.setData({
      sortIndex,
      tasks: sortTasks(this.data.tasks, sortOptions[sortIndex].key),
    });
  },

  bindKeyword(event) {
    this.setData({ keyword: event.detail.value });
  },

  selectCustomer(event) {
    this.setData({ customerIndex: Number(event.detail.value) });
    this.loadTasks();
  },

  resetFilters() {
    this.setData({
      customerIndex: 0,
      stageIndex: 0,
      sortIndex: 0,
      keyword: "",
    });
    this.loadTasks();
  },

  openRolePreview() {
    wx.navigateTo({ url: "/pages/role-preview/index" });
  },

  async loadCustomers() {
    try {
      const response = await api.get("/customers");
      this.setData({
        customers: [
          { id: "", label: "全部客户" },
          ...response.items.map((customer) => ({
            id: customer.id,
            label: `${customer.code} · ${customer.name}`,
          })),
        ],
      });
    } catch (error) {
      this.setData({ error: error.message });
    }
  },

  async loadTasks(reset = true) {
    const shouldReset = reset !== false;
    if (!shouldReset && !this.data.nextCursor) return;
    this.setData(
      shouldReset
        ? { loading: true, loadingMore: false, error: "" }
        : { loadingMore: true, error: "" },
    );
    try {
      const isAdmin = this.data.user?.roles?.includes("administrator");
      const customer = this.data.customers[this.data.customerIndex];
      const stage = stageOptions[this.data.stageIndex];
      const response = await api.get(
        `/workflow-tasks${buildQuery({
          scope: isAdmin ? "all" : "mine",
          bucket: this.data.activeBucket,
          customerId: customer?.id,
          stageKey: stage?.key,
          keyword: this.data.keyword.trim(),
          pageBy: "task",
          cursor: shouldReset ? "" : this.data.nextCursor,
          limit: 50,
        })}`,
      );
      const pageTasks = response.items.map((task) => ({
        ...task,
        percent: progressPercent(task),
        shipDateLabel: task.exFactoryDate?.slice(5) || "--",
      }));
      const combined = shouldReset
        ? pageTasks
        : [
            ...this.data.tasks,
            ...pageTasks.filter(
              (task) =>
                !this.data.tasks.some((current) => current.id === task.id),
            ),
          ];
      this.setData({
        tasks: sortTasks(combined, sortOptions[this.data.sortIndex].key),
        nextCursor: response.nextCursor || "",
        totalCount: Math.max(
          Number(response.totalCount) || combined.length,
          combined.length,
        ),
      });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false, loadingMore: false });
    }
  },

  loadMoreTasks() {
    this.loadTasks(false);
  },

  openTask(event) {
    wx.navigateTo({
      url: `/pages/task/index?id=${event.currentTarget.dataset.id}`,
    });
  },
});
