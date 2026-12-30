#!/usr/bin/env bash
# Runs on the Droplet, called by deploy.sh: installs what is missing, then switches to the version.
set -euo pipefail
VERSION="$1"; DOMAIN="${2:-}"
export SIKA_DIR="${SIKA_DIR:-/opt/sika}"
SRC="$SIKA_DIR/releases/$VERSION"
ENV="$SIKA_DIR/.env"

if ! docker compose version >/dev/null 2>&1; then
  echo "→ Première installation (Docker, pare-feu, mémoire d'appoint)"
  export DEBIAN_FRONTEND=noninteractive
  # One command per line: "set -e" does not stop on a failure in the middle of "a && b".
  apt-get update -q
  apt-get install -yq docker.io docker-compose-v2 docker-buildx ufw
  ufw allow 22/tcp
  ufw allow 80/tcp
  ufw allow 443/tcp
  ufw --force enable
  if [ -z "$(swapon --show)" ]; then
    fallocate -l 1G /swapfile
    chmod 600 /swapfile
    mkswap /swapfile
    swapon /swapfile
    echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
fi

mkdir -p "$SIKA_DIR/postgres" "$SIKA_DIR/backups" "$SIKA_DIR/videos"
chown 1000:1000 "$SIKA_DIR/videos" # the app runs as "node" in its container
chmod 700 "$SIKA_DIR/backups"
[ -f "$ENV" ] || { (umask 077; cp "$SRC/deploy/digitalocean/.env.example" "$ENV"); [ -n "$DOMAIN" ] || { echo "Première fois : ajoutez le domaine à la commande."; rm "$ENV"; exit 1; }; }
[ -z "$DOMAIN" ] || { grep -v '^DOMAIN=' "$ENV" > "$ENV.new" || true; echo "DOMAIN=$DOMAIN" >> "$ENV.new"; chmod 600 "$ENV.new"; mv "$ENV.new" "$ENV"; }
if ! grep -q '^POSTGRES_PASSWORD=.' "$ENV"; then
  [ -z "$(ls -A "$SIKA_DIR/postgres")" ] || { echo "POSTGRES_PASSWORD manque dans $ENV alors que la base existe : remettez-le."; exit 1; }
  { grep -v '^POSTGRES_PASSWORD=' "$ENV" || true; echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"; } > "$ENV.new"; chmod 600 "$ENV.new"; mv "$ENV.new" "$ENV"
fi
DOMAIN="$(sed -n 's/^DOMAIN=//p' "$ENV")"

dc() { local v="$1"; shift; SIKA_VERSION="$v" docker compose --env-file "$ENV" -f "$SIKA_DIR/releases/$v/deploy/digitalocean/compose.yml" "$@"; }
# Waits until the app answers (Docker's own health check).
healthy() {
  local id s
  id="$(dc "$1" ps -q app)"
  for _ in $(seq 90); do
    s="$(docker inspect -f '{{.State.Health.Status}}' "$id" 2>/dev/null || true)"
    [ "$s" = healthy ] && return 0
    [ "$s" = unhealthy ] && return 1
    sleep 1
  done
  return 1
}

echo "→ Préparation de la version $VERSION"
docker build -q --build-arg PUBLIC_URL="https://$DOMAIN" -t "sika-suite:$VERSION" "$SRC"
OLD="$(cat "$SIKA_DIR/version" 2>/dev/null || true)"
if [ -n "$OLD" ]; then
  echo "→ Sauvegarde de la base avant la mise à jour"
  dc "$VERSION" up -d --wait db
  dc "$VERSION" run --rm -T backup once </dev/null
fi
echo "→ Démarrage"
dc "$VERSION" up -d --remove-orphans
if healthy "$VERSION"; then
  echo "$VERSION" > "$SIKA_DIR/version"
  # Keep this version and the previous one.
  for d in "$SIKA_DIR"/releases/*/; do v="$(basename "$d")"
    [ "$v" = "$VERSION" ] || [ "$v" = "$OLD" ] || { rm -rf "$d"; docker image rm "sika-suite:$v" >/dev/null 2>&1 || true; }
  done
  echo "En ligne : https://$DOMAIN (version $VERSION)"
else
  echo "La nouvelle version ne répond pas :"; dc "$VERSION" logs --tail 30 app
  if [ -n "$OLD" ] && [ "$OLD" != "$VERSION" ] && [ -d "$SIKA_DIR/releases/$OLD" ]; then
    echo "→ Retour à la version $OLD"; dc "$OLD" up -d --remove-orphans
    healthy "$OLD" && echo "L'ancienne version tourne de nouveau."
  fi
  exit 1
fi
