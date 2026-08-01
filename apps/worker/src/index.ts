import { API_VERSION } from "@po-flow/contracts";

export function runtimeLabel(): string {
  return `po-flow-worker:${API_VERSION}`;
}

if (process.env.NODE_ENV !== "test") {
  process.stdout.write(`${runtimeLabel()}\n`);
}
