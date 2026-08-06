import { readFile, writeFile } from "node:fs/promises";

async function replaceOrThrow(path, before, after) {
  const source = await readFile(path, "utf8");
  if (!source.includes(before)) {
    throw new Error(`Expected format block was not found in ${path}`);
  }
  await writeFile(path, source.replace(before, after), "utf8");
}

await replaceOrThrow(
  "apps/web/src/document-selection.ts",
  `export function selectAllDocumentResults(
  ids: readonly string[],
): Set<string> {`,
  `export function selectAllDocumentResults(ids: readonly string[]): Set<string> {`,
);

await replaceOrThrow(
  "apps/web/src/main.ts",
  `    .join("")}</div><div class="document-selection-pagination">`,
  `    .join(
      "",
    )}</div><div class="document-selection-pagination">`,
);

await replaceOrThrow(
  "apps/web/src/main.ts",
  `  const selection = document.querySelector<HTMLElement>(
    "#document-selection",
  );`,
  `  const selection = document.querySelector<HTMLElement>("#document-selection");`,
);
