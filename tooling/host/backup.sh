#!/bin/sh
# Keeps the database at another place, for as long as the host lives:
#   backup.sh now      one backup at once (the first one makes the store)
#   backup.sh watch    one every night at 19:17 UTC, a full one on Sundays, and every minute a line for the alarms. One that fails is tried
#                      again every quarter of an hour, and a full one stays due until it is there
#   backup.sh back [<time>]   puts the newest state, or the one of that minute, into an empty data directory
# Between two backups Postgres itself hands over every change, at the latest after a minute (archive_command in host.yml).
set -eu
DATA=${PGBACKREST_PG1_PATH:?}
METRICS=${METRICS_DIR:-/metrics}
if [ "$(id -u)" = 0 ]; then
  install -d -o postgres -g postgres "$METRICS" "$DATA"
  exec su-exec postgres "$0" "$@"
fi
log() { printf '%s backup: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
ask() { psql -XAtq -U intafaced -d postgres -c "$1"; }

say() { # one file for node-exporter, whole or not at all
  file="$METRICS/intafaced_backup.prom"
  {
    echo '# TYPE intafaced_backup_last_success_timestamp_seconds gauge'
    [ -z "${LAST:-}" ] || echo "intafaced_backup_last_success_timestamp_seconds $LAST"
    echo '# TYPE intafaced_backup_last_attempt_success gauge'
    [ -z "${WELL:-}" ] || echo "intafaced_backup_last_attempt_success $WELL"
    echo '# TYPE intafaced_backup_changes_waiting_seconds gauge'
    echo "intafaced_backup_changes_waiting_seconds $1"
    echo '# TYPE intafaced_backup_looked_timestamp_seconds gauge'
    echo "intafaced_backup_looked_timestamp_seconds $(date -u +%s)"
  } > "$file.new"
  mv "$file.new" "$file"
}
# How long the oldest change that is finished here has been waiting to reach the other place. Zero when nothing waits.
waiting() {
  ask "SELECT coalesce(ceil(extract(epoch FROM now() - min((pg_stat_file('pg_wal/archive_status/' || name)).modification))), 0)::bigint
       FROM pg_ls_dir('pg_wal/archive_status') AS name WHERE name LIKE '%.ready'" 2>/dev/null || echo ''
}
newest() { pgbackrest info --output=json 2>/dev/null | tr -d ' \n' | grep -o '"stop":[0-9]*' | tail -1 | cut -d: -f2; }

take() { # <full|diff>
  pgbackrest stanza-create
  pgbackrest --type="$1" --start-fast --repo1-retention-full=5 backup
}

case ${1:?now, watch or back} in
  now)
    take "${2:-diff}"
    log "a backup lies at the other place"
    ;;
  watch)
    LAST=$(newest || true)
    done_on=''
    again_at=0
    full_due=''
    while :; do
      today=$(date -u +%Y-%m-%d)
      # A host that slept through its hour takes the backup when it is back.
      old=$(( $(date -u +%s) - ${LAST:-0} ))
      if [ "$done_on" != "$today" ] && [ "$(date -u +%s)" -ge "$again_at" ] &&
        { [ "$(date -u +%H%M)" -ge 1917 ] || [ "$old" -gt 93600 ]; }; then
        [ "$(date -u +%u)" != 7 ] || full_due=yes
        kind=diff
        [ -z "$full_due" ] || kind=full
        if take "$kind"; then
          WELL=1
          done_on=$today
          full_due=''
        else
          WELL=0
          again_at=$(( $(date -u +%s) + 900 ))
          log "the backup failed, and is tried again in a quarter of an hour"
        fi
        LAST=$(newest || true)
      fi
      say "$(waiting | grep . || echo NaN)"
      sleep 60
    done
    ;;
  back)
    [ ! -s "$DATA/PG_VERSION" ] || { log "refused: there is a database here already"; exit 1; }
    if [ -n "${2:-}" ]; then
      pgbackrest --type=time --target="$2" --target-action=promote restore
    else
      pgbackrest restore
    fi
    log "the files are back; Postgres plays the last changes in when it starts"
    ;;
esac
