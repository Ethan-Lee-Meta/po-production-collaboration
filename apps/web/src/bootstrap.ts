import { installRuntimeErrorReporting } from "./runtime-error-reporter.js";

export interface BootstrapOptions {
  onEscape(): void;
  onHashChange(): void | Promise<void>;
  start(): void | Promise<void>;
  window: Window;
}

export function bootstrapApplication(options: BootstrapOptions): void {
  installRuntimeErrorReporting(options.window);
  options.window.addEventListener("hashchange", () => {
    void options.onHashChange();
  });
  options.window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") options.onEscape();
  });
  void options.start();
}
