. /root/values; cd /opt/intafaced
install -d -o 1000 .real-money
docker run --rm -it --network host -v /opt/intafaced/.real-money:/lock intafaced/app:dev node packages/real-money-lock/dist/sign.js --file /lock/release.json --founder $NINO --commit $COMMIT --accounts $PAID --allows send --largest 500 --day 1020 --ends $(date -u -d '12 hours' +%Y-%m-%dT%H:%M:%SZ)
