. /root/values; cd /root
docker run --rm -it --network host -v /srv/lock:/lock intafaced:live node packages/real-money-lock/dist/sign.js --file /lock/release.json --founder $NINO --commit $COMMIT --accounts $ACCOUNT --allows trade --largest 32 --day 32 --ends $(date -u -d '24 hours' +%Y-%m-%dT%H:%M:%SZ)
