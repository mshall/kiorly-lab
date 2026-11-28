#!/usr/bin/env bash
# Upload a built static SPA (vite `dist`) to its site bucket with the right cache headers. Used by .github/workflows/deploy.yml and for a manual sync.
#   scripts/sync-static-site.sh <dist-dir> <bucket> [distribution-id]        DRY_RUN=1 prints the aws commands instead of running them
# Rules (the "new version available" banner depends on them):
#   - hashed files under assets/ are immutable for a year and are NEVER deleted by a later deploy (a tab still running the old build keeps loading its lazy chunks until it reloads)
#   - everything else is synced with --delete and default headers, except the three files below
#   - index.html, sw.js (when present) and build-id.json are `no-cache` and uploaded LAST, so a new build id is never announced before the files it points to exist
#   - build-id.json is the version marker emitted by vite.config.ts ({ buildId, builtAt }); the CDN behaviour for /build-id.json has caching disabled as well
set -euo pipefail
DIST="${1:?usage: sync-static-site.sh <dist-dir> <bucket> [distribution-id]}"; BUCKET="${2:?bucket name}"; DIST_ID="${3:-}"
[ -f "$DIST/index.html" ] || { echo "no index.html in $DIST: build first" >&2; exit 1; }
[ -f "$DIST/build-id.json" ] || { echo "no build-id.json in $DIST: the build did not emit the version marker (vite.config.ts)" >&2; exit 1; }
run() { if [ "${DRY_RUN:-0}" = 1 ]; then echo "+ $*"; else "$@"; fi; }

[ -d "$DIST/assets" ] && run aws s3 sync "$DIST/assets" "s3://$BUCKET/assets" --only-show-errors --cache-control "public,max-age=31536000,immutable"
run aws s3 sync "$DIST" "s3://$BUCKET" --only-show-errors --delete --exclude "assets/*" --exclude index.html --exclude sw.js --exclude build-id.json
[ -f "$DIST/sw.js" ] && run aws s3 cp "$DIST/sw.js" "s3://$BUCKET/sw.js" --only-show-errors --cache-control "no-cache"
run aws s3 cp "$DIST/index.html" "s3://$BUCKET/index.html" --only-show-errors --cache-control "no-cache"
run aws s3 cp "$DIST/build-id.json" "s3://$BUCKET/build-id.json" --only-show-errors --cache-control "no-cache, no-store, must-revalidate" --content-type "application/json"
if [ -n "$DIST_ID" ] && [ "$DIST_ID" != "null" ]; then run aws cloudfront create-invalidation --distribution-id "$DIST_ID" --paths '/*'; fi
