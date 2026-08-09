import { copyFile, readFile, readdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export function styleAssetNames(entries) {
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".css"))
    .map((entry) => entry.name)
    .sort();
}

export function hasBrowserIncompatibleStyleImport(source) {
  return /\bimport\s+(?:[^"']+\s+from\s+)?["'][^"']+\.css["']/.test(source);
}

async function assertBrowserCompatibleModules() {
  const emittedDirectory = new URL("dist/assets/", import.meta.url);
  const scriptNames = (await readdir(emittedDirectory))
    .filter((name) => name.endsWith(".js"))
    .sort();
  const incompatible = [];
  for (const name of scriptNames) {
    const source = await readFile(new URL(name, emittedDirectory), "utf8");
    if (hasBrowserIncompatibleStyleImport(source)) incompatible.push(name);
  }
  if (incompatible.length > 0) {
    throw new Error(
      `Browser modules must load stylesheets from HTML: ${incompatible.join(", ")}`,
    );
  }
}

export async function buildStaticAssets() {
  const sourceDirectory = new URL("src/", import.meta.url);
  const styleAssets = styleAssetNames(
    await readdir(sourceDirectory, { withFileTypes: true }),
  );

  await Promise.all([
    copyFile(
      new URL("index.html", import.meta.url),
      new URL("dist/index.html", import.meta.url),
    ),
    copyFile(
      new URL("translations.html", import.meta.url),
      new URL("dist/translations.html", import.meta.url),
    ),
    ...styleAssets.map((asset) =>
      copyFile(
        new URL(asset, sourceDirectory),
        new URL(`dist/assets/${asset}`, import.meta.url),
      ),
    ),
  ]);
  await assertBrowserCompatibleModules();
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await buildStaticAssets();
}
