#!/usr/bin/env bash
# Sends this Mac's database to the server (venues, menus, accounts, photos). Run once, before opening:
#   deploy/digitalocean/envoyer-base.sh root@IP
# It REPLACES the server's database. The server's own is backed up first (/opt/sika/backups).
set -euo pipefail
cd "$(dirname "$0")/../.."
HOST="${1:-}"; [ -n "$HOST" ] || { sed -n '2,5p' "$0"; exit 1; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
echo "→ Copie propre de la base de ce Mac"
node --disable-warning=ExperimentalWarning scripts/export-db.js "$TMP/sika.db"
printf '\nRemplacer la base du serveur %s par cette copie ? Écrivez oui : ' "$HOST"; read -r ok
[ "$ok" = oui ] || { echo "Annulé."; exit 1; }
gzip -c "$TMP/sika.db" | ssh "$HOST" "cat > /opt/sika/data/arrivee.db.gz"
ssh "$HOST" bash -s <<'S'
set -euo pipefail
cd /opt/sika/data; gunzip -f arrivee.db.gz
export SIKA_VERSION="$(cat ../version)"
dc() { docker compose --env-file ../.env -f "../releases/$SIKA_VERSION/deploy/digitalocean/compose.yml" "$@"; }
[ ! -f sika-suite.db ] || dc run --rm --no-deps -T backup node --disable-warning=ExperimentalWarning scripts/backup.js </dev/null
dc stop app backup
rm -f sika-suite.db-wal sika-suite.db-shm
mv arrivee.db sika-suite.db; chown 1000:1000 sika-suite.db; chmod 600 sika-suite.db
dc up -d
echo "Base en place."
S
