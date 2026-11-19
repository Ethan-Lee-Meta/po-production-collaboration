import type { ProgressCorrectionView } from "@po-flow/contracts";
import { api } from "./api.js";
import { escapeHtml, formatDateTime } from "./domain.js";
import type { PurchaseOrderProgress } from "./types.js";

const statusLabels = {
  pending: "待管理员核对",
  applied: "已生效",
  rejected: "已退回",
};

function reportValue(value: unknown) {
  if (value === null || value === undefined) return "未填写";
  if (typeof value === "boolean") return value ? "完成" : "未完成";
  return String(value);
}

function record(row: ProgressCorrectionView, role: string, canReview: boolean) {
  const review = canReview && row.status === "pending";
  const change =
    row.kind === "note"
      ? "补充说明"
      : reportValue(row.beforeValue) +
        " → " +
        reportValue(row.afterValue) +
        (row.kind === "quantity" ? " 件（所选报数）" : "");
  return `<article class="correction-record" data-record="${escapeHtml(row.id)}"><header><strong>${escapeHtml(row.stageLabel)} · ${escapeHtml(row.fieldLabel)}</strong><span>${statusLabels[row.status]}</span></header>
  <p>${escapeHtml(change)}</p><small>${escapeHtml(role)} · ${escapeHtml(row.requester)} · ${escapeHtml(formatDateTime(row.createdAt))}</small><p>原因　${escapeHtml(row.reason)}</p>
  ${row.reviewReason ? "<p>核对事项　" + escapeHtml(row.reviewReason) + "</p>" : ""}
  ${row.decisionNote ? "<p>处理意见　" + escapeHtml(row.reviewer ?? "管理员") + " · " + escapeHtml(row.decisionNote) + (row.reviewedAt ? " · " + escapeHtml(formatDateTime(row.reviewedAt)) : "") + "</p>" : ""}
  ${review ? '<form><label>处理意见<textarea name="note" required maxlength="1000" rows="2"></textarea></label><div><button type="submit" value="approve">同意更正</button> <button type="submit" value="reject">退回核实</button></div><p role="alert" hidden></p></form>' : ""}</article>`;
}

export function attachProgressCorrections(
  drawer: HTMLElement,
  progress: PurchaseOrderProgress,
  refresh: () => Promise<void>,
) {
  const rows = progress.corrections ?? [];
  if (!rows.length) return;
  const section = document.createElement("section");
  section.className = "progress-corrections";
  const pending = rows.filter((r) => r.status === "pending").length;
  section.innerHTML =
    `<h3>进度更正记录${pending ? " · " + pending + " 笔待核对" : ""}</h3>` +
    rows
      .map((row) =>
        record(
          row,
          progress.tasks.find((t) => t.id === row.taskId)?.roleLabel ??
            row.roleKey,
          Boolean(progress.canReviewCorrections),
        ),
      )
      .join("");
  drawer.querySelector(".progress-summary")?.after(section);
  section.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    if (
      !(form instanceof HTMLFormElement) ||
      !(event.submitter instanceof HTMLButtonElement)
    )
      return;
    const decision = event.submitter.value;
    const id = form.closest<HTMLElement>("[data-record]")?.dataset.record;
    const note = String(new FormData(form).get("note") ?? "").trim();
    const feedback = form.querySelector<HTMLElement>('[role="alert"]');
    if (!id || !feedback || (decision !== "approve" && decision !== "reject"))
      return;
    if (!note) {
      feedback.hidden = false;
      feedback.textContent = "请填写处理意见。";
      return;
    }
    const buttons = form.querySelectorAll("button");
    if (event.submitter.disabled) return;
    buttons.forEach((b) => {
      b.disabled = true;
    });
    feedback.hidden = true;
    try {
      await api.reviewProgressCorrection(id, decision, note);
      await refresh();
    } catch (error) {
      feedback.textContent =
        error instanceof Error ? error.message : "处理失败，请重试。";
      feedback.hidden = false;
    } finally {
      buttons.forEach((b) => {
        b.disabled = false;
      });
    }
  });
}
