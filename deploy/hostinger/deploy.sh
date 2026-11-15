#!/usr/bin/env bash
set -Eeuo pipefail

fail() { echo "Deployment failed: $*" >&2; exit 1; }
[[ $EUID -eq 0 ]] || fail 'Run this installed script using sudo.'
[[ $# -eq 1 && $1 =~ ^[0-9a-f]{40}$ ]] || fail 'Expected one full commit SHA.'
revision=$1
source_dir=/opt/liftnotes/source
site=gym-app.srv2151906.hstgr.cloud

# Also serialize manual deployments on the VPS.
exec 9>/var/lock/liftnotes-deploy.lock
flock -n 9 || fail 'Another deployment is running.'
git_as_owner() { runuser -u jonas -- git -C "$source_dir" "$@"; }

# Recover Docker Manager's actual project name and Compose paths, including suffixes.
mapfile -t containers < <(docker ps -aq --filter label=com.docker.compose.service=liftnotes)
[[ ${#containers[@]} -eq 1 ]] || fail 'Expected exactly one Compose service named liftnotes.'
container=${containers[0]}
label() { docker inspect --format "{{index .Config.Labels \"$1\"}}" "$container"; }
project=$(label com.docker.compose.project)
working_dir=$(label com.docker.compose.project.working_dir)
config_files=$(label com.docker.compose.project.config_files)
[[ -n $project && -d $working_dir && -n $config_files ]] || fail 'Missing Compose project metadata.'
compose=(docker compose --project-name "$project" --project-directory "$working_dir")
IFS=',' read -ra files <<< "$config_files"
for file in "${files[@]}"; do
  [[ -f $file ]] || fail "Compose file not found: $file"
  compose+=(-f "$file")
done
[[ $("${compose[@]}" config --images liftnotes) == liftnotes:local ]] || fail 'The service must use image liftnotes:local.'
previous=$(docker inspect --format '{{.Image}}' "$container")

git_as_owner diff --quiet || fail 'The source checkout has local modifications.'
git_as_owner diff --cached --quiet || fail 'The source checkout has staged modifications.'
git_as_owner fetch origin main
latest=$(git_as_owner rev-parse FETCH_HEAD)
if [[ $latest != "$revision" ]]; then
  echo "Skipping superseded commit $revision; main is now $latest."
  exit 0
fi
git_as_owner checkout --detach "$revision"

# A failed build leaves the running image and container untouched.
docker build --build-arg "REVISION=$revision" \
  -f "$source_dir/deploy/hostinger/Dockerfile" \
  -t "liftnotes:$revision" "$source_dir"
docker tag "$previous" liftnotes:previous
docker tag "liftnotes:$revision" liftnotes:local

start_service() {
  "${compose[@]}" up -d --no-deps --no-build --pull never --force-recreate liftnotes
}
healthy() {
  for attempt in {1..20}; do
    served=$(curl --fail --silent --show-error --max-time 10 \
      --resolve "$site:443:127.0.0.1" "https://$site/deployment.txt") || served=''
    if [[ $served == "$revision" ]] && curl --fail --silent --show-error --max-time 10 \
      --resolve "$site:443:127.0.0.1" "https://$site/" -o /dev/null; then
      return 0
    fi
    sleep 3
  done
  return 1
}
if start_service && healthy; then
  echo "Deployed $revision to https://$site/"
else
  echo 'The new deployment failed; restoring the previous image.' >&2
  docker tag "$previous" liftnotes:local
  start_service || fail 'Rollback also failed; check the liftnotes project in Docker Manager.'
  fail 'The update failed. The previous image has been restored.'
fi
