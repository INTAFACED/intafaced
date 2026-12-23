# Whole statements, single SQL conditions and whole branches of the code that stays, taken out one at a time.
import os,re
S='services/svc-campaigns/src/'; SKIP={'test-chain.ts','env.ts','index.ts','router.ts','test-pay-fault.ts','wiring.ts','passes.ts','payout-board.ts','subscriptions.ts','markets.ts'}
P=[('CTRL','what a claim is worth is not booked','payouts.ts',"      const tx = await this.ledger.postRecipe(owe);","      const tx = { id: 'TEST' };",(0,1,"      const tx = { id: 'TEST' };"))]
def lists():
    for r,_,fs in os.walk(S):
        for f in sorted(fs):
            if f.endswith('.ts') and '.test.' not in f and f not in SKIP: yield os.path.relpath(os.path.join(r,f),S)
def clause(l,i):
    # the end of the condition that starts at i (after AND): the next AND/OR at depth 0, a closing bracket, a backtick or the end
    d=0; j=i
    while j<len(l):
        if l.startswith('${',j):
            k=l.index('}',j); j=k+1; continue
        c=l[j]
        if c=='(': d+=1
        elif c==')':
            if d==0: return j
            d-=1
        elif c=='`' and d==0: return j
        elif d==0 and re.match(r' (AND|OR|ORDER BY|RETURNING|LIMIT|FOR|GROUP) ?',l[j:]): return j
        j+=1
    return j if d==0 else None
def muts():
    for f in sorted(lists()):
        q=open(S+f).read().split('\n'); n=0
        while n<len(q):
            l=q[n]; t=l.strip(); ind=l[:len(l)-len(l.lstrip())]
            m=re.match(r'^await (tx|this\.sql|sql)`',t)
            if m and not t.endswith('`;'):
                e=n+1
                while e<len(q) and not q[e].rstrip().endswith('`;'): e+=1
                if e-n<14: yield f,n,e,'','the statement goes: '+t+' '+q[n+1].strip()
            elif re.match(r"^(await |this\.|[a-z][\w.]*\(|[a-z][\w.]*\.(push|set|add|delete)\(|if \(.*\) (return|throw|continue|void)|if \(.*\) [a-z][\w.]* [-+]?= )",t) and t.endswith(';'): yield f,n,n,'','the line goes: '+t
            m=re.match(r'^(\} else )?if \((.*)\) \{$',t)
            if m:
                for v in('false','true'): yield f,n,n,f"{ind}{m[1] or ''}if ({v}) {{",f'if ({v}): '+t
            if re.search(r"(^|\W)(AND|WHERE) ",l) and not t.startswith(('//','--')):
                for m in re.finditer(r"(^|(?<= )|(?<=\())AND ",l):
                    if 'BETWEEN' in l: continue
                    e=clause(l,m.end())
                    if e: yield f,n,n,(l[:m.start()].rstrip()+' '+l[e:].lstrip()) if l[:m.start()].strip() else ind+l[e:].lstrip(),'without the condition: '+l[m.start():e]
            n+=1
seen=set()
for f,a,b,new,what in muts():
    q=open(S+f).read().split('\n'); s='\n'.join(q)
    for c in range(1,9):
        lo,hi=max(0,a-c),min(len(q),b+c+1); x='\n'.join(q[lo:hi])
        if s.count(x)==1: break
    else: continue
    y='\n'.join(q[lo:a]+[new]+q[b+1:hi])
    if (f,x,y) in seen: continue
    seen.add((f,x,y)); P.append((f'{f}:{a+1}',re.sub(r'\s+',' ',what)[:150],f,x,y,(a-lo,b-a+1,new)))
