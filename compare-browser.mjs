import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { resolve, extname } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
const root = resolve('apps/customer/dist');
const sizes = [{viewport:{width:1440,height:900}}, {viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:3}];
const types = {'.js':'text/javascript','.html':'text/html','.woff2':'font/woff2','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp'};
const contents = new Map();
async function visit(browser,i) {
 const ctx = await browser.newContext({...sizes[i],serviceWorkers:'block'});
 await ctx.route('**/*', async route=>{
   const url = new URL(route.request().url());
   const filename = resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));
   if(url.host!=='bench.invalid'||!filename.startsWith(root+'/')||!types[extname(filename)]||!fs.existsSync(filename)) return route.abort();
   if(!contents.has(filename)) contents.set(filename,fs.readFileSync(filename));
   return route.fulfill({contentType:types[extname(filename)],body:contents.get(filename)});
 });
 const p=await ctx.newPage();
 await p.goto('https://bench.invalid/',{waitUntil:'domcontentloaded'});
 await p.evaluate(i=>localStorage.setItem('sample-screen',String(i)),i);
 return {p,ctx};
}
const browsers = [await chromium.launch()];
if(process.argv[2]==='separate') browsers.push(await chromium.launch());
try {
 const a=await visit(browsers[0],0);
 const b=await visit(browsers.at(-1),1);
 await wait(2300);
 let i=0;
 for(const {p} of [a,b]){
   const [label,text,width] = await p.evaluate(()=>[localStorage.getItem('sample-screen'),document.body.innerText.length,innerWidth]);
   assert.equal(label,String(i));
   assert.equal(width,sizes[i].viewport.width);
   assert(text>0);
   await p.screenshot();
   console.log('PAGE',i++,width,text);
 }
 console.log('READY');
 await new Promise(done=>process.stdin.once('data',done));
 await b.ctx.close();
 assert.equal(await a.p.evaluate(()=>localStorage.getItem('sample-screen')),'0');
 await a.ctx.close();
} finally {await Promise.all(browsers.map(b=>b.close()))}
