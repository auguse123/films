#!/bin/sh
# Démarrage automatique de Films à l'ouverture de session macOS (LaunchAgent utilisateur, sans sudo).
#   sh scripts/autostart.sh install    installe et lance tout de suite
#   sh scripts/autostart.sh uninstall  retire
#   sh scripts/autostart.sh status     dit si c'est installé et si l'appli répond
#   sh scripts/autostart.sh restart    relance (après une modification du code serveur)
# Limite connue : sur batterie en mode économie d'énergie, macOS peut différer le lancement
# ou la relance après un plantage. Dans ce cas : sh scripts/autostart.sh restart
# Une fois installé, ne plus lancer « npm start » à la main : le port serait déjà pris.
set -eu

LABEL="${FILMS_LABEL:-fr.films.app}"
PORT="${PORT:-4321}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/$LABEL.log"
DOMAIN="gui/$(id -u)"
NODE="${FILMS_NODE:-$(command -v node || true)}"

xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

case "${1:-status}" in
  install)
    [ -n "$NODE" ] || { echo "node introuvable : lance ce script depuis un terminal où « node -v » répond."; exit 1; }
    mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    sleep 1
    if curl -fs -o /dev/null "http://localhost:$PORT/"; then
      echo "Le port $PORT est déjà pris (un « npm start » tourne sans doute). Arrête-le, puis relance : sh scripts/autostart.sh install"
      exit 1
    fi
    {
      echo '<?xml version="1.0" encoding="UTF-8"?>'
      echo '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
      echo '<plist version="1.0"><dict>'
      echo "  <key>Label</key><string>$(xml "$LABEL")</string>"
      echo '  <key>ProgramArguments</key><array>'
      echo "    <string>$(xml "$NODE")</string><string>--env-file-if-exists=.env</string><string>server.js</string>"
      echo '  </array>'
      echo "  <key>WorkingDirectory</key><string>$(xml "$ROOT")</string>"
      echo '  <key>EnvironmentVariables</key><dict>'
      echo "    <key>PORT</key><string>$(xml "$PORT")</string>"
      [ -z "${DATA_DIR:-}" ] || echo "    <key>DATA_DIR</key><string>$(xml "$DATA_DIR")</string>"
      [ -z "${HOST:-}" ] || echo "    <key>HOST</key><string>$(xml "$HOST")</string>"
      echo '  </dict>'
      echo '  <key>RunAtLoad</key><true/>'
      echo '  <key>KeepAlive</key><true/>'
      echo '  <key>ThrottleInterval</key><integer>30</integer>'
      echo "  <key>StandardOutPath</key><string>$(xml "$LOG")</string>"
      echo "  <key>StandardErrorPath</key><string>$(xml "$LOG")</string>"
      echo '</dict></plist>'
    } > "$PLIST"
    launchctl bootstrap "$DOMAIN" "$PLIST"
    launchctl kickstart "$DOMAIN/$LABEL" >/dev/null 2>&1 || true
    echo "Installé : $PLIST"
    echo "Journal  : $LOG"
    i=0
    while [ $i -lt 10 ]; do
      if curl -fs -o /dev/null "http://localhost:$PORT/"; then echo "Films répond sur http://localhost:$PORT"; exit 0; fi
      i=$((i + 1)); sleep 1
    done
    echo "Films ne répond pas encore sur le port $PORT. Regarde le journal : tail -20 \"$LOG\""
    echo "Si macOS demande l'accès au dossier (Bureau, Documents) pour « node », accepte puis : sh scripts/autostart.sh restart"
    exit 1
    ;;
  uninstall)
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    rm -f "$PLIST"
    echo "Retiré. Lancement manuel : npm start"
    ;;
  start|restart)
    launchctl kickstart -k "$DOMAIN/$LABEL"
    echo "Lancé."
    ;;
  status)
    if [ -f "$PLIST" ]; then echo "Démarrage automatique : installé ($PLIST)"; else echo "Démarrage automatique : non installé"; fi
    if curl -fs -o /dev/null "http://localhost:$PORT/"; then echo "Films répond sur http://localhost:$PORT"; else echo "Films ne répond pas sur le port $PORT (relance : sh scripts/autostart.sh restart)"; fi
    ;;
  *)
    echo "Usage : sh scripts/autostart.sh install | uninstall | restart | status"; exit 2
    ;;
esac
