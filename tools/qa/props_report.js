const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch({args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const p=await b.newPage({viewport:{width:640,height:400}});const errs=[];p.on('pageerror',e=>errs.push(e.message));p.on('console',m=>{if(m.text().startsWith('[props]'))console.log(m.text())});
await p.goto('http://localhost:8766/index.html');await p.waitForFunction(()=>window.__game,null,{timeout:150000});
const r=await p.evaluate(()=>{const R=window.__propReport;return {inRoad:R.inRoad.slice(0,20),n:R.inRoad.length,parked:R.parkedInLane.length,moved:R.moved.filter(m=>m.kind==='bus_stop').length,movedAll:R.moved.length}});
console.log(JSON.stringify(r));console.log('ERRS',JSON.stringify(errs));await b.close()})()
