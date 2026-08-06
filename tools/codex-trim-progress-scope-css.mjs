import { readFile, writeFile } from "node:fs/promises";

const path = "apps/web/src/styles.css";
const source = await readFile(path, "utf8");
await writeFile(path, `${source.trimEnd()}\n`, "utf8");
