#!/usr/bin/env bash
set -Eeuo pipefail

if [[ $# -lt 1 || $# -gt 2 ]]; then
  echo "Usage: $0 <web-root> [expected-revision]" >&2
  exit 64
fi

web_root=$(realpath "$1")
expected_revision=${2:-}

required_files=(
  index.html
  translations.html
  release.json
  assets/main.js
  assets/styles.css
  assets/readability.css
  assets/progress-scrollbar.js
  assets/progress-presentation.js
  assets/translations-link.js
  assets/translations-admin.js
  assets/translations-admin.css
)

for relative_path in "${required_files[@]}"; do
  absolute_path="$web_root/$relative_path"
  if [[ ! -s "$absolute_path" ]]; then
    echo "Missing or empty production web artifact: $relative_path" >&2
    exit 66
  fi
done

if ! grep -Fq 'id="app"' "$web_root/index.html"; then
  echo "index.html is not the main application shell." >&2
  exit 65
fi
if ! grep -Fq '/assets/main.js' "$web_root/index.html"; then
  echo "index.html does not reference the main application bundle." >&2
  exit 65
fi
if ! grep -Fq 'id="translation-app"' "$web_root/translations.html"; then
  echo "translations.html is not the translation administration shell." >&2
  exit 65
fi
if ! grep -Fq '/assets/translations-admin.js' "$web_root/translations.html"; then
  echo "translations.html does not reference its administration bundle." >&2
  exit 65
fi
if cmp -s "$web_root/index.html" "$web_root/translations.html"; then
  echo "translations.html unexpectedly matches index.html." >&2
  exit 65
fi

if [[ -n "$expected_revision" && "$expected_revision" != "unknown" ]]; then
  actual_revision=$(node -e '
    const fs = require("node:fs");
    const file = process.argv[1];
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    if (typeof value.commit !== "string" || value.commit.length === 0) process.exit(2);
    process.stdout.write(value.commit);
  ' "$web_root/release.json")
  if [[ "$actual_revision" != "$expected_revision" ]]; then
    echo "Web release revision mismatch: expected $expected_revision, found $actual_revision" >&2
    exit 65
  fi
fi

echo "Production web artifacts verified: $web_root"
