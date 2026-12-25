from pathlib import Path
import os, subprocess
base=Path.cwd()
dest=Path(os.environ['RUNNER_TEMP'])/'other'
def git(*args,root=base):
    return subprocess.check_output(['git',*args],cwd=root)
def apply():
    subprocess.run(['node','--input-type=module','-e',"""import {ensureGitWorktreePerf} from './tooling/t3/setup-worktree.mjs';console.log('APPLY',ensureGitWorktreePerf(process.cwd()))"""],cwd=dest,check=True)
git('worktree','add','-q','--detach',str(dest),'HEAD')
def entries():
    return [git('grep','-n','-I',key,'--','apps/customer/src',root=dest) for key in ('market','listing','price')]
before=entries()
apply()
assert git('config','--local','--get','grep.threads')==b'1\n'
assert entries()==before
apply()
for val in ['0','4']:
    git('config','--local','grep.threads',val)
    apply()
    assert git('config','--get','grep.threads',root=dest).strip()==val.encode()
    assert entries()==before
print('ALL_MATCH',list(map(len,before)),'for unset, explicit auto, explicit 4 and repeated setup')

