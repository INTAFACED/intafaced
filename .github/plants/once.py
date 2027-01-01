"""The stories that fell, and many more, with the page as it is and as it was before. And the stories of protected money in a freeze."""
import os, subprocess, sys
M=int(os.environ['MACHINE']); env={**os.environ,'NO_COLOR':'1'}
def run(name,cwd,f,more):
    r=subprocess.run('npx vitest run '+f,shell=True,cwd=cwd,capture_output=True,text=True,env={**env,**more})
    o=r.stdout+r.stderr; print('RESULT |',name,'|',more,'|','green' if r.returncode==0 else 'RED',flush=True)
    print(o[-12000:] if r.returncode else o[-900:]); return r.returncode
C='apps/customer/'; F=C+'src/features/protocol/embedded-wallet/owner-transaction.ts'; T='src/features/protocol/embedded-wallet/owner-stories.test.ts'
N="if (is && !left()) void door.close(chainId, { ...press, call: null }).catch(() => null);"
K='services/svc-protocol/'; R='src/keeper/random.test.ts'
if M<8:
    s=open(F).read(); assert s.count(N)==1
    if M%2: open(F,'w').write(s.replace(N,''))
    a=[('200111','40'),('121278','40')] if M<2 else [(str(250000+10000*(M//2)),'1500')]
    sys.exit(max([run(['as it is','without the closing'][M%2],C,T,{'SEED':x,'STORIES':y,'SURVEY':'1'}) for x,y in a]))
if M<10: sys.exit(run('freeze',K,R+' -t "a frozen account gives"',{'SEED':['789165376','400000'][M-8],'FROZEN':['4','60'][M-8]}))
p=K+'src/embedded-wallet/real-wallet.testkit.ts'; s=open(p).read(); N=" || (await of.tightens?.(call)) === true"; assert s.count(N)==1
open(p,'w').write(s.replace(N,' || true')); print('planted: a frozen wallet signs anything for protected money')
sys.exit(0 if run('planted',K,R+' -t "a frozen account gives"',{'SEED':'400000','FROZEN':'60'}) else 1)
