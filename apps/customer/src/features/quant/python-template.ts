export const PYTHON_TEMPLATE = `a = oms.limitBuy("BTC-USD", "0.01", "49990", "gtc")
z = oms.limitBuy("BTC-USD", "0", "49990", "gtc")
print(z.status)
print(z.reason)`;
