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

grep -Fq "server_name app.example.com;" "$rendered"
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
same_origin_frame_count=$(grep -Fc 'add_header X-Frame-Options "SAMEORIGIN" always;' "$rendered")
if (( same_origin_frame_count != 1 )); then
  echo "Only the translation page may allow same-origin framing." >&2
  exit 1
fi
deny_frame_count=$(grep -Fc 'add_header X-Frame-Options "DENY" always;' "$rendered")
if (( deny_frame_count != 4 )); then
  echo "Every other HTTPS response location must deny framing." >&2
  exit 1
fi
self_frame_ancestor_count=$(grep -Fc "frame-ancestors 'self'" "$rendered")
if (( self_frame_ancestor_count != 1 )); then
  echo "Only the translation page may declare a same-origin frame ancestor." >&2
  exit 1
fi
no_frame_ancestor_count=$(grep -Fc "frame-ancestors 'none'" "$rendered")
if (( no_frame_ancestor_count != 4 )); then
  echo "Every other HTTPS response location must block frame ancestors." >&2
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
