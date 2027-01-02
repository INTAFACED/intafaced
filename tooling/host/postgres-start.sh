#!/bin/sh
# The certificate lies on the host, where its owner is another one: Postgres reads only a key that belongs to itself.
set -eu
install -d -o postgres -g postgres -m 700 /run/line /var/spool/pgbackrest
install -o postgres -g postgres -m 600 /settings/db/server.key /run/line/server.key
install -o postgres -g postgres -m 644 /settings/db/server.pem /run/line/server.pem
exec docker-entrypoint.sh "$@"
