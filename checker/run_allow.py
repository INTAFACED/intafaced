import subprocess,sys,time
R='crates/svc-ledger/src/posting/recorded.rs'; T='packages/ledger-client/src/gate/caller-allowlist.ts'
u="    unstake: g('token', 'services/svc-token/src/token-service.ts'),\n"
P={'rust':[('A01',R,'("svc-token", &[("stake", "token"), ("unstake", "token")]),','("svc-token", &[("stake", "token")]),','the ledger no longer takes back a stake'),
           ('A02',R,'("svc-token", &[("stake", "token"), ("unstake", "token")]),','("svc-token", &[("burn", "token"), ("stake", "token"), ("unstake", "token")]),','the token service may still burn')],
   'ts':[('A03',T,u,'','our list no longer lets a stake be taken back'),
         ('A04',T,u,u+u.replace('unstake','burn'),'our list still lets the token service burn')]}
for i,f,a,b,w in P[sys.argv[1]]:
    x=open(f).read(); assert x.count(a)==1,i
    open(f,'w').write(x.replace(a,b)); k=time.time()
    c='cargo test -p svc-ledger --locked --no-fail-fast 2>&1' if sys.argv[1]=='rust' else 'cd packages/ledger-client && pnpm exec vitest run 2>&1'
    r=subprocess.run(c,shell=True,capture_output=True,text=True); open(f,'w').write(x)
    bad=[l.strip()[:200] for l in r.stdout.splitlines() if (l.startswith('test ') and l.rstrip().endswith('FAILED')) or ' FAIL ' in l]
    print(f"PLANT {i} | {'caught' if bad else ('NOT CAUGHT' if r.returncode==0 else 'BROKE '+r.stdout[-400:])} | {w} | {round(time.time()-k)}s | {' ;; '.join(bad[:4])}",flush=True)
