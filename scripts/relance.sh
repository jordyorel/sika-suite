#!/bin/bash
# Relance Tailscale (Funnel) et le serveur Sika.
# Usage : ./scripts/relance.sh
set -u

ADRESSE="https://macbook-pro.taila7b6b3.ts.net"
PORT=3000
TS="/Applications/Tailscale.app/Contents/MacOS/Tailscale"
JOURNAL="$HOME/Library/Logs/sika-serveur.log"
DOSSIER="$(cd "$(dirname "$0")/.." && pwd)"

echo "1. Tailscale"
if ! "$TS" status >/dev/null 2>&1; then
  open -a Tailscale
  sleep 5
  "$TS" up >/dev/null 2>&1
fi
"$TS" funnel --bg $PORT >/dev/null 2>&1 && echo "   Funnel allumé vers le port $PORT" || echo "   ⚠️  Funnel n'a pas démarré : ouvre l'app Tailscale et connecte-toi"

echo "2. Base de données PostgreSQL"
"$(dirname "$0")/db.sh" >/dev/null 2>&1 && echo "   Base allumée" || { echo "❌ La base ne démarre pas : lancez scripts/db.sh pour voir pourquoi"; exit 1; }

echo "3. Arrêt de l'ancien serveur"
PIDS=$(lsof -tiTCP:$PORT -sTCP:LISTEN)
[ -n "$PIDS" ] && kill $PIDS
for i in $(seq 1 10); do
  lsof -tiTCP:$PORT -sTCP:LISTEN >/dev/null || break
  sleep 1
done

echo "4. Démarrage du serveur Sika"
cd "$DOSSIER"
PORT=$PORT PUBLIC_URL="$ADRESSE" nohup npm start >"$JOURNAL" 2>&1 &

for i in $(seq 1 20); do
  sleep 1
  if curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/health" | grep -q 200; then
    echo ""
    echo "✅ Sika est en ligne : $ADRESSE"
    echo "   Journal : $JOURNAL"
    exit 0
  fi
done
echo "❌ Le serveur ne répond pas. Regarde le journal : $JOURNAL"
tail -20 "$JOURNAL"
exit 1
