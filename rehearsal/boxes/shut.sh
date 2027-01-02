docker logs trade > /root/first-trade.txt
rm -f /srv/lock/release.json; docker rm -f venue trade
cat /root/first-trade.txt
