#!/usr/bin/env bash
# Start a throwaway venue in Docker for the real-venue e2e suite (e2e/venue/),
# at http://127.0.0.1:8080, where e2e/fixtures/real-venue.ts expects it.
#
#   VENUE_IMAGE      image to run (default below)
#   VENUE_CONTAINER  container name (default covia-frontend-e2e-venue)
#
# Stop it with: docker stop covia-frontend-e2e-venue
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
image="${VENUE_IMAGE:-ghcr.io/covia-ai/covia:dev}"
name="${VENUE_CONTAINER:-covia-frontend-e2e-venue}"
base="http://127.0.0.1:8080"

config="$(mktemp -d)/venue.json"
cp "$here/venue.json" "$config"
chmod 644 "$config"

docker rm -f "$name" >/dev/null 2>&1 || true
docker run -d --rm --name "$name" -p 127.0.0.1:8080:8080 \
  -v "$config:/app/config/venue.json:ro" "$image" /app/config/venue.json >/dev/null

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
