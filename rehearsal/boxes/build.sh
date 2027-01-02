cd /root
curl -fsSLO https://raw.githubusercontent.com/INTAFACED/intafaced/$COMMIT/tooling/host/begin.sh
COMMIT=$COMMIT sh begin.sh begin.sh tools
cd /opt/intafaced
docker build --target runtime --build-arg BUILT_FROM=$(git rev-parse HEAD) -t intafaced:live .
install -d -o 1000 /srv/lock
echo; docker run --rm intafaced:live cat /app/.built-from; echo
