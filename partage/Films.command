#!/bin/sh
# Lance Films sur Mac (double-clic).
cd "$(dirname "$0")/app" || exit 1
# Ouvert depuis le Finder, le PATH ne contient pas toujours l'endroit où Node est installé.
PATH="$PATH:/usr/local/bin:/opt/homebrew/bin"
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=9)?0:1)' 2>/dev/null; then
  echo "Films a besoin de Node.js (gratuit), version 22.9 ou plus récente."
  echo "La page de téléchargement s'ouvre : installe la version LTS, puis relance Films."
  [ -n "${FILMS_NO_OPEN:-}" ] || open "https://nodejs.org/fr/download"
  exit 1
fi
exec node lancer.mjs
