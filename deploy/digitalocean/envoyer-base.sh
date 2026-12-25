#!/usr/bin/env bash
# Sends this Mac's database to the server (venues, menus, accounts, photos). Run once, before opening:
#   deploy/digitalocean/envoyer-base.sh root@IP
# It REPLACES the server's database. The server's own is backed up first (/opt/sika/backups).
set -euo pipefail
cd "$(dirname "$0")/../.."
HOST="${1:-}"; [ -n "$HOST" ] || { sed -n '2,5p' "$0"; exit 1; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
echo "→ Copie propre de la base de ce Mac"
scripts/db.sh export > "$TMP/arrivee.dump"
printf '\nRemplacer la base du serveur %s par cette copie ? Écrivez oui : ' "$HOST"; read -r ok
[ "$ok" = oui ] || { echo "Annulé."; exit 1; }
ssh "$HOST" "umask 077; cat > /opt/sika/backups/arrivee.dump" < "$TMP/arrivee.dump"
ssh "$HOST" 'bash "/opt/sika/releases/$(cat /opt/sika/version)/deploy/digitalocean/restaurer.sh" arrivee.dump && rm /opt/sika/backups/arrivee.dump'
