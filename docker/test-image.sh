#!/bin/sh
# Run both session configurations without a live API or a fixed host port.
set -eu
image=$1
tmp=$(mktemp -d)
container=
cleanup() {
  if [ -n "$container" ]; then
    docker logs "$container" >&2
    docker rm -f "$container" >/dev/null
  fi
  rm -rf "$tmp"
}
trap cleanup EXIT

# Exercise both ends of the allowed port range.
for mode in code cookie; do
  api=https://api.example.test:1
  set --
  if [ "$mode" = cookie ]; then
    api=https://api.example.test:65535
    set -- -e TRUSTYCA_APP_LOGIN_RESPONSE_TYPE=cookie
  fi
  container=$(docker run -d -p 127.0.0.1::8080 -e "TRUSTYCA_APP_API_URL=$api/" "$@" "$image")
  url=http://$(docker port "$container" 8080/tcp)
  # Docker can reset a connection to the published port before nginx listens.
  # Retry only this startup GET. All subsequent requests must work immediately.
  curl -fsS --retry 5 --retry-all-errors --retry-delay 1 --max-time 3 \
      "$url/" -o "$tmp/index" 2>"$tmp/startup" || {
    status=$?
    echo "nginx did not become ready for $mode at $url/" >&2
    cat "$tmp/startup" >&2
    exit "$status"
  }
  grep -F '<script src="config.js">' "$tmp/index" >/dev/null
  curl -fsS "$url/config.js" -D "$tmp/headers" -o "$tmp/config"
  grep -Fi 'Cache-Control: no-store' "$tmp/headers"
  grep -F "\"API_URL\":\"$api\",\"LOGIN_RESPONSE_TYPE\":\"$mode\"" "$tmp/config"

  curl -fsS "$url/issuers/setup" -D "$tmp/headers" -o "$tmp/route"
  cmp "$tmp/index" "$tmp/route"
  grep -Fi 'Cache-Control: no-cache' "$tmp/headers"
  grep -Fi "script-src 'self';" "$tmp/headers"
  grep -Fi "connect-src 'self' $api;" "$tmp/headers"
  if grep -F '<script>' "$tmp/index"; then
    echo 'Inline script blocked by CSP' >&2
    exit 1
  fi
  bundle=$(grep -Eo 'main-[A-Za-z0-9_-]+\.js' "$tmp/index")
  curl -fsS "$url/$bundle" -D "$tmp/headers" -o /dev/null
  grep -Fi 'Cache-Control: public, max-age=31536000, immutable' "$tmp/headers"
  test "$(curl -sS -o /dev/null -w '%{http_code}' "$url/chunk-missing.js")" = 404
  docker rm -f "$container" >/dev/null
  container=
done

# Reject out-of-range ports and values that could escape into JS or nginx.
for invalid in 'https://api.example.test";' https://api.example.test:0 \
    https://api.example.test:65536 https://api.example.test:99999; do
  if docker run --rm -e "TRUSTYCA_APP_API_URL=$invalid" \
      "$image" nginx -t >"$tmp/invalid" 2>&1; then
    echo "Accepted invalid API origin $invalid" >&2
    exit 1
  fi
  if ! grep -Fq 'TRUSTYCA_APP_API_URL must be an HTTP(S) origin' "$tmp/invalid"; then
    cat "$tmp/invalid" >&2
    exit 1
  fi
done
echo 'Docker image checks passed for code, cookie and rejection of invalid API origins.'
