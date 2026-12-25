#!/bin/bash
# The PostgreSQL database of this computer (compose.yml).
#   scripts/db.sh           start it, and wait until it answers
#   scripts/db.sh backup    back it up into data/backups
#   scripts/db.sh sql       open it (psql)
#   scripts/db.sh export    a clean copy to put online, on the standard output
set -euo pipefail
cd "$(dirname "$0")/.."
if docker compose version >/dev/null 2>&1; then dc() { docker compose "$@"; }; else dc() { docker-compose "$@"; }; fi

if ! docker info >/dev/null 2>&1; then
  command -v colima >/dev/null || { echo "Docker est éteint : ouvrez Docker, puis recommencez." >&2; exit 1; }
  echo "→ Démarrage de Docker (colima)" >&2
  colima start >&2
fi
case "${1:-up}" in
  up) dc up -d --wait ;;
  backup)
    mkdir -p data/backups; chmod 700 data/backups
    out="data/backups/sika-$(date -u +%Y-%m-%d-%H%M%S).dump"
    (umask 077; dc exec -T db pg_dump -U sika -Fc --no-owner --no-privileges sika > "$out.part")
    dc exec -T db pg_restore --list < "$out.part" | grep -q 'TABLE DATA public docs' || { echo "Copie abîmée : $out.part" >&2; exit 1; }
    mv "$out.part" "$out"; echo "Sauvegarde : $out ($(du -h "$out" | cut -f1))" ;;
  sql) dc exec db psql -U sika sika ;;
  export) dc exec -T db sh -s < deploy/postgres/export.sh ;;
  *) sed -n '2,6p' "$0"; exit 1 ;;
esac
