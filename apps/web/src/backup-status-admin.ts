import { ApiError, api } from "./api.js";
import { escapeHtml, formatDateTime } from "./domain.js";
import type { BackupStatus } from "./types.js";

function statusCopy(status: BackupStatus["status"]): {
  eyebrow: string;
  label: string;
  message: string;
} {
  if (status === "ready") {
    return {
      eyebrow: "RECOVERY READY",
      label: "恢复门禁就绪",
      message: "最近备份与隔离恢复演练相互匹配，可作为生产变更依据。",
    };
  }
  if (status === "warning") {
    return {
      eyebrow: "ATTENTION",
      label: "需要留意",
      message: "核心恢复证据有效，但当前存在维护状态或非阻断提醒。",
    };
  }
  if (status === "blocked") {
    return {
      eyebrow: "GATE BLOCKED",
      label: "生产门禁已阻止",
      message: "当前证据不足以安全部署，请先处理下方阻断项。",
    };
  }
  return {
    eyebrow: "NO VERIFIED EVIDENCE",
    label: "尚无可用状态",
    message: "系统还没有可验证的备份目录状态，请先执行生产备份流程。",
  };
}

function value(value: string | number | null | undefined): string {
  return value === null || value === undefined || value === ""
    ? "—"
    : escapeHtml(String(value));
}

export function backupStatusMarkup(status: BackupStatus): string {
  const copy = statusCopy(status.status);
  const backup = status.latestBackup;
  const rehearsal = status.latestRehearsal;
  const issues = status.issues.length
    ? status.issues
        .map(
          (issue) =>
            `<li data-severity="${issue.severity}"><span>${issue.severity === "blocked" ? "阻" : "提"}</span><div><b>${escapeHtml(issue.message)}</b><small>${escapeHtml(issue.code)}</small></div></li>`,
        )
        .join("")
    : '<li data-severity="ready"><span>✓</span><div><b>没有发现阻断项</b><small>backup_and_restore_evidence_match</small></div></li>';
  return `
    <section class="backup-dossier" data-backup-status="${status.status}" aria-live="polite">
      <header class="backup-dossier__masthead">
        <div><p>${copy.eyebrow}</p><h2>${copy.label}</h2><span class="backup-dossier__summary">${copy.message}</span></div>
        <div class="backup-dossier__seal" aria-label="当前状态 ${copy.label}"><i></i><b>${status.status === "ready" ? "READY" : status.status.toUpperCase()}</b></div>
      </header>
      <div class="backup-dossier__grid">
        <article class="backup-ledger backup-ledger--primary">
          <p>LAST VERIFIED SET</p>
          <h3>${value(backup?.backupId)}</h3>
          <dl>
            <div><dt>验证时间</dt><dd>${backup ? formatDateTime(backup.verifiedAt) : "—"}</dd></div>
            <div><dt>数据库结构</dt><dd>${value(backup?.schemaHead)}</dd></div>
            <div><dt>发布版本</dt><dd>${value(backup?.release.slice(0, 12))}</dd></div>
            <div><dt>一致性</dt><dd>${backup?.consistent ? "已验证" : "未验证"}</dd></div>
          </dl>
        </article>
        <article class="backup-ledger">
          <p>DURABLE CONTENT</p>
          <div class="backup-ledger__counts">
            <span><b>${value(backup?.userCount)}</b><small>用户</small></span>
            <span><b>${value(backup?.durableAuditCount)}</b><small>操作日志</small></span>
            <span><b>${value(backup?.referencedFileCount)}</b><small>引用文件</small></span>
            <span><b>${value(backup?.archivedFileCount)}</b><small>归档文件</small></span>
          </div>
        </article>
        <article class="backup-ledger">
          <p>RESTORE REHEARSAL</p>
          <h3>${rehearsal?.current ? "凭证有效" : "凭证不可用"}</h3>
          <dl>
            <div><dt>对应备份</dt><dd>${value(rehearsal?.backupId)}</dd></div>
            <div><dt>完成时间</dt><dd>${rehearsal ? formatDateTime(rehearsal.completedAt) : "—"}</dd></div>
            <div><dt>有效期至</dt><dd>${rehearsal ? formatDateTime(rehearsal.expiresAt) : "—"}</dd></div>
            <div><dt>维护状态</dt><dd>${status.maintenance.active ? "只读维护中" : "正常写入"}</dd></div>
          </dl>
        </article>
        <article class="backup-ledger backup-ledger--issues">
          <p>GATE FINDINGS</p>
          <ul>${issues}</ul>
        </article>
      </div>
      <footer><span>检查时间 ${formatDateTime(status.checkedAt)} · 环境 ${escapeHtml(status.environment)}</span><span>仅展示经过清洗的状态摘要，不包含服务器位置或凭据。</span><button type="button" class="button button-secondary" data-refresh-backup-status>刷新状态</button></footer>
    </section>`;
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : "读取备份状态失败。";
}

export async function mountBackupStatusAdmin(root: HTMLElement): Promise<void> {
  const load = async (): Promise<void> => {
    root.innerHTML =
      '<section class="loading-state"><span></span><p>正在核对备份与恢复凭证...</p></section>';
    try {
      root.innerHTML = backupStatusMarkup(await api.backupStatus());
      root
        .querySelector<HTMLButtonElement>("[data-refresh-backup-status]")
        ?.addEventListener("click", () => void load());
    } catch (error) {
      root.innerHTML = `<section class="admin-empty"><b>备份状态读取失败</b><span>${escapeHtml(errorMessage(error))}</span><button type="button" class="button button-secondary" data-refresh-backup-status>重试</button></section>`;
      root
        .querySelector<HTMLButtonElement>("[data-refresh-backup-status]")
        ?.addEventListener("click", () => void load());
    }
  };
  await load();
}
