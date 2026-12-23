# The mistakes the cut had stopped noticing, planted once more on the repaired cut.
import sys;sys.path.insert(0,'checker')
from auto import run,D
P=[('token-service.ts',"options.assetId ?? 'IFC'","options.assetId && 'IFC'"),
('router.ts',"err instanceof DualControlError || err","err instanceof DualControlError && err"),
('router.ts',"options.approvals ?? unwired","options.approvals && unwired"),
('router.ts',"requireDualControl(ctx.principal.userId, consumed.approverId)","consumed.approverId"),
('action-approval-consume.ts',"{ founders: true }","{ founders: false }"),
('economics/staking.ts',"if (typeof raw === 'object' && !Array.isArray(raw)) return Object.keys","if (typeof raw === 'object' || !Array.isArray(raw)) return Object.keys"),
('economics/staking.ts',"return Object.keys(raw).length === 0;\n  return false;","return Object.keys(raw).length === 0;\n  return true;"),
('economics/staking.ts',"m3: { lockDays: 90,","m3: { lockDays: 9,"),
('economics/staking.ts',"m12: { lockDays: 365, multiplierBps: 25_000","m12: { lockDays: 365, multiplierBps: 15_000"),
('economics/staking.ts',"name: 'Initiate', minStake: parseAmount('1000')","name: 'Initiate', minStake: parseAmount('999')")]
i=int(sys.argv[1]); print('BASE',run('.'),flush=True); bad=0
for n,(f,a,b) in enumerate(P):
    if n%2!=i: continue
    s=open(D+f).read(); assert s.count(a)==1,(f,a,s.count(a)); open(D+f,'w').write(s.replace(a,b)); g=run('.'); open(D+f,'w').write(s)
    print('caught |' if g else 'NOT CAUGHT |',f,'|',b[-70:].replace('\n',' '),'|',g,flush=True); bad+=not g
sys.exit(bad>0)
