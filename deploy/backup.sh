#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
mkdir -p backups
file="backups/shadow-$(date -u +%Y%m%dT%H%M%SZ).dump"
set -o noclobber
docker compose exec -T db pg_dump -U installer -d shadow -Fc > "$file.partial"
docker compose exec -T db pg_restore --list < "$file.partial" >/dev/null
mv "$file.partial" "$file"
sha256sum "$file" > "$file.sha256"
echo "$file"
