const api = require("../../services/api");
const session = require("../../services/session");
const { buildQuery, poStateLabels } = require("../../services/task-domain");

const stateOptions = [
  { key: "", label: "全部状态" },
  { key: "draft", label: "草稿" },
  { key: "review", label: "待核对" },
  { key: "active", label: "生产中" },
  { key: "completed", label: "已完成" },
  { key: "cancelled", label: "已取消" },
];

Page({
  data: {
    customers: [{ id: "", label: "全部客户" }],
    customerIndex: 0,
    stateOptions,
    stateIndex: 0,
    keyword: "",
    purchaseOrders: [],
    loading: true,
    error: "",
  },

  async onShow() {
    if (!session.getUser()) {
      wx.reLaunch({ url: "/pages/login/index" });
      return;
    }
    if (this.data.customers.length === 1) {
      await this.loadCustomers();
    }
    await this.loadPurchaseOrders();
  },

  onPullDownRefresh() {
    this.loadPurchaseOrders().finally(() => wx.stopPullDownRefresh());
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

  bindKeyword(event) {
    this.setData({ keyword: event.detail.value });
  },

  selectCustomer(event) {
    this.setData({ customerIndex: Number(event.detail.value) });
    this.loadPurchaseOrders();
  },

  selectState(event) {
    this.setData({ stateIndex: Number(event.detail.value) });
    this.loadPurchaseOrders();
  },

  search() {
    this.loadPurchaseOrders();
  },

  resetFilters() {
    this.setData({ customerIndex: 0, stateIndex: 0, keyword: "" });
    this.loadPurchaseOrders();
  },

  async loadPurchaseOrders() {
    this.setData({ loading: true, error: "" });
    try {
      const customer = this.data.customers[this.data.customerIndex];
      const state = stateOptions[this.data.stateIndex];
      const response = await api.get(
        `/purchase-orders${buildQuery({
          customerId: customer?.id,
          state: state?.key,
          keyword: this.data.keyword.trim(),
          limit: 100,
        })}`,
      );
      this.setData({
        purchaseOrders: response.items.map((po) => ({
          ...po,
          stateLabel: poStateLabels[po.state] || po.state,
          shipDateLabel: po.exFactoryDate?.slice(5) || "--",
        })),
      });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },

  openPurchaseOrder(event) {
    wx.navigateTo({
      url: `/pages/po/index?id=${event.currentTarget.dataset.id}`,
    });
  },
});
