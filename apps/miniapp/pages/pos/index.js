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

const sortOptions = [
  { key: "updated_desc", label: "最近更新" },
  { key: "ex_factory_asc", label: "货期：早到晚" },
  { key: "ex_factory_desc", label: "货期：晚到早" },
  { key: "batch_asc", label: "批号：从小到大" },
];

function sortPurchaseOrders(orders, sortKey) {
  const sorted = [...orders];
  const deadline = (order) => order.exFactoryDate || "9999-12-31";
  switch (sortKey) {
    case "ex_factory_asc":
      return sorted.sort((left, right) =>
        deadline(left).localeCompare(deadline(right)),
      );
    case "ex_factory_desc":
      return sorted.sort((left, right) =>
        deadline(right).localeCompare(deadline(left)),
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
        String(right.updatedAt).localeCompare(String(left.updatedAt)),
      );
  }
}

Page({
  data: {
    customers: [{ id: "", label: "全部客户" }],
    customerIndex: 0,
    stateOptions,
    stateIndex: 0,
    sortOptions,
    sortIndex: 0,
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

  selectSort(event) {
    const sortIndex = Number(event.detail.value);
    this.setData({
      sortIndex,
      purchaseOrders: sortPurchaseOrders(
        this.data.purchaseOrders,
        sortOptions[sortIndex].key,
      ),
    });
  },

  search() {
    this.loadPurchaseOrders();
  },

  resetFilters() {
    this.setData({
      customerIndex: 0,
      stateIndex: 0,
      sortIndex: 0,
      keyword: "",
    });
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
      const purchaseOrders = response.items.map((po) => ({
        ...po,
        stateLabel: poStateLabels[po.state] || po.state,
        shipDateLabel: po.exFactoryDate?.slice(5) || "--",
      }));
      this.setData({
        purchaseOrders: sortPurchaseOrders(
          purchaseOrders,
          sortOptions[this.data.sortIndex].key,
        ),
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
