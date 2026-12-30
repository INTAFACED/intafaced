"""
Three simple strategies worked out a second time, from the written rules of the test (services/svc-strategy-lab/README.md) and TradingView's
own definitions, in another language and with another kind of number (80 decimal digits). It shares no line with the lab.

    python3 by_hand.py btc-1h.json > by-hand.json
"""
import json
import sys
from decimal import Decimal as D, ROUND_FLOOR, getcontext

getcontext().prec = 80
HOUR = 3_600_000
data = json.load(open(sys.argv[1]))
bars = [(t, D(o), D(h), D(l), D(c)) for t, o, h, l, c, _ in data["candles"]]
rate = {h: D(r) for h, r in data["funding"]}
STEP = D(10) ** -data["sizeDecimals"]
FEE, APP, SPREAD, SLIP, DELAY = D("4.5"), D("2.5"), D("0.5"), D("1"), 2_000
BPS = D(10_000)
LATE = (D(DELAY) / D(HOUR)).sqrt()
MONEY = D(1000)


# ---- lines, as TradingView draws them ----
def ema(xs, n):
    out, k = [], D(2) / (n + 1)
    for i, x in enumerate(xs):
        out.append(None if i < n - 1 else sum(xs[:n]) / n if i == n - 1 else out[-1] + k * (x - out[-1]))
    return out


def rma(xs, n):
    """Wilder's average. Leading unknowns are skipped."""
    out, seed = [], []
    for x in xs:
        if x is None:
            out.append(None)
        elif len(seed) < n:
            seed.append(x)
            out.append(sum(seed) / n if len(seed) == n else None)
        else:
            out.append((out[-1] * (n - 1) + x) / n)
    return out


closes = [b[4] for b in bars]
moves = [None] + [b - a for a, b in zip(closes, closes[1:])]


def rsi(n):
    up = rma([None if m is None else max(m, D(0)) for m in moves], n)
    down = rma([None if m is None else max(-m, D(0)) for m in moves], n)
    return [None if u is None else D(100) if d == 0 else 100 - 100 / (1 + u / d) for u, d in zip(up, down)]


def atr(n):
    true = [b[2] - b[3] if i == 0 else max(b[2] - b[3], abs(b[2] - bars[i - 1][4]), abs(b[3] - bars[i - 1][4])) for i, b in enumerate(bars)]
    return rma(true, n)


def over(a, b, i):
    """a crosses above b at candle i."""
    return i > 0 and None not in (a[i], b[i], a[i - 1], b[i - 1]) and a[i] > b[i] and a[i - 1] <= b[i - 1]


# ---- the test ----
def fill(buy, size, base, late):
    price = base * (1 + (SPREAD / 2 + SLIP) / BPS) + late if buy else base * (1 - (SPREAD / 2 + SLIP) / BPS) - late
    fees = size * price * (FEE + APP) / BPS
    parts = {"spread": size * base * SPREAD / 2 / BPS, "slippage": size * base * SLIP / BPS, "delay": size * late, "venueFees": size * price * FEE / BPS, "appFees": size * price * APP / BPS}
    return price, (-size * price if buy else size * price) - fees, parts


def test(wish, usd, stop, target):
    """wish(i, position) says 'long', 'short', 'flat' or None at the close of candle i, and nothing it reads is later than that."""
    cash, held, order, trades = MONEY, None, None, []
    sums = {k: D(0) for k in ("spread", "slippage", "delay", "venueFees", "appFees", "funding")}

    def book(parts):
        for k, v in parts.items():
            sums[k] += v

    def leave(base, late, why):
        nonlocal cash, held
        _, change, parts = fill(held["side"] < 0, held["size"], base, late)
        book(parts)
        cash += change
        trades.append({"why": why, "side": held["side"], "size": str(held["size"]), "from": held["from"], "net": held["change"] + change - held["funding"]})
        held = None

    def fund(hour, price, credit=True):
        nonlocal cash
        due = held["side"] * held["size"] * price * rate[hour]
        if due < 0 and not credit:
            return
        held["funding"] += due
        sums["funding"] += due
        cash -= due

    for i, (t, o, h, l, c) in enumerate(bars):
        # Whoever held it when the hour struck pays, before anything is traded.
        if held:
            fund(t, o)
        if order:
            leaving, side, size = order
            order = None
            up, down = (h - o) * LATE, (o - l) * LATE
            if leaving and held:
                leave(o, up if held["side"] < 0 else down, leaving)
            if side:
                buy = side > 0
                price, change, parts = fill(buy, size, o, up if buy else down)
                assert (-change if buy else size * o) <= cash, "the size had to be made smaller, which this script does not do"
                assert size * o >= 10, "it was under the smallest order when it was filled, which this script does not do"
                book(parts)
                cash += change
                held = {"side": side, "size": size, "from": t, "price": price, "change": change, "funding": D(0), "stop": o * (1 - side * D(stop) / 100)}
        if held and (l <= held["stop"] if held["side"] > 0 else h >= held["stop"]):
            leave(min(o, held["stop"]) if held["side"] > 0 else max(o, held["stop"]), D(0), "stop")
        now = held["side"] if held else 0
        said = wish(i, now)
        want = {"long": 1, "short": -1}.get(said)
        leaving = entering = None
        if now == 0:
            entering = want
        elif want == -now:
            leaving, entering = "turned", want
        elif said == "flat":
            leaving = "signal"
        elif target and now * (c - held["price"] * (1 + now * D(target) / 100)) >= 0:
            leaving = "target"
        if leaving or entering:
            worth = cash + (now * held["size"] * c if held else 0)
            size = ((usd(worth) / c) / STEP).to_integral_value(ROUND_FLOOR) * STEP if entering else None
            order = (leaving, entering, size)
    if held:
        fund(bars[-1][0] + HOUR, bars[-1][4])
        leave(bars[-1][4], D(0), "end")
    return cash, trades, sums


# ---- the three strategies ----
fast, slow = ema(closes, 8), ema(closes, 21)


def crossing(i, _):
    return "long" if over(fast, slow, i) else "flat" if over(slow, fast, i) else None


strength, wide = rsi(7), atr(14)
low, high = [D(35)] * len(bars), [D(65)] * len(bars)


def turning(i, _):
    calm = wide[i] is not None and wide[i] < closes[i] * D("0.05")
    return "long" if calm and over(strength, low, i) else "short" if calm and over(high, strength, i) else None


def breaking(i, now):
    if i < 24:
        return None
    if now == 0 and closes[i] > max(closes[i - 24 : i]):
        return "long"
    if now == 1 and closes[i] < sum(closes[i - 11 : i + 1]) / 12:
        return "flat"
    return None


out = {}
for name, args in {
    "words": (crossing, lambda worth: D(400), 3, None),
    "pine": (turning, lambda worth: D(400), 2, 2),
    "code": (breaking, lambda worth: worth * 40 / 100, 4, None),
}.items():
    end, trades, sums = test(*args)
    out[name] = {
        "net": f"{end - MONEY:.24f}",
        "trades": len(trades),
        "won": sum(t["net"] > 0 for t in trades),
        **{k: f"{v:.24f}" for k, v in sums.items()},
        "each": [[t["from"], t["side"], t["size"], t["why"], f"{t['net']:.24f}"] for t in trades],
    }
json.dump(out, sys.stdout, indent=1)
