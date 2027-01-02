#!/usr/bin/env bash
# Asks a service whether it is alive: `/health`, never `/ready`. Every container is asked every few seconds, all day, so it is asked by the shell
# itself: a Node process for each question took half a processor from the orders on a small server.
port="${HEALTHCHECK_PORT:-${HTTP_PORT:-${PORT:-3000}}}"
path="${HEALTHCHECK_PATH:-/health}"

# External: `localhost` can mean ::1 first, and the services listen on IPv4.
{ exec 3<>"/dev/tcp/127.0.0.1/$port"; } 2>/dev/null || { echo "127.0.0.1:$port$path -> nobody listens" >&2; exit 1; }
printf 'GET %s HTTP/1.1\r\nHost: 127.0.0.1:%s\r\nConnection: close\r\n\r\n' "$path" "$port" >&3
IFS= read -r -t 3 said <&3
# The console sends whoever isn't signed in on to its sign-in page, and lives.
[[ "$said" =~ ^HTTP/1\.[01]\ [23][0-9][0-9] ]] && exit 0
echo "127.0.0.1:$port$path -> ${said:-no answer within 3 s}" >&2
exit 1
