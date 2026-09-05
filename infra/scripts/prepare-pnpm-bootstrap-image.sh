#!/usr/bin/env bash
set -Eeuo pipefail

repository_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
pnpm_version=${PNPM_BOOTSTRAP_VERSION:-11.18.0}
pnpm_source=${PNPM_BOOTSTRAP_SOURCE:-$HOME/.cache/node/corepack/v1/pnpm/$pnpm_version}
store_source=${PNPM_STORE_SOURCE:-$HOME/.local/share/pnpm/store/v11}

for command in cp docker git node pnpm tar; do
  command -v "$command" >/dev/null 2>&1 || {
    printf 'Required command is unavailable: %s\n' "$command" >&2
    exit 1
  }
done

test -f "$pnpm_source/package.json" || {
  printf 'Pinned pnpm cache is unavailable: %s\n' "$pnpm_source" >&2
  exit 1
}
test -d "$store_source/files" || {
  printf 'pnpm content-addressable store is unavailable: %s\n' "$store_source" >&2
  exit 1
}

actual_version=$(node -p "require(process.argv[1]).version" "$pnpm_source/package.json")
test "$actual_version" = "$pnpm_version" || {
  printf 'Expected pnpm %s but found %s\n' "$pnpm_version" "$actual_version" >&2
  exit 1
}
test "$(pnpm --version)" = "$pnpm_version" || {
  printf 'Active pnpm version does not match pinned version %s.\n' "$pnpm_version" >&2
  exit 1
}

commit_sha=$(git -C "$repository_root" rev-parse HEAD)
case "$commit_sha" in
  *[!0-9a-f]*|'')
    printf 'Unexpected Git commit identifier: %s\n' "$commit_sha" >&2
    exit 1
    ;;
esac
image="po-flow-production-build:v3-${pnpm_version}-${commit_sha:0:16}"
if docker image inspect "$image" >/dev/null 2>&1; then
  printf '%s\n' "$image"
  exit 0
fi

# Keep dependency linking, compilation and pnpm deploy on the runner's native
# filesystem. Docker overlayfs can be prohibitively slow for these operations.
(
  cd "$repository_root"
  CI=true pnpm install --frozen-lockfile --offline --store-dir="$store_source"
  pnpm --filter @po-flow/api... build
  pnpm --filter @po-flow/web... build
  printf '{"commit":"%s"}\n' "$commit_sha" > apps/web/dist/release.json
  pnpm --filter @po-flow/worker... build
) >&2

staging_root=$(mktemp -d "${TMPDIR:-/tmp}/po-flow-production-build.XXXXXX")
cleanup() {
  case "$staging_root" in
    "${TMPDIR:-/tmp}"/po-flow-production-build.*) rm -rf -- "$staging_root" ;;
    *) printf 'Refusing to remove unexpected production build path: %s\n' "$staging_root" >&2 ;;
  esac
}
trap cleanup EXIT

mkdir -p \
  "$staging_root/rootfs/opt/po-flow-api" \
  "$staging_root/rootfs/opt/po-flow-worker" \
  "$staging_root/rootfs/opt/po-flow-web"
(
  cd "$repository_root"
  pnpm --filter @po-flow/api deploy --prod --legacy \
    --cpu x64 --os linux \
    "$staging_root/rootfs/opt/po-flow-api"
  pnpm --filter @po-flow/worker deploy --prod --legacy \
    --cpu x64 --os linux \
    "$staging_root/rootfs/opt/po-flow-worker"
) >&2
cp -a "$repository_root/apps/web/dist/." \
  "$staging_root/rootfs/opt/po-flow-web/"
printf '%s\n' "$commit_sha" > "$staging_root/rootfs/opt/po-flow-build-commit"

tar --create --file=- --numeric-owner --owner=0 --group=0 \
  -C "$staging_root/rootfs" . \
  | docker import \
      --change "LABEL org.opencontainers.image.description=po-flow-offline-production-build" \
      --change "LABEL org.opencontainers.image.version=$pnpm_version" \
      --change "LABEL org.opencontainers.image.revision=$commit_sha" \
      - "$image" >/dev/null

test "$(docker image inspect "$image" --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}')" = "$commit_sha"
printf '%s\n' "$image"
