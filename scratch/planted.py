import subprocess,re
b='src/next/'
T=b+'live/orders/typed-dollars.test.ts'; M=b+'live/money/index.test.ts'
muts=[
('typed dollars rounded up',b+'live/orders/in-dollars.ts',"div(size.amount, rate, 'floor')","div(size.amount, rate, 'ceil')",T),
('no conversion',b+'live/orders/in-dollars.ts',"amount: div(size.amount, rate, 'floor')","amount: size.amount",T),
('multiplied instead of divided',b+'live/orders/in-dollars.ts',"div(size.amount, rate, 'floor')","mul(size.amount, rate, 'floor')",T),
('unknown rate passes as 1',b+'live/orders/in-dollars.ts',"  if (rate === null)\n    return {","  if (rate === null) return draft;\n  if (rate === undefined)\n    return {",T),
('ticket unconverted',b+'live/orders/engine.ts',"return rate === undefined || rate === '1' ? then : previewInDollars(then, rate);","return then;",T),
('drift ignored',b+'live/orders/plans.ts',"(dearer(f.rate, now.rate) ? RATE_MOVED : again(now))","again(now)",T),
('after unmarked',b+'live/orders/rules.ts',"marginUsed: more(now.marginUsed, takes), ...partly(f) }","marginUsed: more(now.marginUsed, takes) }",T),
('PnL unconverted',b+'live/account.ts',"dec(atRate(str(profit), rateAt(one.symbol)))","profit",M),
('order without its coin',b+'live/account.ts',"return dollar === undefined ? one : inCoin(one)(dollar ?? '');","return one;",M),
('waiting orders unconverted',b+'live/lines/leave.ts',"atRate(mul(rem, px, 'ceil'), rateAt(order), 'ceil')","mul(rem, px, 'ceil')",T),
]
bad=0
for t in (T,M):
    r=subprocess.run(['npx','vitest','run',t],capture_output=True,text=True)
    print('unchanged',t,re.search(r'Tests\s+(.*)',r.stdout).group(1),flush=True); bad+=r.returncode!=0
for n,f,a,c,t in muts:
    s=open(f).read()
    assert s.count(a)==1,(n,s.count(a))
    open(f,'w').write(s.replace(a,c))
    try:
        o=subprocess.run(['npx','vitest','run',t],capture_output=True,text=True).stdout
    finally: open(f,'w').write(s)
    got=re.search(r'Tests\s+(.*)',o).group(1); print(n,'->',got,flush=True); bad+='failed' not in got

raise SystemExit(1 if bad else 0)
