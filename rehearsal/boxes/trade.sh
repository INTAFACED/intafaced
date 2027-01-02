. /root/values; cd /root
docker run -d --name trade --network host intafaced:live node packages/venue-hyperliquid/dist/first-trade/run.js --account $ACCOUNT --usd 30 --deposit 50 --withdraw 20 --rpc https://arb1.arbitrum.io/rpc
docker logs -f trade
