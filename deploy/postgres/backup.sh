#!/bin/sh
# Backs the PostgreSQL database up into /backups, while the app runs. Runs inside a postgres container.
#   backup.sh once          one backup
#   backup.sh --every 24    one each time the last is 24 hours old (the server's backup container)
# PGHOST, PGUSER, PGPASSWORD, PGDATABASE: the database. SIKA_BACKUPS_KEEP: how many days (14).
# Kept: every backup of the latest day, and the last one of each earlier day.
set -eu
umask 077
DIR="${SIKA_BACKUPS:-/backups}"
KEEP="${SIKA_BACKUPS_KEEP:-14}"

# Only the files made here are ever looked at or deleted: sika-2026-12-25-101500.dump
list() { ls "$DIR" | grep -E '^sika-[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{6}\.dump$' | sort || true; }

backup() {
  name="sika-$(date -u +%Y-%m-%d-%H%M%S).dump"
  rm -f "$DIR"/*.dump.part
  # One command per line: "set -e" is off inside "if backup", so each failure is checked.
  pg_dump -Fc --no-owner --no-privileges -f "$DIR/$name.part" || return 1
  pg_restore --list "$DIR/$name.part" | grep -q 'TABLE DATA public docs' || { echo "Copie abîmée : $name" >&2; return 1; }
  mv "$DIR/$name.part" "$DIR/$name" || return 1
  days="$(list | cut -c6-15 | sort -u | tail -n "$KEEP")"
  latest="$(echo "$days" | tail -n 1)"
  for f in $(list); do
    d="$(echo "$f" | cut -c6-15)"
    if ! echo "$days" | grep -qx "$d"; then rm -f "$DIR/$f"
    elif [ "$d" != "$latest" ] && [ "$f" != "$(list | grep "^sika-$d" | tail -n 1)" ]; then rm -f "$DIR/$f"; fi
  done
  echo "Sauvegarde : $name ($(du -h "$DIR/$name" | cut -f1))"
}

if [ "${1:-}" != --every ]; then backup; exit; fi
HOURS="${2:-24}"
trap 'exit 0' TERM INT
while :; do # looked at often: a restart neither skips a backup nor adds one
  last="$(list | tail -n 1)"
  if [ -z "$last" ] || [ -n "$(find "$DIR/$last" -mmin "+$((HOURS * 60 - 1))")" ]; then
    # On a new server the app has not made its table yet: tried again a minute later.
    backup || { echo "Sauvegarde échouée, nouvel essai dans une minute" >&2; sleep 60 & wait $!; continue; }
  fi
  sleep 600 & wait $!
done
