#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
set -o noclobber
if [[ -f .env || $# != 1 || ! "$1" =~ ^[a-z0-9][a-z0-9.-]+\.[a-z]{2,63}$ ]]; then
 echo "Provide one lowercase domain you own. Existing .env files will not be overwritten." >&2
 exit 1
fi
for label in ${1//./ }; do
 [[ ${#label} -le 63 && "$label" != -* && "$label" != *- ]] || exit 1
done
[[ "$1" != *..* && ${#1} -le 206 ]] || exit 1
{
 echo "MAIN_HOST=$1"
 echo "PLATFORM_HOST=panel.$1"
 echo "STORE_BASE_DOMAIN=shops.$1"
 for key in DB_ROOT COMMERCE_DB_PASSWORD PLATFORM_DB_PASSWORD STORE_JWT_SECRET PLATFORM_PASSWORD MERCHANT_PASSWORD; do
   value=$(openssl rand -hex 32)
   echo "$key=$value"
 done
} >.env
echo "Created private .env. Save both login passwords in a password manager before initialization."
