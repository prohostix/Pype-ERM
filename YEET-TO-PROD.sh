#!/bin/bash
# YEET-TO-PROD: deploy ONLY built dist folders (client/dist + server/dist) to the server.
#
# Usage:
#   ./YEET-TO-PROD.sh                 # build + deploy both
#   ./YEET-TO-PROD.sh --client        # client only
#   ./YEET-TO-PROD.sh --server        # server only
#   ./YEET-TO-PROD.sh --skip-build    # upload the dist folders as they are
#   ./YEET-TO-PROD.sh --install       # also run `npm ci --omit=dev` on the server
#   ./YEET-TO-PROD.sh --dry-run       # show what would change, upload nothing
#   ./YEET-TO-PROD.sh --rollback      # put the previous client+server dist back (honours --client/--server)
#
# Env overrides: SERVER_IP, PEM_KEY, APP_NAME, REMOTE_DIR, DOMAIN
#
# Every deploy swaps on the server itself and verifies it (client assets load, API /health is 200
# and stays up). Any failure restores the previous dist (and node_modules if --install) automatically.
#
# It never touches: the database, prisma commands, .env files, uploads, nginx,
# SSL, or any file outside the two dist folders.
set -euo pipefail
export PATH=$PATH:/opt/homebrew/bin:/usr/local/bin

SERVER_IP="${SERVER_IP:-13.201.102.134}"
SERVER_USER="${SERVER_USER:-ubuntu}"
PEM_KEY="${PEM_KEY:-/Users/apple/Documents/ProHostix/credentials/pypeerm.pem}"
REMOTE_DIR="${REMOTE_DIR:-/var/www/pype-erm}"
APP_NAME="${APP_NAME:-pype-backend}"
APP_PORT="${APP_PORT:-6478}"
DOMAIN="${DOMAIN:-pypeerm.com}"

DO_CLIENT=1; DO_SERVER=1; BUILD=1; INSTALL=0; DRY=0; ROLLBACK=0
for a in "$@"; do
  case "$a" in
    --client) DO_SERVER=0 ;;
    --server) DO_CLIENT=0 ;;
    --skip-build) BUILD=0 ;;
    --install) INSTALL=1 ;;
    --dry-run) DRY=1 ;;
    --rollback) ROLLBACK=1 ;;
    *) echo "Unknown option: $a"; exit 1 ;;
  esac
done

ROOT="$(cd "$(dirname "$0")" && pwd)"
SSH_OPTS=(-i "$PEM_KEY" -o BatchMode=yes -o ConnectTimeout=15 -o StrictHostKeyChecking=accept-new)
R() { ssh "${SSH_OPTS[@]}" "$SERVER_USER@$SERVER_IP" "$@"; }
die() { echo "❌ $*" >&2; exit 1; }
STAMP="$(date +%Y%m%d-%H%M%S)"

[ -f "$PEM_KEY" ] || die "PEM key not found: $PEM_KEY"
R "echo connected to \$(hostname)" >/dev/null || die "Cannot SSH to $SERVER_IP"
echo "🎯 Target: $SERVER_USER@$SERVER_IP:$REMOTE_DIR (pm2 app: $APP_NAME)"
if [ $ROLLBACK -eq 1 ]; then
  echo "⏪ Manual rollback to dist.prev..."
  R "set -e; cd $REMOTE_DIR
    if [ $DO_CLIENT -eq 1 ] && [ -d client/dist.prev ]; then cd client; rm -rf dist.manual-$STAMP; mv dist dist.manual-$STAMP; mv dist.prev dist; cd ..; echo client restored; fi
    if [ $DO_SERVER -eq 1 ] && [ -d server/dist.prev ]; then cd server; rm -rf dist.manual-$STAMP; mv dist dist.manual-$STAMP; mv dist.prev dist; pm2 restart $APP_NAME --update-env >/dev/null; pm2 save >/dev/null; echo server restored; fi"
  sleep 6; R "curl -s -o /dev/null -w 'health: %{http_code}\n' http://localhost:$APP_PORT/health"
  exit 0
fi

# ---------- 1. Build ----------
if [ $BUILD -eq 1 ]; then
  if [ $DO_CLIENT -eq 1 ]; then
    echo "🛠️  Building client..."; (cd "$ROOT/client" && npm run build)
  fi
  if [ $DO_SERVER -eq 1 ]; then
    echo "🛠️  Building server..."; (cd "$ROOT/server" && npm run build)
  fi
fi

# ---------- 2. Sanity checks on the local build ----------
if [ $DO_CLIENT -eq 1 ]; then
  [ -f "$ROOT/client/dist/index.html" ] || die "client/dist/index.html missing"
  # A client built for the wrong API URL is the most common silent failure.
  if grep -rqE "localhost:[0-9]+/api" "$ROOT/client/dist/assets" 2>/dev/null; then
    die "client/dist points at a localhost API. Check client/.env.production and rebuild."
  fi
fi
if [ $DO_SERVER -eq 1 ]; then
  [ -f "$ROOT/server/dist/server.js" ] || die "server/dist/server.js missing"
  [ -d "$ROOT/server/dist/generated" ] || die "server/dist/generated missing (Prisma client not copied)"
  # Every relative import in dist must resolve (catches the "expenseCategories.js not found" crash).
  # Follow imports reachable from server.js only; stale leftovers in dist (old builds) are ignored.
  (cd "$ROOT/server" && node --input-type=module -e '
    import fs from "fs"; import path from "path";
    const bad=[]; const seen=new Set(); const q=[path.resolve("dist/server.js")];
    const find=t=>[t,t+".js",path.join(t,"index.js")].find(f=>fs.existsSync(f)&&fs.statSync(f).isFile());
    while(q.length){ const p=q.pop(); if(seen.has(p)) continue; seen.add(p);
      const src=fs.readFileSync(p,"utf8");
      for(const m of src.matchAll(/(?:from\s*|import\s*\(\s*|import\s+)["\x27](\.{1,2}\/[^"\x27]+)["\x27]/g)){
        const t=path.resolve(path.dirname(p),m[1]); const f=find(t);
        if(!f) bad.push(path.relative(".",p)+" -> "+m[1]); else if(f.endsWith(".js")) q.push(f);
      }}
    if(bad.length){console.error(bad.join("\n")); process.exit(1);}
    console.log("   import check ok ("+seen.size+" files reachable from server.js)");') \
    || die "server/dist has unresolved imports (listed above). Rebuild."
fi

# ---------- 3. Warn about changes dist alone cannot carry ----------
if [ $DO_SERVER -eq 1 ]; then
  L_LOCK=$(md5 -q "$ROOT/server/package-lock.json" 2>/dev/null || md5sum "$ROOT/server/package-lock.json" | cut -d' ' -f1)
  R_LOCK=$(R "md5sum $REMOTE_DIR/server/package-lock.json 2>/dev/null | cut -d' ' -f1" || true)
  if [ "$L_LOCK" != "$R_LOCK" ]; then
    if [ $INSTALL -eq 1 ]; then echo "📦 package-lock differs; will run npm ci on the server."
    else echo "⚠️  server/package-lock.json differs from the server. New dependencies are NOT installed."
         echo "    If the new code imports a new package it will crash. Re-run with --install."; fi
  fi
  L_SCH=$(md5 -q "$ROOT/server/prisma/schema.prisma" 2>/dev/null || md5sum "$ROOT/server/prisma/schema.prisma" | cut -d' ' -f1)
  R_SCH=$(R "md5sum $REMOTE_DIR/server/prisma/schema.prisma 2>/dev/null | cut -d' ' -f1" || true)
  [ "$L_SCH" != "$R_SCH" ] && echo "⚠️  prisma/schema.prisma differs from the server. This script does NOT change the database; apply schema changes yourself and deliberately."
fi

# ---------- 4. Upload to a staging dir, then swap ----------
RS=(rsync -az --delete --stats --exclude='.env' --exclude='.env.*' --exclude='*.pem' -e "ssh ${SSH_OPTS[*]}")
[ $DRY -eq 1 ] && RS+=(--dry-run -v)

if [ $DO_CLIENT -eq 1 ]; then
  echo "📤 Uploading client/dist..."
  R "mkdir -p $REMOTE_DIR/client"
  "${RS[@]}" "$ROOT/client/dist/" "$SERVER_USER@$SERVER_IP:$REMOTE_DIR/client/dist.new/"
fi
if [ $DO_SERVER -eq 1 ]; then
  echo "📤 Uploading server/dist..."
  R "mkdir -p $REMOTE_DIR/server"
  "${RS[@]}" "$ROOT/server/dist/" "$SERVER_USER@$SERVER_IP:$REMOTE_DIR/server/dist.new/"
fi
if [ $DRY -eq 1 ]; then R "rm -rf $REMOTE_DIR/client/dist.new $REMOTE_DIR/server/dist.new" || true; echo "✅ Dry run done. Nothing was swapped."; exit 0; fi

if [ $INSTALL -eq 1 ] && [ $DO_SERVER -eq 1 ]; then
  echo "📤 Uploading package.json + lock (staged as .new)..."
  rsync -az -e "ssh ${SSH_OPTS[*]}" "$ROOT/server/package.json" "$SERVER_USER@$SERVER_IP:$REMOTE_DIR/server/package.json.new"
  rsync -az -e "ssh ${SSH_OPTS[*]}" "$ROOT/server/package-lock.json" "$SERVER_USER@$SERVER_IP:$REMOTE_DIR/server/package-lock.json.new"
fi

# ---------- 5. Swap + restart + verify + rollback, all running ON THE SERVER ----------
# Runs detached (setsid/nohup) so a dropped SSH connection cannot leave a half-done deploy:
# the server finishes the swap, verifies it, and rolls itself back if anything fails.
REMOTE_SCRIPT=$(cat <<'EOS'
set +e
cd "$REMOTE_DIR" || exit 1
RESULT="/tmp/yeet-result-$STAMP"
log() { echo "[$(date +%H:%M:%S)] $*"; }
finish() { echo "$1" > "$RESULT"; exit 0; }

swap_dir() { # $1=client|server
  cd "$REMOTE_DIR/$1" || return 1
  rm -rf dist.prev
  [ -d dist ] && mv dist dist.prev
  mv dist.new dist
}
restore_dir() { # $1=client|server
  cd "$REMOTE_DIR/$1" || return 1
  if [ -d dist.prev ]; then
    rm -rf "dist.failed-$STAMP"; mv dist "dist.failed-$STAMP"; mv dist.prev dist
    log "$1/dist restored from dist.prev (failed build kept at $1/dist.failed-$STAMP)"
  else log "no $1/dist.prev to restore"; fi
}
restore_deps() {
  cd "$REMOTE_DIR/server" || return 1
  if [ -d node_modules.prev ]; then
    rm -rf node_modules; mv node_modules.prev node_modules
    [ -f package.json.prev ] && mv -f package.json.prev package.json
    [ -f package-lock.json.prev ] && mv -f package-lock.json.prev package-lock.json
    log "node_modules + package files restored"
  fi
}
rollback_all() {
  [ "$DO_SERVER" = 1 ] && [ "$SERVER_SWAPPED" = 1 ] && restore_dir server
  [ "$DO_SERVER" = 1 ] && [ "$DEPS_CHANGED" = 1 ] && restore_deps
  [ "$DO_CLIENT" = 1 ] && [ "$CLIENT_SWAPPED" = 1 ] && restore_dir client
  if [ "$DO_SERVER" = 1 ] && [ "$SERVER_SWAPPED" = 1 ]; then pm2 restart "$APP_NAME" --update-env >/dev/null 2>&1; fi
  rm -rf "$REMOTE_DIR/client/dist.new" "$REMOTE_DIR/server/dist.new"
}
fail() { log "❌ $1 -> rolling back"; rollback_all; pm2 logs "$APP_NAME" --nostream --lines 15 --err --no-color 2>/dev/null | cut -c1-200; finish "ROLLED_BACK: $1"; }

CLIENT_SWAPPED=0; SERVER_SWAPPED=0; DEPS_CHANGED=0

# ---- client ----
if [ "$DO_CLIENT" = 1 ]; then
  log "swapping client dist"
  swap_dir client || fail "client swap failed"
  CLIENT_SWAPPED=1
  H=$(curl -sk --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/")
  echo "$H" | grep -q 'id="root"' || fail "client index.html has no #root"
  for a in $(echo "$H" | grep -oE '(src|href)="/assets/[^"]+"' | sed -E 's/^(src|href)="//; s/"$//'); do
    C=$(curl -sk -o /dev/null -w '%{http_code}' --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN$a")
    [ "$C" = "200" ] || fail "client asset $a returned $C"
  done
  log "✅ client verified"
fi

# ---- server ----
if [ "$DO_SERVER" = 1 ]; then
  cd "$REMOTE_DIR/server" || fail "server dir missing"
  if [ "$INSTALL" = 1 ]; then
    log "npm ci (previous node_modules kept as hardlink copy)"
    rm -rf node_modules.prev; cp -al node_modules node_modules.prev
    cp -f package.json package.json.prev; cp -f package-lock.json package-lock.json.prev
    mv -f package.json.new package.json; mv -f package-lock.json.new package-lock.json
    DEPS_CHANGED=1
    npm ci --omit=dev >/tmp/yeet-npm-$STAMP.log 2>&1 || fail "npm ci failed (see /tmp/yeet-npm-$STAMP.log)"
  fi
  log "swapping server dist"
  swap_dir server || fail "server swap failed"
  SERVER_SWAPPED=1
  cd "$REMOTE_DIR/server"
  pm2 restart "$APP_NAME" --update-env >/dev/null 2>&1 || fail "pm2 restart failed"
  OK=0; CODE=000
  for i in 1 2 3 4 5 6 7 8 9 10; do
    sleep 4
    CODE=$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$APP_PORT/health")
    ST=$(pm2 jlist 2>/dev/null | python3 -c "import sys,json;print([p['pm2_env']['status'] for p in json.load(sys.stdin) if p['name']=='$APP_NAME'][0])" 2>/dev/null)
    [ "$CODE" = "200" ] && [ "$ST" = "online" ] && { OK=1; break; }
  done
  [ $OK -eq 1 ] || fail "health check failed (http $CODE, pm2 $ST)"
  # stay-up check: a crash loop can pass one health check, so confirm it is still up after a pause
  sleep 8
  CODE=$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$APP_PORT/health")
  [ "$CODE" = "200" ] || fail "app went down after starting (http $CODE)"
  pm2 save >/dev/null 2>&1
  log "✅ server verified"
fi
finish "OK"
EOS
)
R "cat > /tmp/yeet-swap-$STAMP.sh" <<EOF
REMOTE_DIR='$REMOTE_DIR'; APP_NAME='$APP_NAME'; APP_PORT='$APP_PORT'; STAMP='$STAMP'
DO_CLIENT='$DO_CLIENT'; DO_SERVER='$DO_SERVER'; INSTALL='$INSTALL'; DOMAIN='$DOMAIN'
$REMOTE_SCRIPT
EOF
echo "🔁 Swapping on the server (detached; it verifies and rolls back by itself)..."
R "setsid nohup bash /tmp/yeet-swap-$STAMP.sh > /tmp/yeet-$STAMP.log 2>&1 < /dev/null &"

RESULT=""
for i in $(seq 1 60); do        # up to ~5 min; tolerates SSH hiccups
  sleep 5
  RESULT=$(R "cat /tmp/yeet-result-$STAMP 2>/dev/null" 2>/dev/null || true)
  [ -n "$RESULT" ] && break
done
R "cat /tmp/yeet-$STAMP.log" 2>/dev/null || true
case "$RESULT" in
  OK) echo "✅ Deployed and verified. Previous builds kept as dist.prev (client + server)."
      echo "   Manual rollback: ./YEET-TO-PROD.sh --rollback" ;;
  "") die "No result from the server after 5 minutes. It keeps running on its own; check: ssh ... 'cat /tmp/yeet-$STAMP.log'" ;;
  *)  die "$RESULT" ;;
esac
