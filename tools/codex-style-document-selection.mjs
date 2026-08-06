import { readFile, writeFile } from "node:fs/promises";

async function replaceOrThrow(path, before, after) {
  const source = await readFile(path, "utf8");
  if (!source.includes(before)) {
    throw new Error(`Expected style block was not found in ${path}`);
  }
  await writeFile(path, source.replace(before, after), "utf8");
}

await replaceOrThrow(
  "apps/web/src/main.ts",
  `class="button button-ghost"`,
  `class="button button-quiet"`,
);

const stylesPath = "apps/web/src/styles.css";
const source = await readFile(stylesPath, "utf8");
const normalized = source.replaceAll(
  `class="button button-ghost"`,
  `class="button button-quiet"`,
);
const marker = `.document-selection-head label,
.document-selection-list label {`;
if (!normalized.includes(marker)) {
  throw new Error(`Expected document selection CSS marker was not found`);
}
const addition = `.document-selection-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.document-selection-actions .button,
.document-selection-pagination .button {
  min-height: 32px;
  padding: 0 10px;
  font-size: 9px;
}
.document-selection-pagination {
  display: flex;
  margin-top: 9px;
  align-items: center;
  justify-content: center;
  gap: 10px;
}
.document-selection-pagination span {
  min-width: 86px;
  color: var(--muted);
  font-size: 9px;
  text-align: center;
}
`;
await writeFile(stylesPath, normalized.replace(marker, `${addition}${marker}`), "utf8");
