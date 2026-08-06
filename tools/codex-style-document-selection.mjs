import { readFile, writeFile } from "node:fs/promises";

const mainPath = "apps/web/src/main.ts";
const mainSource = await readFile(mainPath, "utf8");
const ghostClass = `class="button button-ghost"`;
if (!mainSource.includes(ghostClass)) {
  throw new Error("Expected document selection ghost buttons were not found");
}
await writeFile(
  mainPath,
  mainSource.replaceAll(ghostClass, `class="button button-quiet"`),
  "utf8",
);

const stylesPath = "apps/web/src/styles.css";
const source = await readFile(stylesPath, "utf8");
const marker = `.document-selection-head label,
.document-selection-list label {`;
if (!source.includes(marker)) {
  throw new Error("Expected document selection CSS marker was not found");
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
await writeFile(stylesPath, source.replace(marker, `${addition}${marker}`), "utf8");
