import "./purchase-order-insights.css";

import {
  renderPurchaseOrderInsights,
  type PurchaseOrderInsights,
} from "./purchase-order-insights.js";

type InsightsLoader = (
  purchaseOrderId: string,
) => Promise<PurchaseOrderInsights>;

let pendingPurchaseOrderId: string | null = null;

function purchaseOrderDetailTarget(event: Event): HTMLElement | null {
  const target = event.target;
  if (!(target instanceof Element)) return null;
  return target.closest<HTMLElement>("[data-action=po-detail][data-id]");
}

function insertInsightsShell(drawer: HTMLElement): HTMLElement | null {
  const existing = drawer.querySelector<HTMLElement>("[data-po-insights]");
  if (existing) return existing;

  const section = document.createElement("section");
  section.className = "po-insights";
  section.dataset.poInsights = "true";
  section.innerHTML =
    '<div class="po-insights-loading"><span></span>正在读取版本、操作历史与关联文件...</div>';

  const extraData = drawer.querySelector<HTMLElement>(".po-extra-data");
  if (extraData) {
    extraData.insertAdjacentElement("afterend", section);
    return section;
  }

  const actions = drawer.querySelector<HTMLElement>(".drawer-actions");
  if (actions) {
    actions.insertAdjacentElement("beforebegin", section);
    return section;
  }

  const footer = drawer.querySelector<HTMLElement>(".drawer-foot");
  footer?.insertAdjacentElement("beforebegin", section);
  return footer ? section : null;
}

function errorMarkup(): string {
  return '<div class="po-insights-error"><b>历史与关联文件读取失败</b><span>PO 主资料仍可正常查看和操作，请稍后刷新重试。</span></div>';
}

export function installPurchaseOrderInsights(loader: InsightsLoader): void {
  document.addEventListener(
    "click",
    (event) => {
      const target = purchaseOrderDetailTarget(event);
      if (target?.dataset.id) pendingPurchaseOrderId = target.dataset.id;
    },
    true,
  );

  const observer = new MutationObserver(() => {
    const purchaseOrderId = pendingPurchaseOrderId;
    if (!purchaseOrderId) return;

    const drawer = document.querySelector<HTMLElement>("#overlay-root .drawer");
    if (!drawer?.querySelector(".drawer-foot")) return;
    if (drawer.dataset.poInsightsState) return;

    drawer.dataset.poInsightsState = "loading";
    const section = insertInsightsShell(drawer);
    if (!section) {
      delete drawer.dataset.poInsightsState;
      return;
    }
    pendingPurchaseOrderId = null;

    void loader(purchaseOrderId)
      .then((insights) => {
        if (!drawer.isConnected || section.parentElement !== drawer) return;
        section.innerHTML = renderPurchaseOrderInsights(insights);
        drawer.dataset.poInsightsState = "ready";
      })
      .catch(() => {
        if (!drawer.isConnected || section.parentElement !== drawer) return;
        section.innerHTML = errorMarkup();
        drawer.dataset.poInsightsState = "error";
      });
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
}
