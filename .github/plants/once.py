"""One story with all its steps, the judge's two looks moved to their right moment, and the stories of protected money on a test chain."""
import os, subprocess, sys
M=int(os.environ['MACHINE']); env={**os.environ,'NO_COLOR':'1'}
def run(name,cwd,f,more):
    r=subprocess.run('npx vitest run '+f,shell=True,cwd=cwd,capture_output=True,text=True,env={**env,**more})
    o=r.stdout+r.stderr; print('RESULT |',name,'|',more,'|','green' if r.returncode==0 else 'RED',flush=True)
    print(o[-30000:] if r.returncode else o[-900:]); return r.returncode
def ed(p,prs):
    s=open(p).read()
    for a,b in prs:
        assert s.count(a)==1,(p,a,s.count(a)); s=s.replace(a,b)
    open(p,'w').write(s)
C='apps/customer/'; T='src/features/protocol/embedded-wallet/owner-stories.test.ts'
K='services/svc-protocol/'; R='src/keeper/random.test.ts'
def moved():
    ed(C+T,[("""    void looks(page, press);
    await goesOn(0);
  }
  happens('three blocks');
""","""    void looks(page, press);
    await goesOn(0);
  }
  happens('a block');
  happens('three blocks');
"""),
    ("        let pending: bigint | null = null;\n","        let pending: bigint | null = null;\n        let held = rules.held(page, who, chainId);\n"),
    ("if (params[1] === 'pending') pending = number(said);","if (params[1] === 'pending') {\n            pending = number(said);\n            held = held.filter((one) => rules.held(page, who, chainId).includes(one));\n          }"),
    ("        const held = rules.held(page, who, chainId);\n        const next","        const next")])
if M==0: sys.exit(run('as it is',C,T,{'SEED':'261093','STORIES':'1','SHRINK':'25','KIND':'false nothing sent'}))
if M<7:
    moved()
    a=[('200100','400'),('121000','400')],[('270000','1500')],[('280000','1500')],[('290000','1500')],[('300000','1500')],[('310000','1500')]
    sys.exit(max([run('judge moved',C,T,{'SEED':x,'STORIES':y,'SURVEY':'1'}) for x,y in a[M-1]]))
if M==7: sys.exit(run('freeze',K,R+' -t "a frozen account gives"',{'SEED':'789165376','FROZEN':'4'}))
if M==8: sys.exit(run('freeze',K,R+' -t "a frozen account gives"',{'SEED':'400000','FROZEN':'40'}))
ed(K+'src/embedded-wallet/real-wallet.testkit.ts',[(" || (await of.tightens?.(call)) === true"," || true" if M==9 else "")])
sys.exit(0 if run('planted '+['signs anything','only what is urgent'][M-9],K,R+' -t "a frozen account gives"',{'SEED':'400000','FROZEN':'40'}) else 1)
