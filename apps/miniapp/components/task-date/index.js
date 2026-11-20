function dateKey(year, month, day) {
  const yyyy = String(year).padStart(4, "0");
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function localToday() {
  const now = new Date();
  return dateKey(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function monthStart(year, month) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, 1);
  return date;
}

function daysInMonth(year, month) {
  const lastDay = monthStart(year, month + 1);
  lastDay.setUTCDate(0);
  return lastDay.getUTCDate();
}

function storedDate(value) {
  const parts = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:$|[ T])/.exec(
    String(value || "").trim(),
  );
  if (!parts) return "";
  const [year, month, day] = parts.slice(1).map(Number);
  if (
    year < 1 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month)
  )
    return "";
  return dateKey(year, month, day);
}

Component({
  properties: {
    value: { type: String, value: "" },
    disabled: { type: Boolean, value: false },
  },
  data: {
    expanded: false,
    year: 0,
    month: 0,
    days: [],
    weekdays: ["一", "二", "三", "四", "五", "六", "日"],
  },
  methods: {
    toggle() {
      if (this.properties.disabled) return;
      if (this.data.expanded) {
        this.close();
        return;
      }
      if (typeof wx !== "undefined" && wx.hideKeyboard) {
        wx.hideKeyboard({ fail() {} });
      }
      const initial = storedDate(this.properties.value) || localToday();
      const [year, month] = initial.split("-").map(Number);
      this.showMonth(year, month);
    },
    showMonth(year, month) {
      const first = monthStart(year, month);
      year = first.getUTCFullYear();
      month = first.getUTCMonth() + 1;
      if (year < 1 || year > 9999) return;
      const leading = (first.getUTCDay() + 6) % 7;
      const count = daysInMonth(year, month);
      const selected = storedDate(this.properties.value);
      const today = localToday();
      const days = Array.from({ length: leading + count }, (_, index) => {
        const day = index - leading + 1;
        if (day < 1) return { key: `blank-${index}` };
        const key = dateKey(year, month, day);
        return { key, day, selected: key === selected, today: key === today };
      });
      this.setData({ expanded: true, year, month, days });
    },
    move(event) {
      if (this.properties.disabled) return;
      this.showMonth(
        this.data.year,
        this.data.month + Number(event.currentTarget.dataset.months),
      );
    },
    choose(event) {
      if (this.properties.disabled || !this.data.expanded) return;
      const value = event.currentTarget.dataset.date || localToday();
      this.close();
      this.triggerEvent("change", { value });
    },
    stopBackgroundScroll() {},
    close() {
      this.setData({ expanded: false });
    },
  },
});
