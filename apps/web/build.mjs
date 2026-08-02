import { copyFile } from "node:fs/promises";

await Promise.all([
  copyFile(
    new URL("index.html", import.meta.url),
    new URL("dist/index.html", import.meta.url),
  ),
  copyFile(
    new URL("src/styles.css", import.meta.url),
    new URL("dist/assets/styles.css", import.meta.url),
  ),
]);
