#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
pnpm run build:server
dest=${1:-deploy/release}
umask 022
mkdir -p "$dest"/{deploy,lib/db/tenancy,artifacts/api-server/{dist,platform,tenant}}
install -m 644 deploy/base.sql "$dest/deploy/"
install -m 644 lib/db/tenancy/{migrate,commerce-grants,platform-grants}.sql "$dest/lib/db/tenancy/"
install -m 644 artifacts/api-server/dist/*.mjs "$dest/artifacts/api-server/dist/"
for part in platform tenant; do
  install -m 644 artifacts/api-server/"$part"/*.{html,js,css} "$dest/artifacts/api-server/$part/"
done
git rev-parse HEAD > "$dest/REVISION"
find "$dest" -type d -exec chmod 755 {} +
