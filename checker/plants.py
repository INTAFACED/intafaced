# Every list of states or kinds in the code that stays, with one entry taken out at a time.
import glob,os,re
S='services/svc-campaigns/src/'; P=[('CTRL1','a claim ignores the budget','tasks.ts',"if ((await drawnOf(tx, row.id)) + parseAmount(row.reward_amount!) > limit) {","if (false) {",None)]
Q=r"'[a-z_.]+'"
for p in sorted(glob.glob(S+'*.ts')):
    f=os.path.basename(p)
    if '.test.' in f or f in('test-chain.ts','env.ts','index.ts','router.ts','test-pay-fault.ts','wiring.ts'): continue
    s=open(p).read(); seen={}
    for m in re.finditer(r"IN \(("+Q+r"(?:, "+Q+r")+)\)|\[((?:\.\.\.\w+, )?"+Q+r"(?:, "+Q+r")*)\]",s):
        x=m.group(0); n=seen.get(x,0); seen[x]=n+1
        line=s.count('\n',0,m.start())+1
        if re.search(r"^import|z\.enum",s.split('\n')[line-1]): continue
        els=re.findall(Q,x)
        for e in els:
            if len(els)<2 and '...' not in x: continue
            y=re.sub(r"(, )?"+re.escape(e),'',x,count=1).replace('[, ','[').replace('(, ','(')
            P.append((f'{f}:{line}-{e}',s.split('\n')[line-1].strip()[:110],f,(x,n),y,None))
