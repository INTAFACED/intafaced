cd services/svc-identity
export LAB_OUT=$RUNNER_TEMP/lab.txt
: > "$LAB_OUT"
node_modules/.bin/vitest run --shard=1/3 2>&1 | tee $RUNNER_TEMP/v.log | tail -8; grep -E '^ FAIL|Error:' $RUNNER_TEMP/v.log | sort | uniq -c | sort -rn | cut -c1-300 | head -60 | sed 's/^/LAB /'
node -e '
const l=require("fs").readFileSync(process.env.LAB_OUT,"utf8").trim().split("\n").map(x=>x.split("\t"));
const s={};for(const [k,ms] of l){(s[k]??=[]).push(+ms)}
for(const [k,a] of Object.entries(s)){a.sort((x,y)=>x-y);console.log("LAB",k,"n",a.length,"sum",Math.round(a.reduce((x,y)=>x+y,0)),"mid",a[a.length>>1].toFixed(1),"max",a.at(-1).toFixed(1))}'
