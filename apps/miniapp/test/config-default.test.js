const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");

test("committed miniapp config defaults to loopback instead of a historical server", async () => {
  const source = await readFile(
    path.join(__dirname, "..", "config.js"),
    "utf8",
  );
  assert.match(source, /http:\/\/127\.0\.0\.1:8080\/api\/v1/);
  assert.doesNotMatch(source, /47\.120\.61\.170/);
});
