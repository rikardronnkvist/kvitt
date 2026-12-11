#!/bin/sh
set -eu

tagline=$(printf '%s' "${VITE_TAGLINE:-}" | od -An -v -t x1 | awk '{ for (i = 1; i <= NF; i++) printf "%%%s", $i }')
printf 'window.__trippConfig = { tagline: decodeURIComponent("%s") };\n' "$tagline" > "${1:-/usr/share/nginx/html/config.js}"
