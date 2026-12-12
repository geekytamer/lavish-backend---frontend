#!/usr/bin/env bash
# Dashboard 1.23.0: builds the two dashboards on the live server.
#
#   store dashboard -> dashboard/dist                  (https://dash.lavishlook.app/)
#   admin dashboard -> /var/www/lavish-admin/<secret>/ (https://dash.lavishlook.app/<secret>/)
#
# The secret address is made once on the server and kept in /root/lavish-admin-door
# (never in GitHub). The server must have the same word as ADMIN_DOOR in
# backend/.env, so admin accounts can only sign in from the admin dashboard.
#
# Usage (as root, from /var/www/lavish):  bash dashboard/scripts/build-dashboards.sh
set -euo pipefail

DOOR_FILE=/root/lavish-admin-door
ADMIN_ROOT=/var/www/lavish-admin
HERE="$(cd "$(dirname "$0")/.." && pwd)"

if [ ! -s "$DOOR_FILE" ]; then
  # "ll-" + 24 random letters/numbers.
  echo "ll-$(openssl rand -hex 12)" > "$DOOR_FILE"
  chmod 600 "$DOOR_FILE"
  echo "Made a new secret admin address in $DOOR_FILE"
fi
DOOR="$(tr -d '[:space:]' < "$DOOR_FILE")"

cd "$HERE"
echo "== Store dashboard"
VITE_PORTAL=store npx vite build --outDir dist --emptyOutDir

echo "== Admin dashboard"
rm -rf "$ADMIN_ROOT.new"
VITE_PORTAL=admin VITE_ADMIN_BASE="/$DOOR" VITE_ADMIN_DOOR="$DOOR" \
  npx vite build --base="/$DOOR/" --outDir "$ADMIN_ROOT.new/$DOOR" --emptyOutDir
rm -rf "$ADMIN_ROOT.old"
if [ -d "$ADMIN_ROOT" ]; then mv "$ADMIN_ROOT" "$ADMIN_ROOT.old"; fi
mv "$ADMIN_ROOT.new" "$ADMIN_ROOT"

if grep -q "^ADMIN_DOOR=$DOOR\$" "$HERE/../backend/.env" 2>/dev/null; then
  echo "Server ADMIN_DOOR matches."
else
  echo "NOTE: backend/.env does not have ADMIN_DOOR set to the secret yet."
  echo "      Add it, then: pm2 restart lavish-api --update-env"
fi

echo
echo "nginx (once), inside the dash.lavishlook.app server block:"
echo "  location /$DOOR/ { root $ADMIN_ROOT; try_files \$uri /$DOOR/index.html; add_header X-Robots-Tag \"noindex, nofollow\" always; }"
echo
echo "Admin dashboard: https://dash.lavishlook.app/$DOOR/"
