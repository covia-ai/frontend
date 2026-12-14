#!/usr/bin/env bash
# Start throwaway venues in Docker for the real-venue e2e suite (e2e/venue/):
#   - "E2E Venue"   at http://127.0.0.1:8080, where e2e/fixtures/real-venue.ts expects it
#   - "E2E Venue B" at http://127.0.0.1:8081, a second venue for switching tests
#
#   VENUE_IMAGE      image to run (default below)
#   VENUE_CONTAINER  container name prefix (default covia-frontend-e2e-venue;
#                    the second venue's container gets a "-b" suffix)
#
# Stop them with: docker stop covia-frontend-e2e-venue covia-frontend-e2e-venue-b
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
image="${VENUE_IMAGE:-ghcr.io/covia-ai/covia:dev}"
prefix="${VENUE_CONTAINER:-covia-frontend-e2e-venue}"

# start <container> <port> <venue name>: the venue reports its own URL, so the
# port is also written into its config.
start() {
  local name="$1" port="$2" venue_name="$3"
  local config
  config="$(mktemp -d)/venue.json"
  sed -e "s/\"port\": 8080/\"port\": ${port}/" -e "s/\"name\": \"E2E Venue\"/\"name\": \"${venue_name}\"/" \
    "$here/venue.json" > "$config"
  chmod 644 "$config"
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker run -d --rm --name "$name" -p "127.0.0.1:${port}:${port}" \
    -v "$config:/app/config/venue.json:ro" "$image" /app/config/venue.json >/dev/null
}

wait_ready() {
  local name="$1" base="$2"
  for _ in $(seq 1 60); do
    curl -sf "$base/api/v1/status" >/dev/null && break
    sleep 2
  done
  if ! curl -sf "$base/api/v1/status" >/dev/null; then
    echo "Venue did not become ready at $base" >&2
    docker logs "$name" >&2 || true
    exit 1
  fi
  echo "Venue $image ready at $base: $(curl -sf "$base/api/v1/status")" >&2
}

start "$prefix" 8080 "E2E Venue"
start "$prefix-b" 8081 "E2E Venue B"
wait_ready "$prefix" "http://127.0.0.1:8080"
wait_ready "$prefix-b" "http://127.0.0.1:8081"
