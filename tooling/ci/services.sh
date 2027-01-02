#!/usr/bin/env bash
# Postgres and Redis for a test job, beside the rest of its setup: `services.sh start <database> [redis]` returns at once, and
# `services.sh ready postgres|redis` waits until that one answers. As the job's own `services:` they came before its first step: thirty jobs of
# a run waited 8 to 19 seconds for them, and up to 9 more to see them end (27 December 2026).
set -euo pipefail
log="${RUNNER_TEMP:-/tmp}/services.log"

up() { # <name> <docker run's arguments, the image last>: three tries, as GitHub gives a job's own services
  local name=$1 rest image=${*: -1}
  shift
  for rest in 2 6 0; do
    docker run --detach --name "$name" "$@" && return
    docker rm --force "$name" || true
    # Docker Hub refuses a whole runner now and then ("Request blocked", #21249 and #22994). Amazon keeps the same official images.
    docker image inspect "$image" > /dev/null 2>&1 ||
      { docker pull --quiet "public.ecr.aws/docker/library/$image" && docker tag "public.ecr.aws/docker/library/$image" "$image"; } || true
    sleep "$rest"
  done
}

answers() {
  if [ "$1" = postgres ]; then pg_isready --quiet --host=127.0.0.1 --port=5432 --username=intafaced; return; fi
  [[ $( (exec 3<> /dev/tcp/127.0.0.1/6379 && printf 'PING\r\n' >&3 && head -c 5 <&3) 2> /dev/null) == +PONG ]]
}

case $1 in
  start)
    : > "$log"
    (
      # In memory: on the disk its first start waits until the packages, a gigabyte just unpacked, are written down.
      up postgres --publish 5432:5432 --tmpfs /var/lib/postgresql/data --env POSTGRES_USER=intafaced --env POSTGRES_PASSWORD=intafaced \
        --env "POSTGRES_DB=$2" postgres:16-alpine &
      if [ "${3:-}" = redis ]; then up redis --publish 6379:6379 redis:7-alpine & fi
      wait
    ) < /dev/null >> "$log" 2>&1 &
    ;;
  ready)
    for ((i = 0; i < 450; i++)); do
      if answers "$2"; then echo "$2 answers"; exit 0; fi
      sleep 0.2
    done
    echo "::error::$2 did not answer within 90 seconds"
    cat "$log" || true
    docker logs --tail 40 "$2" || true
    exit 1
    ;;
  *) echo "usage: services.sh start <database> [redis] | ready postgres|redis" >&2; exit 2 ;;
esac
