#!/bin/sh
# An empty Ubuntu or Debian machine, and one command: installs docker, gets the code and hands over to tooling/host/host.mjs.
#   curl -fsSLO https://raw.githubusercontent.com/INTAFACED/intafaced/main/tooling/host/begin.sh
#   sudo sh begin.sh owner.env            production
#   sudo sh begin.sh owner.env copy       its copy for testing
#   sudo sh begin.sh owner.env tools      only what the other lines need, to be ready beforehand
#   sudo sh begin.sh sheet.txt back       a lost machine, from the recovery sheet; what follows goes to `host.mjs back`
# It takes main's newest version that passed everything. `COMMIT=<commit> sh begin.sh …` names another one, which must have passed too.
set -eu
FILE=$(readlink -f "${1:?which file holds what the owner decided, or the recovery sheet?}")
AS=${2:-production}
WHERE=${WHERE:-/opt/intafaced}
[ "$(id -u)" = 0 ] || { echo 'run it with sudo' >&2; exit 1; }
[ -f "$FILE" ] || { echo "no file $FILE" >&2; exit 1; }
if ! docker compose version > /dev/null 2>&1; then
  # Docker's own packages, by its own keys: what Ubuntu brings is older than what our compose files are written for.
  . /etc/os-release
  apt-get update -q
  apt-get install -yq --no-install-recommends ca-certificates curl git gpg openssl
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
  # Docker names this key in its own installation guide. Another one under the same address signs nothing here.
  gpg --show-keys --with-colons /etc/apt/keyrings/docker.asc | grep -q '^fpr:*9DC858229FC7DD38854AE2D88D81803C0EBFCD88:$' || {
    rm -f /etc/apt/keyrings/docker.asc
    echo "the key for docker's packages is not the one docker names" >&2
    exit 1
  }
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID $VERSION_CODENAME stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
command -v git > /dev/null && command -v openssl > /dev/null && command -v curl > /dev/null || apt-get install -yq --no-install-recommends curl git openssl
# Logs never fill the disk.
[ -f /etc/docker/daemon.json ] || {
  printf '{"log-driver":"local","log-opts":{"max-size":"50m","max-file":"4"}}\n' > /etc/docker/daemon.json
  systemctl restart docker
}
[ -d "$WHERE/.git" ] || git clone -q "${FROM:-https://github.com/INTAFACED/intafaced.git}" "$WHERE"
cd "$WHERE"
[ -z "${COMMIT:-}" ] || git checkout -q --detach "$COMMIT"
# The node that the images are built on, out of that very image (its exact content is named in the Dockerfile): nothing else has to be installed.
if ! /usr/local/bin/node -e 'process.exit(process.versions.node.split(".")[0] === require("fs").readFileSync(".node-version", "utf8").trim().split(".")[0] ? 0 : 1)' 2> /dev/null; then
  box=$(docker create "$(sed -n 's/^FROM \(node:[^ ]*@sha256:[0-9a-f]*\) .*/\1/p' Dockerfile | head -n 1)")
  docker cp -q "$box:/usr/local/bin/node" /usr/local/bin/node
  docker rm "$box" > /dev/null
fi
shift
[ $# = 0 ] || shift
case "$AS" in
  tools) echo "docker $(docker version --format '{{.Server.Version}}') and node $(node --version) are ready in $WHERE" ;;
  back) exec node tooling/host/host.mjs back "$FILE" "$@" ;;
  *) exec node tooling/host/host.mjs first "$FILE" --as "$AS" "$@" ;;
esac
