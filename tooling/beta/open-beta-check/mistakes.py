import subprocess,sys,re
H='tooling/beta/beta-host.mjs'; T='tooling/beta/beta-round.test.mjs'; L='tooling/scripts/local-test-stack.mjs'; B='tooling/scripts/build-beside.test.mjs'
src=open(H).read()
M=[
 ('none',None,None),
 ('old version called up without looking',"serving() && (await stillServes())) {","serving()) {"),
 ('never stays on the old version',"if (ended.state !== 'up' && serving()","if (false && serving()"),
 ('launches a version that did not build',"if (built !== 0 && built !== 2) return","if (false) return"),
 ('way back always stops the old stack',"    if (!serving()) {\n      updating(moving, next, good);","    if (true) {\n      updating(moving, next, good);"),
 ('half-built files taken for built',"prev.sha !== head || halfBuilt","prev.sha !== head"),
 ('no way back after a cut-off update',"  if (head !== good) {","  if (moves && head === target) {"),
 ('closes before the build',"    if (serving()) {\n      // Exit 2","    goingLive(sha);\n    if (true) {\n      // Exit 2"),
 ('open during the switch',"    goingLive(sha);\n    await settle();","    await settle();"),
 ('serves on after its chain was replaced',"(moves ? !held && !chain.fresh : !whole)","(moves ? !held : !whole)"),
 ('a version that broke testers serves on',"(moves ? !held && !chain.fresh : !whole)","(moves ? !chain.fresh : !whole)"),
 ('builds without --beside',"[stackCli, 'build', '--beside']","[stackCli, 'build']"),
 ('refuses the good version',"refused = { sha: next,","refused = { sha: good,"),
 ('new settings on the old stack',"    await settle();\n",""),
 ('build note kept after the swap',"JSON.stringify({ ...note, head: null }, null, 2)","JSON.stringify(note, null, 2)"),
 ('hand-over closes the beta',"const moves = step === 'update' || resumed || (prev.state === 'up' && (prev.sha !== head || halfBuilt));","const moves = step === 'update' || resumed;"),
 ('tested build not told to the build beside',"[stackCli, 'build', '--beside'], { cwd: paths.checkout, env: buildEnv }","[stackCli, 'build', '--beside'], { cwd: paths.checkout, env }"),
 ('known bad version tried again',"const known = !held && good && refused?.sha === head;","const known = false;"),
 ('failed version marked good',"if (status.state === 'up') good = status.sha;","good = status.sha;"),
]
N=[
 ('none',None,None),
 ('a build that broke off counts as built','  if (!fs.existsSync(P.buildStamp)) return;\n  const stamp = readJson(P.buildStamp);\n  // The services','  return;\n  const stamp = readJson(P.buildStamp);\n  // The services'),
 ('refuses beside a running stack',"if (running.length && !flags.includes('--beside'))","if (running.length)"),
 ('Customer app first',"  const rebuild = flags.includes('--rebuild');\n  if (!flags.includes('--no-admin')","  const rebuild = flags.includes('--rebuild');\n  ensureBuilt(rebuild, { admin: false });\n  if (!flags.includes('--no-admin')"),
 ('a full disk is found after the beta closed',"  if (flags.includes('--beside')) refuseFullDisk();\n",""),
 ('the services stay on the old build',"backendBuild: backendChanged || settingsMoved ? newBuildId() : stamp.backendBuild","backendBuild: stamp.backendBuild"),
 ('the Customer page is built in the folder that serves',"  const next = `${dist}-next`;","  const next = dist;"),
]
def go(F,T,M):
    src=open(F).read(); base=None
    for name,x,y in M:
        if x is not None:
            if src.count(x)!=1 or x==y:
                if x!=y: print('??',name,src.count(x),flush=True)
                continue
            open(F,'w').write(src.replace(x,y))
        r=subprocess.run(['timeout','300','node','--test','--test-reporter=tap',T],capture_output=True,text=True)
        ran=len(re.findall(r'^(?:not )?ok \d+ - ',r.stdout,re.M))
        bad=set(re.findall(r'^not ok \d+ - (.*)',r.stdout,re.M))
        if base is None:
            base=bad; print('BASELINE exit',r.returncode,'ran',ran,'failed',len(base),sorted(base),flush=True)
            if not ran: raise SystemExit('no test was read')
            if base: print(r.stdout[-6000:],r.stderr[-1500:],flush=True)
            continue
        new=sorted(bad-base)
        print(('NOTICED ' if new or r.returncode else 'MISSED  ')+name,'| exit',r.returncode,'ran',ran,'|',[b[:80] for b in new][:3],flush=True)
    open(F,'w').write(src)
go(L,B,N)
go(H,T,M)
