// compare.mjs <fromISO> <minutes> [coins,comma]  the record's 30-second candles, joined to minutes, against the exchange's own minutes
const [from,mins,list]=process.argv.slice(2);const F=Math.floor(Date.parse(from)/60000)*60000,T=F+Number(mins)*60000;const U='http://127.0.0.1:17560/past/';
const get=async p=>{for(let i=0;i<8;i++){const r=await fetch(U+p);if(r.ok)return r.json();if(r.status!==503)throw Error(p+' '+r.status+' '+await r.text());await new Promise(r=>setTimeout(r,2000))}throw Error(p+' busy')};
const big=s=>{const[a,b='']=s.split('.');return BigInt(a+b.padEnd(18,'0'))};
const coins=list?list.split(','):['BTC','ETH','SOL','HYPE','XRP','DOGE','kPEPE','CRV','LINK','AAVE','xyz:TSLA','xyz:GOLD'];
let sum={same:0,diff:0,gap:0,bad:0};
await Promise.all([0,1,2].map(async w=>{for(let i=w;i<coins.length;i+=3){const c=coins[i],q='coin='+encodeURIComponent(c)+`&from=${F}&to=${T}`;try{
 const [ex,a,b]=await Promise.all([get('candles?interval=1m&'+q),get('seconds?seconds=30&'+q),get('seconds?seconds=30&prices=1&'+q)]);
 const m=new Map();for(const k of a.candles){const t=Math.floor(k.openMs/60000)*60000;const x=m.get(t);const r={o:big(k.open),h:big(k.high),l:big(k.low),c:big(k.close),v:big(k.volume)};
  if(!x)m.set(t,r);else{x.h=r.h>x.h?r.h:x.h;x.l=r.l<x.l?r.l:x.l;x.c=r.c;x.v+=r.v}}
 const prices=b.candles.every(k=>k.prices.reduce((s,p)=>s+big(p.bought)+big(p.sold),0n)===big(k.volume));
 let s={same:0,diff:0,gap:0,quiet:0};const out=[];
 for(const[t,o,h,l,cl,v]of ex.rows){const g=a.gaps.some(([x,y])=>x<t+60000&&y>t);if(g){s.gap++;continue}const r=m.get(t);
  if(!r){if(big(v)===0n)s.quiet++;else{s.diff++;out.push([new Date(t).toISOString().slice(11,16),'missing',v])}continue}
  const bad=['o','h','l','c','v'].filter((k,i)=>r[k]!==big([o,h,l,cl,v][i]));if(bad.length){s.diff++;out.push([new Date(t).toISOString().slice(11,16),bad.join(''),...bad.map(k=>Number(r[k]-big({o,h,l,c:cl,v}[k]))/1e18)])}else s.same++}
 console.log(c,JSON.stringify(s),'rows',ex.rows.length,'by price adds up',prices,'gaps s',a.gaps.map(([x,y])=>new Date(x).toISOString().slice(11,19)+'+'+((y-x)/1000).toFixed(1)).join(' '),out.length?JSON.stringify(out.slice(0,6)):'');
 sum.same+=s.same+s.quiet;sum.diff+=s.diff;sum.gap+=s.gap;if(!prices)sum.bad++}catch(e){console.log(c,String(e))}}}));
console.log('ALL',JSON.stringify(sum));
