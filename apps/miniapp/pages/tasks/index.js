const api = require("../../services/api");
const session = require("../../services/session");
const { buildQuery, progressPercent } = require("../../services/task-domain");

const buckets = [
  { key: "ready", label: "可处理" },
  { key: "waiting", label: "未解锁" },
  { key: "completed", label: "已完成" },
];

Page({
  data: {
    buckets,
    activeBucket: "ready",
    user: null,
    userRoleLabel: "",
    customers: [{ id: "", label: "全部客户" }],
    customerIndex: 0,
    keyword: "",
    filtersOpen: false,
    tasks: [],
    loading: true,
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
      wx.reLaunch({
        url: "/pages/login/index",
        fail: ({ errMsg }) => {
          this.setData({
            error: errMsg || "无法打开登录页，请重新编译小程序。",
          });
        },
      });
      return;
    }

    const roles = Array.isArray(user.roles) ? user.roles : [];
    this.setData({
      user,
      userRoleLabel: roles[0] || "未分配角色",
    });
    if (this.data.customers.length === 1) {
      await this.loadCustomers();
    }
    await this.loadTasks();
  },

  onPullDownRefresh() {
    this.loadTasks().finally(() => wx.stopPullDownRefresh());
  },

  selectBucket(event) {
    const activeBucket = event.currentTarget.dataset.bucket;
    if (activeBucket === this.data.activeBucket) return;
    this.setData({ activeBucket });
    this.loadTasks();
  },

  toggleFilters() {
    this.setData({ filtersOpen: !this.data.filtersOpen });
  },

  bindKeyword(event) {
    this.setData({ keyword: event.detail.value });
  },

  selectCustomer(event) {
    this.setData({ customerIndex: Number(event.detail.value) });
    this.loadTasks();
  },

  resetFilters() {
    this.setData({ customerIndex: 0, keyword: "" });
    this.loadTasks();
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

  async loadTasks() {
    this.setData({ loading: true, error: "" });
    try {
      const isAdmin = this.data.user?.roles?.includes("administrator");
      const scope = isAdmin ? "all" : "mine";
      const customer = this.data.customers[this.data.customerIndex];
      const response = await api.get(
        `/workflow-tasks${buildQuery({
          scope,
          bucket: this.data.activeBucket,
          customerId: customer?.id,
          keyword: this.data.keyword.trim(),
          limit: 100,
        })}`,
      );
      const tasks = response.items.map((task) => ({
        ...task,
        percent: progressPercent(task),
        shipDateLabel: task.exFactoryDate?.slice(5) || "--",
      }));
      this.setData({ tasks });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },

  openTask(event) {
    wx.navigateTo({
      url: `/pages/task/index?id=${event.currentTarget.dataset.id}`,
    });
  },
});
