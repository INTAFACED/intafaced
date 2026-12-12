
import { chromium } from '@playwright/test';
import { prepareDemoPage, startDemoNode, connectDemoWallet } from './tests/demo-world/page.mjs';
import { DEMO_NOW, demoAnswer } from './tests/demo-world/index.mjs';
const [,, scenario='funded', out='/tmp/pics15398', port='5198', ...steps] = process.argv;
const at=(m)=>new Date(DEMO_NOW-m*60000).toISOString();
const PX={ 'BTC-USDC':['46922.10','46925.00','46000'], 'ETH-USDC':['1451.20','1451.25','1470.5'], 'SOL-USDC':['98.70','98.72','93.46'], 'PURR-USDC':['4.5342','4.5795','4.48'] };
const have= scenario==='new'?{USDC:'0'}:{USDC:'5007.65',BTC:'0.042',ETH:'1.25',SOL:'12',PURR:'1200'};
const asOf=(value)=>({venueId:'hyperliquid-testnet',value,asOf:at(0),reportedAt:at(0),test:true});
const order=(o)=>({venueOrderId:o.id,venueClientOrderId:'0x'+o.id.padStart(32,'0'),symbol:o.s,side:o.side,type:o.type??'limit',timeInForce:o.tif??'GTC',price:o.p,amount:o.a,filled:o.f??'0',remaining:'0',averagePrice:null,status:o.st,locked:o.lock??'0',lockedAsset:'USDC',reduceOnly:false});
const ORD= scenario==='trading'?[ {placedAt:at(10),order:order({id:'a1',s:'BTC-USDC',side:'buy',tif:'IOC',p:'47157.6',a:'0.010645',f:'0.010645',st:'filled'})},{placedAt:at(340),order:order({id:'a2',s:'BTC-USDC',side:'buy',p:'45800',a:'0.008',st:'open',lock:'366.4'})},{placedAt:at(3000),order:order({id:'a3',s:'SOL-USDC',side:'sell',tif:'IOC',p:'98',a:'12',f:'12',st:'filled'})},{placedAt:at(4500),order:order({id:'a4',s:'ETH-USDC',side:'sell',p:'1520',a:'0.5',st:'canceled'})}] : scenario==='funded'?[{placedAt:at(3000),order:order({id:'a5',s:'BTC-USDC',side:'buy',tif:'IOC',p:'47000',a:'0.005',f:'0.005',st:'filled'})}]:[];
const conv=(o)=>({actionKey:o.k,kind:o.kind??'instant',quoteId:'q'+o.k,market:o.m,side:o.side,from:o.from,to:o.to,venueClientOrderId:'0x'+o.k.padStart(32,'0'),limitPrice:o.lp??'1500',state:o.st??'filled',paid:{asset:o.from,amount:o.paid},received:{asset:o.to,amount:o.got},venueFee:{asset:o.to,amount:'0.0007'},builderFee:null,fills:o.st==='resting'?0:1,filledAt:o.st==='resting'?null:o.at,acceptedAt:o.at});
const CONV= scenario==='trading'?[conv({k:'c1',m:'ETH-USDC',side:'buy',from:'USDC',to:'ETH',paid:'1000',got:'0.689',at:at(1400)}),conv({k:'c2',m:'BTC-USDC',side:'sell',from:'BTC',to:'USDC',paid:'0.02',got:'921.4',at:at(7000)}),conv({k:'c3',m:'ETH-USDC',side:'buy',from:'USDC',to:'ETH',paid:'0',got:'0',at:at(500),st:'resting',kind:'limit',lp:'1400'})]:[];
const OPEN=[...ORD.filter(o=>o.order.status==='open').map(o=>o.order), ...(scenario==='trading'?[{...order({id:'c3',s:'ETH-USDC',side:'buy',p:'1400',a:'0.357',st:'open',lock:'500'})}]:[])];
if (scenario==='trading') OPEN.find(o=>o.symbol==='ETH-USDC').venueClientOrderId='0x'+'c3'.padStart(32,'0');
const lot={ 'BTC-USDC':'0.00001','ETH-USDC':'0.0001','SOL-USDC':'0.001','PURR-USDC':'1'};
const json=(route,j,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(j)});
const node=await startDemoNode();
const browser=await chromium.launch();
const misses=new Set(), errs=new Set();
for (const size of [{w:390,h:844},{w:1440,h:900}]) {
  const ctx=await browser.newContext({viewport:{width:size.w,height:size.h},colorScheme:'dark',timezoneId:'Asia/Makassar',deviceScaleFactor:1, reducedMotion:'reduce'});
  const page=await ctx.newPage();
  page.on('pageerror',e=>errs.add(String(e).slice(0,400))); page.on('console',m=>{ if(m.type()==='error') errs.add(m.text().slice(0,300)); });
  await prepareDemoPage(page,{signedIn:true,node:node.url,refusal:{code:'look_gate.no_services',message:'x'},onUnanswered:(x)=>misses.add(x)});
  // The box's own network changes (other work's containers) abort page loads in Chromium: load again when one did.
  let dropped=0; page.on('requestfailed',q=>{ if(/ERR_NETWORK_CHANGED/.test(q.failure()?.errorText??'')) dropped++; });
  const goto=page.goto.bind(page);
  page.goto=async(url,o)=>{ for(let i=1;;i++){ dropped=0; let r,err; try { r=await goto(url,o); await page.waitForLoadState('networkidle',{timeout:10000}).catch(()=>{}); } catch(e){ err=e; } if(!dropped&&!err) return r; if(i===8){ if(err) throw err; return r; } console.log('RELOAD',size.w,url,'dropped',dropped,err?String(err).slice(0,120):''); await new Promise(f=>setTimeout(f,2000)); } };
  const R=async(p,f)=>page.route(u=>u.pathname==='/api/v1/venue/'+p,f);
  await R('convert/pairs',r=>json(r,{venueId:'hyperliquid-testnet',test:true,paused:false,assets:['BTC','ETH','PURR','SOL','USDC'],restricted:[],cash:[],cashReason:null,pairs:Object.keys(PX).map(s=>({symbol:s,base:s.split('-')[0],quote:'USDC',maxPerConvert:s==='PURR-USDC'?null:{asset:'USDC',amount:'25000'},minOrderNotional:'10',lotSize:lot[s],tickSize:'0.01'}))}));
  await R('best-prices',r=>{const s=new URL(r.request().url()).searchParams.get('symbol');const [bid,ask]=PX[s]??['1','1'];return json(r,{...asOf({symbol:s,bid,ask}),slippageCapBps:{known:true,value:'50'},spreadLimitBps:{known:false}})});
  await R('balances',r=>json(r,asOf([...Object.entries(have).map(([asset,free])=>({asset,free,locked:asset==='USDC'&&scenario==='trading'?'866.4':'0',total:free})),...(scenario==='perps'?[{asset:'USDC-PERP',free:'900',locked:'0',total:'900'}]:[])])));
  if(scenario==='perps') have.USDC='0';
  await R('account-mode',r=>json(r,asOf({mode:'standard',spot:null,perps:null,actions:null})));
  await R('orders/open',r=>json(r,asOf(OPEN)));
  await R('orders/history',r=>json(r,{venueId:'hyperliquid-testnet',venueName:'TEST venue',orders:ORD,next:null,asOf:at(0)}));
  await R('status',r=>json(r,{...demoAnswer(r.request().url(),'GET',null,{signedIn:true}).json,cancelsPerAction:20}));
  await R('convert/history',r=>json(r,{conversions:CONV,asOf:at(0)}));
  await R('builder-fee-approval',r=>json(r,asOf({approved:true})));
  await page.route(u=>u.pathname==='/api/v1/venue/tickers',async r=>{const base=demoAnswer(r.request().url(),'GET',null,{signedIn:true}).json;json(r,{...base,value:Object.fromEntries(Object.entries(PX).map(([s,[b,a,o]])=>[s,{symbol:s,last:b,high:a,low:b,baseVolume:'1',quoteVolume:'1',bid:b,ask:a,spread:'0.1',open:o,change:String((b-o).toFixed(4)),changePct:String(((b-o)/o).toFixed(6))}]))})});
  let n=0;
  await R('convert/quote',r=>{const b=JSON.parse(r.request().postData());const buy=b.from==='USDC';const s=(buy?b.to:b.from)+'-USDC';const p=Number(PX[s][buy?1:0]);const lim=(p*(buy?1.005:0.995)).toFixed(2);const size=buy?(b.amount/lim).toFixed(6):b.amount;const gross=size*p;
   json(r,{quoteId:'cq'+(++n),venueId:'hyperliquid-testnet',test:true,owner:b.owner,market:s,side:buy?'buy':'sell',from:b.from,to:b.to,spend:b.amount,size,maxCost:(size*lim).toFixed(6),bestPrice:{price:String(p),asOf:at(0)},limitPrice:lim,slippageBps:50,builderFee:buy?{kind:'none',reason:'buy'}:{kind:'quote_asset',bps:'2',amount:{known:true,value:(gross*0.0002).toFixed(6)}},venueFee:{known:true,asset:buy?b.to:'USDC',amount:buy?(size*0.0007).toFixed(8):(gross*0.0007).toFixed(6)},fill:{known:true,amount:size,averagePrice:String(p)},held:false,freshUntil:new Date(DEMO_NOW+ (process.env.STALE?-1000:15000)).toISOString(),createdAt:at(0),cashLeg:null});});
  
  const shot=async(name,full=false)=>{ await page.waitForTimeout(350); await page.screenshot({path:out+'/'+scenario+'-'+name+'-'+size.w+'.png',fullPage:full}); };
  const state={conversions:CONV,byClientId:null};
  await R('orders/by-client-id',r=>json(r,asOf(state.byClientId)));
  const run=(await import(process.env.FLOW)).default;
  try { await run({scenario,state,page,shot,size,port,connect:()=>connectDemoWallet(page,{signedIn:true}),conv,at}); } catch(e){ console.log('FLOW FAIL',size.w,String(e).slice(0,900)); await shot('fail'); }
  await ctx.close();
}
console.log(JSON.stringify({misses:[...misses],errs:[...errs]},null,1));
await browser.close(); await node.close(); process.exit(0);
