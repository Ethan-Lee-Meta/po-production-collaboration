import { rm } from "node:fs/promises";

const allowedTargets = new Set(["coverage", "dist"]);
for (const target of process.argv.slice(2)) {
  if (!allowedTargets.has(target)) {
    throw new Error(`Unsupported clean target: ${target}`);
  }
  await rm(new URL(`${target}/`, import.meta.url), {
    force: true,
    recursive: true,
  });
}
