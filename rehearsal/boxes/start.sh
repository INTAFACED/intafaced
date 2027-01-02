. /root/values; cd /root
docker run -d --name venue --network host -v /srv/lock:/run/real-money:ro -v money:/app/.data -e APP_ENV=prod -e HL_NETWORK=mainnet -e REAL_MONEY_FOUNDERS=$NINO,$PHANTOM -e REAL_MONEY_RELEASE_FILE=/run/real-money/release.json -e REAL_MONEY_TALLY_FILE=/app/.data/real-money.sqlite intafaced:live node packages/venue-hyperliquid/dist/serve.js
sleep 5; docker logs venue
