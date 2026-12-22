#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
dest="${1:?Specify absolute output directory}"
[[ "$dest" == /* ]] || exit 1
mkdir -p "$dest"
stage=$(mktemp -d "$dest/assembly.XXXXXXXX")
mkdir "$stage/deploy"
cp deploy/{compose.yaml,Caddyfile,README.md,backup.sh,configure.sh} "$stage/deploy/"
bash deploy/package.sh "$stage/deploy/release"
chmod -R a+rX "$stage/deploy/release"
cp ذكرتي.md "$stage/"
(
 cd "$stage/deploy"
 find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum >SHA256SUMS
 sha256sum --quiet -c SHA256SUMS
)
tar -C "$stage" -czf "$dest/ShadowXSaaS-release.tar.gz" deploy ذكرتي.md
