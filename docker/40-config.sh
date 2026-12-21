#!/bin/sh
set -eu

api=${TRUSTYCA_APP_API_URL:-https://localhost:8880}
mode=${TRUSTYCA_APP_LOGIN_RESPONSE_TYPE:-code}
out=${1:-/tmp/trustyca}

# The origin is used in both JavaScript and an nginx directive. Accept only
# a single HTTP(S) origin, without credentials, paths or query parameters.
invalid_origin() {
  echo 'TRUSTYCA_APP_API_URL must be an HTTP(S) origin with an optional port from 1 to 65535' >&2
  exit 1
}

api=${api%/}
if [ "$(printf '%s' "$api" | wc -l)" -ne 0 ] ||
   ! printf '%s\n' "$api" | grep -Eq '^https?://[a-zA-Z0-9][a-zA-Z0-9.-]*(:[0-9]{1,5})?$'; then
  invalid_origin
fi
case ${api#*://} in
  *:*)
    port=${api##*:}
    [ "$port" -ge 1 ] && [ "$port" -le 65535 ] || invalid_origin
    ;;
esac
case "$mode" in
  code|cookie) ;;
  *) echo 'TRUSTYCA_APP_LOGIN_RESPONSE_TYPE must be code or cookie' >&2; exit 1 ;;
esac

mkdir -p "$out"
printf 'window.__TRUSTYCA_RUNTIME_CONFIG__ = {"API_URL":"%s","LOGIN_RESPONSE_TYPE":"%s"};\n' \
  "$api" "$mode" > "$out/config.js"
printf 'set $api_origin "%s";\n' "$api" > "$out/api.conf"
