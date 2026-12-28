import subprocess,json,os
L=os.getcwd()+'/'; P=L+'repo/packages/market-reader/src/reader.ts'; T=L+'repo/packages/market-reader/src/trades.ts'
g={f:open(f).read() for f in (P,T)}
A=[
('a list that did not fit counts as soon as one fits',P,"if (!fits || (unfit && (!unfit.fits || this.namesAskedMs(dex) < unfit.atMs))) {","if (!fits) {"),
('names read before the last one that did not fit are enough',P,"(!unfit.fits || this.namesAskedMs(dex) < unfit.atMs)","!unfit.fits"),
('the first list that fits is trusted at once',P,"(!unfit.fits || this.namesAskedMs(dex) < unfit.atMs)","this.namesAskedMs(dex) < unfit.atMs"),
('the names are not read again',P,"      if (this.namesAskedMs(dex) < unfit.atMs) this.listingStale = true;\n",""),
('a price far from the named one counts',P,"* OTHER_MARKET > quick)","* 0n > quick)"),
('the mark by its place counts before the named one',P,"      prices = { ...prices, mark: quickMark };\n",""),
('a price far from it does not have the names read again',P,"* OTHER_MARKET > quick) {\n        this.listingStale = true;\n        this.refreshListing();","* OTHER_MARKET > quick) {"),
('named marks of before the cut are gone, and the lists come first',P,"    if (followed.length > 0 && !link.fastPricesBroken) this.ask({ type: 'fastAssetCtxs' });\n    else this.unask({ type: 'fastAssetCtxs' });\n    for (const dex of",None),
('named marks count although the quick prices are broken',P,"      link.quickMs = Number.NEGATIVE_INFINITY;\n",""),
('the list is not asked for anew',P,"      this.renewList(link, dex, now);\n    }\n","    }\n"),
('it is asked for anew again and again',P,"if (unfit.renewed || now","if (now"),
('it never ends',P,"now - unfit.sinceMs >= UNFIT_MOST_MS","now - unfit.sinceMs < 0"),
('it ends before a new one could help',P,"3 * PRICES_STALE_MS","1 * PRICES_STALE_MS"),
]
B=[
('the first set fills like any other',P,"const live = !first && this.isHere(coin);","const live = this.isHere(coin);"),
('no set after it fills either',T,"    this.first = false;\n",""),
('only the first subscription of all has a first set',T,"    this.sinceMs = ms;\n    this.first = true;\n","    this.sinceMs = ms;\n"),
('a needed market\'s own price comes after its trades',P,"['activeAssetCtx', 'trades']","['trades', 'activeAssetCtx']"),
('its trades wait behind all the rest',P,"['activeAssetCtx', 'trades']","['activeAssetCtx']"),
]
M=[m for m in A+B if m[2] in g[m[1]]]
def run():
    subprocess.run(['node_modules/.bin/vitest','run','--config','vitest.config.mjs','--reporter=json','--outputFile='+L+'p.json','packages/market-reader/src/reader.test.ts','packages/venue-practice/src/serve.test.ts'],capture_output=True)
    d=json.load(open('p.json')); r=d['testResults']
    return [t['title'] for f in r for t in f['assertionResults'] if t['status']=='failed'],[f['message'][:80] for f in r if not f['assertionResults']],d['numTotalTests']
print('types:'); print('none:',run())
for n,f,x,y in M:
    s=g[f]; assert s.count(x)==1,(n,s.count(x))
    if y is None:
        q=x.split('    for (const dex of')[0]; s=s.replace(q,''); k="    for (const coin of followed)\n      if (this.hasBook"; assert s.count(k)==1; new=s.replace(k,q+k)
    else: new=s.replace(x,y)
    open(f,'w').write(new); bad,broken,tot=run(); open(f,'w').write(g[f])
    print(('BROKEN ' if broken else 'caught ' if bad else 'MISSED '),n,'|',len(bad),'of',tot,broken,[b[:45] for b in bad],flush=True)
