const api = require("../../services/api");
const session = require("../../services/session");
const { progressPercent } = require("../../services/task-domain");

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
    tasks: [],
    loading: true,
    error: "",
  },

  onShow() {
    const user = session.getUser();
    if (!user) {
      wx.reLaunch({ url: "/pages/login/index" });
      return;
    }
    this.setData({ user });
    this.loadTasks();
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

  async loadTasks() {
    this.setData({ loading: true, error: "" });
    try {
      const isAdmin = this.data.user?.roles?.includes("administrator");
      const scope = isAdmin ? "all" : "mine";
      const response = await api.get(
        `/workflow-tasks?scope=${scope}&bucket=${this.data.activeBucket}&limit=100`,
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
