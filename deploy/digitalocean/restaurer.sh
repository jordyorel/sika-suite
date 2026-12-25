#!/usr/bin/env bash
# Runs on the server: puts a backup of /opt/sika/backups in place of the database.
#   bash /opt/sika/releases/$(cat /opt/sika/version)/deploy/digitalocean/restaurer.sh NOM.dump
# The current database is backed up first. All or nothing: if it fails, the current one stays.
set -euo pipefail
export SIKA_DIR="${SIKA_DIR:-/opt/sika}"
NAME="${1:-}"
[ -n "$NAME" ] && [ -f "$SIKA_DIR/backups/$NAME" ] || { echo "Indiquez une sauvegarde de $SIKA_DIR/backups :"; ls "$SIKA_DIR/backups"; exit 1; }
export SIKA_VERSION="$(cat "$SIKA_DIR/version")"
dc() { docker compose --env-file "$SIKA_DIR/.env" -f "$SIKA_DIR/releases/$SIKA_VERSION/deploy/digitalocean/compose.yml" "$@"; }
dc up -d --wait db
echo "→ Sauvegarde de la base actuelle"
dc run --rm -T backup once </dev/null
trap 'dc up -d' EXIT # the app comes back whatever happens
dc stop app
echo "→ Remise de $NAME"
dc run --rm -T --entrypoint pg_restore backup --clean --if-exists --no-owner --no-privileges --single-transaction --exit-on-error -d sika "/backups/$NAME" </dev/null
dc exec -T db psql -U sika -qc 'ANALYZE docs' sika </dev/null
echo "Base en place."
