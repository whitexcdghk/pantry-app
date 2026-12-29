#!/bin/sh
# Copies the live D1 database to this computer and keeps the last 30. Run it every night (cron, launchd).
# Needs `npx wrangler login`, or CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID. To restore: docs/design.md.
set -eu
umask 077
cd "$(dirname "$0")"
DIR="${PANTRY_BACKUPS:-$HOME/pantry-backups}"
mkdir -p "$DIR"
export CI=1 WRANGLER_SEND_METRICS=false
OUT="$DIR/pantry-$(date +%Y-%m-%d).sql"
NEW="$OUT.new"
trap 'rm -f "$NEW"' EXIT
fail() { echo "$(date '+%F %T') BACKUP FAILED: $1"; exit 1; }
npx wrangler d1 export pantry --remote --output "$NEW" >/dev/null || fail "could not download"
# Only keep a copy that opens as a sound database with our tables in it.
SUM=$( (cat "$NEW"; echo "SELECT (SELECT integrity_check FROM pragma_integrity_check) || ', ' || (SELECT count(*) FROM products) || ' products, ' || (SELECT count(*) FROM items) || ' items, ' || (SELECT count(*) FROM shopping) || ' shopping, ' || (SELECT count(*) FROM events) || ' events';") | sqlite3 -bail :memory: ) || fail "the copy does not open"
case "$SUM" in "ok, "[1-9]*) ;; *) fail "the copy is not sound: $SUM" ;; esac
mv "$NEW" "$OUT"
ls -1t "$DIR"/pantry-????-??-??.sql | tail -n +31 | while read -r f; do rm -f "$f"; done
echo "$(date '+%F %T') ok: $OUT ($SUM)"
