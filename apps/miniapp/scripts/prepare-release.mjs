import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const defaultSourceDirectory = path.resolve(scriptDirectory, "..");
const sourceDirectory = path.resolve(option("source", defaultSourceDirectory));
const { version: buildVersion } = JSON.parse(
  await readFile(path.join(sourceDirectory, "package.json"), "utf8"),
);
const outputDirectory = path.resolve(
  option("output", path.join(sourceDirectory, ".release")),
);
const appId = option("app-id", process.env.WECHAT_MINIAPP_APPID);
const apiBaseUrl = option(
  "api-base-url",
  process.env.WECHAT_MINIAPP_API_BASE_URL,
)?.replace(/\/+$/, "");

if (!appId || !apiBaseUrl) {
  throw new Error("prepare-release requires --app-id and --api-base-url");
}
if (outputDirectory === sourceDirectory) {
  throw new Error("release output directory must differ from source directory");
}

const excludedRelativePaths = new Set([
  ".release",
  "README.md",
  "config.local.js",
  "project.private.config.json",
  "project.private.config.example.json",
  "scripts",
  "test",
  "pages/role-preview",
  "pages/role-preview-login",
  "services/role-preview-api.js",
]);

function relativeSourcePath(candidate) {
  return path.relative(sourceDirectory, candidate).split(path.sep).join("/");
}

function isExcluded(candidate) {
  const relative = relativeSourcePath(candidate);
  for (const excluded of excludedRelativePaths) {
    if (relative === excluded || relative.startsWith(`${excluded}/`))
      return true;
  }
  return false;
}

function overlapsOutput(candidate) {
  const absoluteCandidate = path.resolve(candidate);
  return (
    absoluteCandidate === outputDirectory ||
    outputDirectory.startsWith(`${absoluteCandidate}${path.sep}`)
  );
}

await rm(outputDirectory, { recursive: true, force: true });
await mkdir(outputDirectory, { recursive: true });

for (const entry of await readdir(sourceDirectory, { withFileTypes: true })) {
  const sourceEntry = path.join(sourceDirectory, entry.name);
  if (isExcluded(sourceEntry) || overlapsOutput(sourceEntry)) continue;
  await cp(sourceEntry, path.join(outputDirectory, entry.name), {
    recursive: entry.isDirectory(),
    force: true,
    filter: (candidate) => !isExcluded(candidate) && !overlapsOutput(candidate),
  });
}

const appJsonPath = path.join(outputDirectory, "app.json");
const appJson = JSON.parse(await readFile(appJsonPath, "utf8"));
appJson.pages = appJson.pages.filter(
  (page) =>
    page !== "pages/role-preview/index" &&
    page !== "pages/role-preview-login/index",
);
await writeFile(appJsonPath, `${JSON.stringify(appJson, null, 2)}\n`, "utf8");

await writeFile(
  path.join(outputDirectory, "config.local.js"),
  `module.exports = {\n  API_BASE_URL: ${JSON.stringify(apiBaseUrl)},\n  ROLE_PREVIEW_ENABLED: false,\n  BUILD_VERSION: ${JSON.stringify(buildVersion)},\n};\n`,
  "utf8",
);

await writeFile(
  path.join(outputDirectory, "project.private.config.json"),
  `${JSON.stringify(
    {
      appid: appId,
      setting: {
        urlCheck: true,
        compileHotReLoad: false,
      },
    },
    null,
    2,
  )}\n`,
  "utf8",
);

console.log(`Miniapp release package prepared: ${outputDirectory}`);
