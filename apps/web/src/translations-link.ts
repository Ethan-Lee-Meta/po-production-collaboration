interface SessionResponse {
  user: { permissions: string[] };
}

async function isAdministrator(): Promise<boolean> {
  const response = await fetch("/api/v1/auth/session", {
    credentials: "same-origin",
    headers: { accept: "application/json", "x-client-kind": "web" },
  });
  if (!response.ok) return false;
  const session = (await response.json()) as SessionResponse;
  return session.user.permissions.includes("system.admin");
}

function addLink(): boolean {
  if (document.querySelector("[data-translation-admin-link]")) return true;
  const userCard = document.querySelector<HTMLElement>(".sidebar .user-card");
  if (!userCard?.parentElement) return false;
  const link = document.createElement("a");
  link.href = "/translations.html";
  link.dataset.translationAdminLink = "true";
  link.textContent = "中英文对照 · 管理员";
  Object.assign(link.style, {
    display: "block",
    margin: "10px 12px",
    padding: "10px 12px",
    border: "1px solid rgba(255,255,255,.24)",
    color: "#f6f2e7",
    background: "rgba(255,255,255,.07)",
    textDecoration: "none",
    fontSize: "12px",
    letterSpacing: ".04em",
  });
  userCard.parentElement.insertBefore(link, userCard);
  return true;
}

async function install(): Promise<void> {
  if (!(await isAdministrator())) return;
  if (addLink()) return;
  const observer = new MutationObserver(() => {
    if (addLink()) observer.disconnect();
  });
  observer.observe(document.body, { childList: true, subtree: true });
  window.setTimeout(() => observer.disconnect(), 30_000);
}

void install();
