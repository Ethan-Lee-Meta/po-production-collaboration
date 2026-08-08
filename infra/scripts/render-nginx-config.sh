#!/usr/bin/env bash
set -Eeuo pipefail

if [[ $# -ne 3 ]]; then
  echo "Usage: $0 <template> <public-host> <output>" >&2
  exit 64
fi

template=$1
public_host=$(printf '%s' "$2" | tr '[:upper:]' '[:lower:]')
output=$3
placeholder=__PO_FLOW_PUBLIC_HOST__

if [[ ! -f "$template" ]]; then
  echo "Nginx template does not exist: $template" >&2
  exit 66
fi
if (( ${#public_host} > 253 )) ||
  [[ ! "$public_host" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]]; then
  echo "Invalid public hostname: $public_host" >&2
  exit 64
fi
if ! grep -Fq "$placeholder" "$template"; then
  echo "Nginx template is missing hostname placeholder: $template" >&2
  exit 65
fi

output_directory=$(dirname "$output")
mkdir -p "$output_directory"
temporary_output=$(mktemp "$output_directory/.po-flow-nginx.XXXXXX")
cleanup() {
  rm -f -- "$temporary_output"
}
trap cleanup EXIT

sed "s/$placeholder/$public_host/g" "$template" >"$temporary_output"
if grep -Fq "$placeholder" "$temporary_output"; then
  echo "Nginx hostname rendering did not replace every placeholder." >&2
  exit 65
fi
chmod 0644 "$temporary_output"
mv -f -- "$temporary_output" "$output"
trap - EXIT
