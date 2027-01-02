. /root/values; cd /root
docker run --rm -it --network host -v /srv/lock:/lock intafaced:live node packages/real-money-lock/dist/sign.js --file /lock/release.json --founder $PHANTOM
