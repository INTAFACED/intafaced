"""Adds up the parts of one comparison. Prints counts only: no address, no amount of anybody.
sum.py <compared> <run>    one machine
sum.py <folder>            several: the totals, `again` and `saved` of each of them, in one folder"""
import glob, json, os, sys
out, run = (sys.argv[1:3] + [None])[:2]
tot, sub = {}, {}
for f in glob.glob(os.path.join(out, 'today-totals-*.json')):
    for k, v in json.load(open(f)).items():
        if isinstance(v, int): tot[k] = max(tot.get(k, 0), v) if k == 'maxPositions' else tot.get(k, 0) + v
        elif isinstance(v, dict):
            for a, b in v.items(): sub.setdefault(k, {})[a] = sub.get(k, {}).get(a, 0) + b
said = [json.load(open(f)) for f in glob.glob(os.path.join(out, 'saved-*.json'))]
files = len([f for f in os.listdir(os.path.join(run, 'accounts')) if f.endswith('.json') and len(f) == 21]) if run else sum(one['files'] for one in said)
c, issues = sub.get('counts', {}), sub.get('issues', {})
held = {k: v for k, v in issues.items() if k.startswith('wire_')}
wrong = {k: v for k, v in issues.items() if k not in held}
asked = {}
for f in glob.glob(os.path.join(out, 'again*.json')):
    for k, v in json.load(open(f)).items(): asked[k] = asked.get(k, 0) + v
# Found by the second look, and just as wrong as in the first.
if asked.get('leavesOut'): wrong['asideWithoutOtherLists'] = wrong.get('asideWithoutOtherLists', 0) + asked['leavesOut']
# What an order had filled, where its trades came later: as wrong as any other unless the exchange then named exactly those trades.
if c.get('orderFilledAsked', 0) - asked.get('filled', 0): wrong['orderFilled'] = wrong.get('orderFilled', 0) + c['orderFilledAsked'] - asked.get('filled', 0)
# What an open trade paid while the hour was being paid: wrong unless the payment of that very hour is the whole difference.
if c.get('openFundingAsked', 0) - asked.get('fundingHour', 0): wrong['openFunding'] = wrong.get('openFunding', 0) + c['openFundingAsked'] - asked.get('fundingHour', 0)
left = files - tot.get('checked', 0)
print(f"accounts saved {files}, compared {tot.get('checked', 0)}, not compared {left}")
print(f"comparisons {c.get('comparisons', 0)}")
print('SHOWN AND WRONG', sum(wrong.values()), json.dumps(wrong), 'on accounts', json.dumps({k: v for k, v in sub.get('affected', {}).items() if k in wrong}))
print('held back by the app', sum(held.values()), json.dumps(held), 'refused rows', json.dumps({k: v for k, v in c.items() if k.startswith('refused_')}))
print('not known, said so', json.dumps({k: v for k, v in c.items() if k.lower().startswith(('unknown', 'openunknown', 'journalunknown')) or 'NoSecondSource' in k}))
later = c.get('freeReadLater', 0) + c.get('freeOwnOrders', 0) + c.get('asideReadLater', 0) + c.get('asideAsked', 0) - asked.get('settled', 0) - asked.get('leavesOut', 0) - asked.get('finer', 0) - asked.get('notKnown', 0)
print('what a new order may use, beside the exchange in each market:', json.dumps({k: c.get(k, 0) for k in ('freeAsExchange', 'freeReadLater', 'freeOwnOrders', 'freeInAnotherCoin')}))
print('what is set aside, beside what the exchange holds:', json.dumps({k: c.get(k, 0) for k in ('asideAsExchange', 'asideAtLeastAsExchange', 'asideWithOrders', 'asideReadLater', 'asideAsked', 'unknownAside', 'asideNoSecondSource')}))
print('past days, beside the record of the exchange:', json.dumps({k: c.get(k, 0) for k in ('pastAccounts', 'pastCoinsAsExchange', 'pastWorthAsExchange', 'pastWithCoins', 'pastListsAlone', 'pastListsAloneOff', 'pastNoSecondSource', 'pastStopsEarlier', 'pastNotKnown', 'pastNotSaved')}))
print('  why nothing is known of a past', json.dumps({k[13:]: v for k, v in c.items() if k.startswith('pastNotKnown_')}))
print('orders in small pieces, beside the live line of the exchange:', json.dumps({k: v for k, v in c.items() if k.startswith('twap')} | {'unknownOrdersInPieces': c.get('unknownOrdersInPieces', 0)}))
print('asked again at one moment', json.dumps(asked))
print('beside the exchange by its own finer price, up to half of its last digit:', asked.get('finer', 0))
print('independent calculator: replayed', c.get('replayed'), 'mismatches', c.get('independentMismatch', 0), 'too little history', c.get('unresolved'))
print('all counts', json.dumps(dict(sorted(c.items()))))
flags = dict(sub.get('flags', {}))
# The exchange's own record of an account, held to this tool's prices of before. What fits the prices of its own minute is explained by them.
fits = asked.get('recordAtItsPrices', 0) + asked.get('recordNow', 0)
if fits: flags['ORACLE_PORTFOLIO_DISCREPANCY'] -= fits
flags = {k: v for k, v in flags.items() if v}
print('the record of an account fits the prices of its own minute', asked.get('recordAtItsPrices', 0), 'or, asked again at one moment, to a tenth of a percent', asked.get('recordNow', 0))
print('UNEXPLAINED', sum(flags.values()) + later, json.dumps(flags), 'free or set aside, and never matched', later)
still = os.path.join(out, 'again-still.jsonl')
far = [one['far'] for one in said if one.get('far')] if not run else [abs(float(r['app']) - float(r['said'])) / max(float(r['said']), 1) * 100 for r in map(json.loads, open(still)) if r.get('app') and r['is'] == 'still'] if later and os.path.exists(still) else []
if far: print('  those are apart by at most', f'{max(far):.3f}%')
print('missing in the app, nothing wrong shown', json.dumps({k: v for k, v in c.items() if k.startswith('gap')}))
print('kinds of account', json.dumps(sub.get('modes', {})))
if run: json.dump({'files': files, 'far': max(far, default=None)}, open(os.path.join(out, 'saved-.json'), 'w'))
whole = not wrong and not left and files and not c.get('independentMismatch', 0)
clean = whole and not flags and not later
print('RESULT', 'complete, 0 shown and wrong, 0 unexplained' if clean else f'complete, 0 shown and wrong, {sum(flags.values()) + later} unexplained' if whole else 'NOT complete or not clean')
sys.exit(0 if clean else 1)
