# The database of a real host: the same Postgres as docker-compose.yml's, with pgBackRest beside it, which keeps every change at
# another place within a minute and can put any minute back. Our own rules for who may connect come with it (pg_hba.conf).
FROM postgres:16-alpine@sha256:e7642ac3e515e24afb33f63eb6a21f3326e4c0ae6110129f5ef206ee48502c93
RUN apk add --no-cache pgbackrest su-exec
COPY pg_hba.conf pg_ident.conf /etc/intafaced/
COPY --chmod=755 postgres-start.sh backup.sh /usr/local/bin/
ENV PGBACKREST_STANZA=main \
    PGBACKREST_PG1_PATH=/var/lib/postgresql/data \
    PGBACKREST_PG1_USER=intafaced \
    PGBACKREST_PG1_SOCKET_PATH=/var/run/postgresql \
    PGBACKREST_LOG_LEVEL_CONSOLE=warn \
    PGBACKREST_LOG_LEVEL_FILE=off \
    PGBACKREST_LOCK_PATH=/tmp/pgbackrest \
    PGBACKREST_SPOOL_PATH=/var/spool/pgbackrest \
    PGBACKREST_COMPRESS_TYPE=zst
ENTRYPOINT ["postgres-start.sh"]
CMD ["postgres"]
