#!/usr/bin/env bash
# Puts Sika Suite online on a DigitalOcean Droplet (Ubuntu), and updates it. Run from the Mac:
#   deploy/digitalocean/deploy.sh root@IP app.mondomaine.com    first time
#   deploy/digitalocean/deploy.sh root@IP                       every update
# Sends the last commit (never unfinished files), backs the database up, starts the new version,
# and puts the previous one back if the new one does not answer.
set -euo pipefail
cd "$(dirname "$0")/../.."
HOST="${1:-}"; DOMAIN="${2:-}"
[ -n "$HOST" ] || { sed -n '2,6p' "$0"; exit 1; }
[[ -z "$DOMAIN" || "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]] || { echo "Domaine invalide : $DOMAIN (sans https://)"; exit 1; }
VERSION="$(git rev-parse --short HEAD)"
[ -z "$(git status --porcelain)" ] || echo "Note : des fichiers modifiés ne sont pas commités, ils ne partent pas en ligne."
echo "→ Envoi de la version $VERSION"
ssh "$HOST" "mkdir -p /opt/sika/releases/$VERSION"
git archive --format=tar.gz HEAD package.json package-lock.json server.js src scripts public Dockerfile .dockerignore deploy | ssh "$HOST" "tar xzf - -C /opt/sika/releases/$VERSION"
ssh "$HOST" "bash /opt/sika/releases/$VERSION/deploy/digitalocean/server.sh '$VERSION' '$DOMAIN'"
