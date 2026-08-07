import { copyFile } from "node:fs/promises";

await Promise.all([
  copyFile(
    new URL("index.html", import.meta.url),
    new URL("dist/index.html", import.meta.url),
  ),
  copyFile(
    new URL("translations.html", import.meta.url),
    new URL("dist/translations.html", import.meta.url),
  ),
  copyFile(
    new URL("src/styles.css", import.meta.url),
    new URL("dist/assets/styles.css", import.meta.url),
  ),
  copyFile(
    new URL("src/readability.css", import.meta.url),
    new URL("dist/assets/readability.css", import.meta.url),
  ),
  copyFile(
    new URL("src/translations-admin.css", import.meta.url),
    new URL("dist/assets/translations-admin.css", import.meta.url),
  ),
  copyFile(
    new URL("src/admin-page.css", import.meta.url),
    new URL("dist/assets/admin-page.css", import.meta.url),
  ),
  copyFile(
    new URL("src/miniapp-identity-admin.css", import.meta.url),
    new URL("dist/assets/miniapp-identity-admin.css", import.meta.url),
  ),
  copyFile(
    new URL("src/style-image-ui.css", import.meta.url),
    new URL("dist/assets/style-image-ui.css", import.meta.url),
  ),
]);
