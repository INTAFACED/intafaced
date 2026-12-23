# Small mistakes made by rule in every line of the token service that stays: noticed after the cut, and before it?
import json,os,re,subprocess,sys,time
D='services/svc-token/src/'
FS=['token-service.ts','router.ts','economics/staking.ts','index.ts','internal-stake.ts','env.ts','action-approval-consume.ts','dual-control.ts','ledger-client.ts','edge-context.ts']
R=[(' === ',' !== '),(' !== ',' === '),(' && ',' || '),(' || ',' && '),(' >= ',' > '),(' <= ',' < '),(' > ',' >= '),(' < ',' <= '),(' ?? ',' && '),('true','false'),('false','true'),("'active'","'pending'"),("'unstaking'","'active'"),("'closed'","'active'"),("'pending'","'active'"),('if (!','if ('),(' FOR UPDATE',''),(' + ',' - ')]
NUM=re.compile(r'(?<![\w.$\[])(\d[\d_]*)(?![\w.\]])')
STR=re.compile(r"(minStake: parseAmount\(')(\d+)('\))")
def muts(cut,old):
    out=[]
    for f in FS:
        a=open(cut+'/'+D+f).read().split('\n'); keep=set(open(old+'/'+D+f).read().split('\n'))
        for n,l in enumerate(a):
            t=l.strip()
            if not t or t.startswith(('//','*','import','export type','export interface','type ','interface ','}')) or l not in keep: continue
            if re.match(r'^(readonly )?\w+\??: [^,(]*;$',t): continue
            for x,y in R:
                i=l.find(x)
                if i>=0 and not (x in(' < ',' > ') and '=>' in l): out.append((f,n,l,l[:i]+y+l[i+len(x):]))
            m=STR.search(l)
            if m and m[2]!='0': out.append((f,n,l,l[:m.start(2)]+str(int(m[2])-1)+l[m.end(2):]))
            for m in list(NUM.finditer(l))[:2]:
                if "'" in l[:m.start()] and l[:m.start()].count("'")%2: continue
                v=int(m[1].replace('_','')); out.append((f,n,l,l[:m.start()]+str(v+1)+l[m.end():]))
    return out
def run(root):
    rep=os.path.abspath(root+'/r.json')
    if os.path.exists(rep): os.remove(rep)
    try: r=subprocess.run(f'pnpm exec vitest run --bail=1 --reporter=json --outputFile={rep}',shell=True,cwd=root+'/services/svc-token',capture_output=True,text=True,timeout=300)
    except subprocess.TimeoutExpired: return 'timeout'
    try: j=json.load(open(rep))
    except Exception: return 'no report'
    for x in j['testResults']:
        for k in x['assertionResults']:
            if k['status']=='failed': return x['name'].split('/src/')[-1]+' > '+k['title']
        if x['status']=='failed': return x['name'].split('/src/')[-1]+' (file)'
    return None
def plant(root,f,l,new):
    p=root+'/'+D+f; s=open(p).read(); q=s.split('\n')
    i=[k for k,z in enumerate(q) if z==l]
    return p,s,q,i
if __name__=='__main__':
    k,n=map(int,sys.argv[1].split('/')); C,O='.','../today'
    M=muts(C,O); print('ALL',len(M),'mistakes; this part',len(M[k::n]),flush=True)
    print('BASE',run(C),run(O),flush=True)
    for f,ln,l,new in M[k::n]:
        p,s,q,_=plant(C,f,l,new); q[ln]=new; open(p,'w').write('\n'.join(q)); g=run(C); open(p,'w').write(s)
        if g: print('ok   |',f,ln+1,'|',new.strip()[:110],'|',g[:110],flush=True); continue
        p,s,q,i=plant(O,f,l,new); before=None
        same=[z for z in open(C+'/'+D+f).read().split('\n')[:ln] if z==l]
        if len(i)>len(same):
            q[i[len(same)]]=new; open(p,'w').write('\n'.join(q)); before=run(O); open(p,'w').write(s)
        print('LOST |' if before else 'never|',f,ln+1,'|',new.strip()[:150],'|',(before or '')[:160],f'(this line stands {len(i)}x before the cut)' if len(i)>1 else '',flush=True)
