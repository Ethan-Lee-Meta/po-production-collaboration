import { api } from "./api.js";
import { escapeHtml } from "./domain.js";

export interface PasswordChangeValidation {
  message: string | null;
  valid: boolean;
}

export function validatePasswordChange(
  currentPassword: string,
  newPassword: string,
  confirmation: string,
): PasswordChangeValidation {
  if (!currentPassword) {
    return { valid: false, message: "请输入当前密码。" };
  }
  if (
    newPassword.length < 12 ||
    !/[A-Za-z]/.test(newPassword) ||
    !/[0-9]/.test(newPassword)
  ) {
    return {
      valid: false,
      message: "新密码至少 12 位，并且同时包含字母和数字。",
    };
  }
  if (newPassword !== confirmation) {
    return { valid: false, message: "两次输入的新密码不一致。" };
  }
  if (newPassword === currentPassword) {
    return { valid: false, message: "新密码不能与当前密码相同。" };
  }
  return { valid: true, message: null };
}

export function passwordChangeMarkup(forced: boolean, message = ""): string {
  return `
    <section class="account-security-panel">
      <header>
        <p class="section-code">ACCOUNT SECURITY</p>
        <h1>${forced ? "首次登录，请先修改密码" : "修改登录密码"}</h1>
        <p>${forced ? "这是首次使用或管理员刚重置了密码。完成修改后才能进入工作台。" : "修改后所有设备都会退出，请使用新密码重新登录。"}</p>
      </header>
      <form id="password-change-form" class="admin-stack-form">
        <label><span>当前密码</span><input name="currentPassword" type="password" autocomplete="current-password" required maxlength="128" /></label>
        <label><span>新密码</span><input name="newPassword" type="password" autocomplete="new-password" required minlength="12" maxlength="128" /></label>
        <label><span>再次输入新密码</span><input name="confirmation" type="password" autocomplete="new-password" required minlength="12" maxlength="128" /></label>
        <small>至少 12 位，同时包含字母和数字。</small>
        <p class="form-error" role="alert">${escapeHtml(message)}</p>
        <div class="admin-form-actions">
          <button class="button button-primary" type="submit">保存并重新登录</button>
          ${forced ? "" : '<button class="button button-secondary" type="button" data-cancel-password-change>取消</button>'}
        </div>
      </form>
    </section>`;
}

export function mountPasswordChange(options: {
  forced: boolean;
  onCancel?: () => void;
  onSuccess: () => void;
  root: HTMLElement;
}): void {
  const render = (message = ""): void => {
    options.root.innerHTML = passwordChangeMarkup(options.forced, message);
    options.root
      .querySelector<HTMLButtonElement>("[data-cancel-password-change]")
      ?.addEventListener("click", () => options.onCancel?.());
    options.root
      .querySelector<HTMLFormElement>("#password-change-form")
      ?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.currentTarget as HTMLFormElement;
        const data = new FormData(form);
        const currentPassword = String(data.get("currentPassword") ?? "");
        const newPassword = String(data.get("newPassword") ?? "");
        const confirmation = String(data.get("confirmation") ?? "");
        const validation = validatePasswordChange(
          currentPassword,
          newPassword,
          confirmation,
        );
        if (!validation.valid) {
          render(validation.message ?? "密码不符合要求。");
          return;
        }
        const submit = form.querySelector<HTMLButtonElement>(
          "button[type=submit]",
        );
        if (submit) submit.disabled = true;
        try {
          await api.changePassword(currentPassword, newPassword);
          options.onSuccess();
        } catch (error) {
          render(error instanceof Error ? error.message : "密码修改失败。");
        }
      });
  };
  render();
}
