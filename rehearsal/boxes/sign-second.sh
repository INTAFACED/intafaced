. /root/values
docker run --rm -it --network host -v /opt/intafaced/.real-money:/lock intafaced/app:dev node packages/real-money-lock/dist/sign.js --file /lock/release.json --founder $PHANTOM
