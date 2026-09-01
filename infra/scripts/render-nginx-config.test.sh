#!/usr/bin/env bash
set -Eeuo pipefail

repository_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
renderer="$repository_root/infra/scripts/render-nginx-config.sh"
template="$repository_root/infra/nginx/po-flow.conf"
test_root=$(mktemp -d /tmp/po-flow-nginx-render.XXXXXX)
cleanup() {
  rm -r -- "$test_root"
}
trap cleanup EXIT

rendered="$test_root/po-flow.conf"
bash "$renderer" "$template" app.example.com "$rendered"

server_name_count=$(grep -Fc "server_name app.example.com www.app.example.com;" "$rendered")
if (( server_name_count != 2 )); then
  echo "HTTP and HTTPS servers must both accept the primary and www hostnames." >&2
  exit 1
fi
grep -Fq 'return 308 https://app.example.com$request_uri;' "$rendered"
grep -Fq "return 444;" "$rendered"
grep -Fq "ssl_reject_handshake on;" "$rendered"
if grep -Fq "__PO_FLOW_PUBLIC_HOST__" "$rendered"; then
  echo "Rendered Nginx configuration still contains the hostname placeholder." >&2
  exit 1
fi
if grep -Fq "includeSubDomains" "$rendered"; then
  echo "HSTS must not claim unverified subdomains." >&2
  exit 1
fi

security_header_count=$(grep -Fc 'add_header X-Content-Type-Options "nosniff" always;' "$rendered")
if (( security_header_count != 5 )); then
  echo "Every HTTPS response location must retain the security header set." >&2
  exit 1
fi
grep -Fq 'add_header Cache-Control "no-store" always;' "$rendered"
cache_revalidate_count=$(grep -Fc 'add_header Cache-Control "no-cache" always;' "$rendered")
if (( cache_revalidate_count != 3 )); then
  echo "HTML and static assets must use the expected revalidation policy." >&2
  exit 1
fi

for unsafe_host in \
  "example.com/path" \
  "example.com:443" \
  "-example.com" \
  "example..com" \
  'example.com;return 200'; do
  if bash "$renderer" "$template" "$unsafe_host" "$test_root/rejected.conf"; then
    echo "Expected unsafe hostname to be rejected: $unsafe_host" >&2
    exit 1
  fi
done

printf 'Nginx hostname rendering tests passed.\n'
