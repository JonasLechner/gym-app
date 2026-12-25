#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
[[ $EUID -eq 0 ]] || exit 1
source_container=liftnotes-pg-staging
database=liftnotes_staging
storage=/var/backups/liftnotes
keep=14
exec 9>/run/lock/liftnotes-backup.lock
flock -n 9 || { echo 'Backup already running.' >&2; exit 1; }
install -d -o root -g root -m 700 "$storage"
cd "$storage"
stamp=$(date -u +%Y%m%dT%H%M%SZ)
final="liftnotes-$stamp.dump"
[[ ! -e $final ]] || exit 1
partial=$(mktemp .pending.XXXXXXXX)
verifier=''
cleanup() {
  if [[ -n $verifier ]]; then docker rm -fv "$verifier" >/dev/null || true; fi
  rm -f -- "$partial"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
image=$(docker inspect -f '{{.Image}}' "$source_container")
docker exec "$source_container" pg_dump -U postgres --no-password --format=custom --lock-wait-timeout=30s "$database" > "$partial"
[[ -s $partial ]]
# A separate cluster prevents restore SQL and cleanup from touching the running database.
# Only a local Unix socket is available. The restored data never uses a persistent volume.
verifier=$(docker run -d --rm --network none --log-driver none --memory=768m \
  --tmpfs /var/lib/postgresql/data:rw,nosuid,nodev,size=512m \
  -e POSTGRES_HOST_AUTH_METHOD=trust "$image" -c listen_addresses=)
ready=false
for attempt in {1..60}; do
  # The entrypoint runs a temporary server during initialization. Wait for the final PID 1.
  if docker exec "$verifier" sh -c 'test "$(cat /proc/1/comm)" = postgres && pg_isready -U postgres' >/dev/null 2>&1; then
    ready=true
    break
  fi
  sleep 1
done
[[ $ready == true ]] || { echo 'Restore verifier failed to start.' >&2; exit 1; }
docker exec -i "$verifier" pg_restore -U postgres --exit-on-error --no-owner --no-acl -d postgres < "$partial"
check=$(docker exec "$verifier" psql -X -At -v ON_ERROR_STOP=1 -U postgres -d postgres -c '
  SELECT EXISTS (SELECT FROM liftnotes.exercise_catalog)
    AND NOT EXISTS (SELECT FROM liftnotes.workouts w LEFT JOIN liftnotes.users u ON u.id=w.user_id WHERE u.id IS NULL)
    AND NOT EXISTS (SELECT FROM liftnotes.workout_sets s LEFT JOIN liftnotes.workout_exercises e ON e.user_id=s.user_id AND e.id=s.workout_exercise_id WHERE e.id IS NULL);')
[[ $check == t ]] || { echo 'Restored data failed integrity checks.' >&2; exit 1; }
docker rm -fv "$verifier" >/dev/null
verifier=''
mv -- "$partial" "$final"
echo "Verified restore: $final"
# Only rotate our own successfully restored dumps. Never prune on backup/restore failure.
export LC_ALL=C
shopt -s nullglob
files=(liftnotes-????????T??????Z.dump)
if (( ${#files[@]} > keep )); then
  rm -- "${files[@]:0:${#files[@]}-keep}"
fi
