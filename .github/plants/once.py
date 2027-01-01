"""Plays the same stories of the page as it is, and as the page was before. It says which fall."""
import os, subprocess, sys
C='apps/customer/'; F=C+'src/features/protocol/embedded-wallet/owner-transaction.ts'
N="if (is && !left()) void door.close(chainId, press).catch(() => null);"
M=int(os.environ['MACHINE']); s=open(F).read(); assert s.count(N)==1
if M%2: open(F,'w').write(s.replace(N,''))
name=['as it is','without the closing'][M%2]
seed,many=[('200111','1'),('200111','1'),('220000','1500'),('220000','1500'),('230000','1500'),('230000','1500'),('240000','1500'),('240000','1500')][M]
r=subprocess.run('npx vitest run src/features/protocol/embedded-wallet/owner-stories.test.ts',shell=True,cwd=C,capture_output=True,text=True,env={**os.environ,'NO_COLOR':'1','SEED':seed,'STORIES':many,**({} if many=='1' else {'SURVEY':'1'}),'SHRINK':'15'})
o=r.stdout+r.stderr
print('RESULT |',name,'|',seed,many,'|','green' if r.returncode==0 else 'RED',flush=True)
print(o[-12000:] if r.returncode else o[-1500:])
