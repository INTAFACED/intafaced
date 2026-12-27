T=services/svc-identity/src/fixture-truncate.testkit.ts B=services/svc-identity/src/kyc/provider-ref-bind.pg.test.ts
cp $T $RUNNER_TEMP/new-t; cp $B $RUNNER_TEMP/new-b
all() { (cd services/svc-identity && node_modules/.bin/vitest run --reporter=json --outputFile=$RUNNER_TEMP/$1.json > /dev/null 2>&1); }
for k in 0 1 2; do
  m=$((HOW * 3 + k))
  what=$(node mutants.mjs 36 $m)
  cp $RUNNER_TEMP/new-t $T; cp $RUNNER_TEMP/new-b $B; all new
  cp old-testkit.txt $T; cp old-bind.txt $B; all old
  cp $RUNNER_TEMP/new-t $T; cp $RUNNER_TEMP/new-b $B
  WHAT="$what" node -e '
    const fs=require("fs");const f=(n)=>{const r=JSON.parse(fs.readFileSync(process.env.RUNNER_TEMP+"/"+n+".json","utf8"));return {total:r.numTotalTests,bad:new Set(r.testResults.flatMap(t=>[...(t.status==="failed"&&!t.assertionResults.some(a=>a.status==="failed")?[t.name.split("/src/")[1]+" (file)"]:[]),...t.assertionResults.filter(a=>a.status==="failed").map(a=>t.name.split("/src/")[1]+" > "+a.title)]))}};
    const o=f("old"),n=f("new");const only=(a,b)=>[...a.bad].filter(x=>!b.bad.has(x)).join(" ; ").slice(0,600);
    console.log("LAB "+process.env.WHAT+" | tests "+o.total+"/"+n.total+" | old "+o.bad.size+" new "+n.bad.size+(only(o,n)?" | only old: "+only(o,n):"")+(only(n,o)?" | only new: "+only(n,o):""))'
  git checkout -q -- services/svc-identity
done
