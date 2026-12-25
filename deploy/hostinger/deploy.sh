#!/usr/bin/env bash
set -Eeuo pipefail
fail() { echo "Deployment failed: $*" >&2; exit 1; }
[[ $EUID -eq 0 ]] || fail 'Run via the installed SSH wrapper.'
[[ $# -eq 1 && $1 =~ ^[0-9a-f]{40}$ ]] || fail 'Expected one full commit SHA.'
revision=$1
site=gym-app.srv2151906.hstgr.cloud
runtime=/etc/liftnotes/runtime
exec 9>/var/lock/liftnotes-deploy.lock
flock -n 9 || fail 'Another deployment is running.'
git_as_owner() { runuser -u jonas -- git -C /opt/liftnotes/source "$@"; }
latest() { git_as_owner fetch -q origin main && git_as_owner rev-parse FETCH_HEAD; }
head=$(latest)
if [[ $head != "$revision" ]]; then echo 'Skipping superseded revision.'; exit 0; fi
# Use installed, root-owned Compose files, never a repository-provided production override.
cd "$runtime"
compose=(docker compose -p liftnotes-accounts -f runtime.compose.yml -f accounts-public.override.yml)
"${compose[@]}" config --quiet
images=$("${compose[@]}" config --images)
grep -Fxq liftnotes-accounts-web <<< "$images" || fail 'Unexpected frontend image.'
grep -Fxq liftnotes-accounts-api <<< "$images" || fail 'Unexpected API image.'
old_web=$(docker inspect -f '{{.Image}}' liftnotes-accounts-web-1)
old_api=$(docker inspect -f '{{.Image}}' liftnotes-accounts-api-1)
previous=$(curl -fsS --max-time 10 http://127.0.0.1:18083/deployment.txt)
[[ -n $previous ]] || fail 'Missing previous revision.'
# Export only the exact tracked tree. No checkout, VPS secrets or untracked files in builds.
build() {
  git_as_owner archive "$revision" | docker build -f "deploy/hostinger/$1" -t "$2:$revision" \
    --build-arg "REVISION=$revision" --build-arg EXPO_PUBLIC_ACCOUNT_SYNC_PREVIEW=1 -
}
build Dockerfile liftnotes-accounts-web
build Dockerfile.api liftnotes-accounts-api
head=$(latest)
if [[ $head != "$revision" ]]; then echo 'Skipping superseded build.'; exit 0; fi
docker tag "$old_web" liftnotes-accounts-web:previous
docker tag "$old_api" liftnotes-accounts-api:previous
start() {
  docker tag "$1" liftnotes-accounts-web:latest &&
  docker tag "$2" liftnotes-accounts-api:latest &&
  "${compose[@]}" up -d --no-build --pull never --force-recreate api web
}
probe() { curl --silent --max-time 5 --resolve "$site:443:127.0.0.1" "$@"; }
healthy() {
  local expected=$1
  for attempt in {1..15}; do
    if [[ $(probe -f "https://$site/deployment.txt") == "$expected" ]] &&
       probe -f -o /dev/null "https://$site/" &&
       [[ $(probe -o /dev/null -w '%{http_code}' "https://$site/api/auth/session") == 401 ]] &&
       [[ $(probe -o /dev/null -w '%{http_code}' "https://$site/api/auth/google/start") == 302 ]] &&
       docker exec liftnotes-accounts-api-1 node --input-type=module -e '
         import pg from "pg";
         const client = new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:5000,query_timeout:5000});
         try { await client.connect(); await client.query("SELECT 1 FROM liftnotes.sync_mutation_receipts LIMIT 1"); }
         catch { process.exitCode = 1; } finally { await client.end(); }'; then return 0; fi
    sleep 3
  done
  return 1
}
if start "liftnotes-accounts-web:$revision" "liftnotes-accounts-api:$revision" && healthy "$revision"; then
  echo "Deployed $revision to https://$site/"
else
  echo 'Deployment failed; restoring both previous images.' >&2
  start "$old_web" "$old_api" && healthy "$previous" || fail 'Rollback failed; inspect the account services.'
  fail 'Previous deployment restored and verified.'
fi
