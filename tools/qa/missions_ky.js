const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch({args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const p=await b.newPage({viewport:{width:800,height:450}});const errs=[];p.on('pageerror',e=>errs.push(e.message+' '+(e.stack||'').split('\n').slice(1,2).join('')));p.on('console',m=>{if(m.type()==='error'&&!/GPU stall|Failed to load resource/.test(m.text()))errs.push('CON '+m.text().slice(0,200))});
const t0=Date.now();await p.goto('http://localhost:8766/index.html?town=ky');await p.waitForFunction(()=>window.__game,null,{timeout:240000});const load=Date.now()-t0;await p.evaluate(()=>document.getElementById('go').click());await p.waitForTimeout(3000);
const R={load};
R.mis=await p.evaluate(()=>{const g=__game;return {list:Array.from(document.querySelectorAll('#misList [data-m],#misList button')).length, shops:g.SHOPS.map(s=>s.type+':'+s.name).join(' | ')}});
// bus mission
R.bus=await p.evaluate(async()=>{const g=__game;g.quietNow();try{g.startMission('bus');await new Promise(r=>setTimeout(r,2500));const m=g.mis;if(!m)return 'no mission';const P=g.player;P.x=m.tx+3;P.y=m.ty;await new Promise(r=>setTimeout(r,6000));g.quietNow();await new Promise(r=>setTimeout(r,5000));const m2=g.mis;return m2?{stage:m2.stage,line:m2.line,bus:!!m2.bus,stops:m2.stops&&m2.stops.length}:'ended'}catch(e){return 'err '+e.message}});
await p.screenshot({path:'k6_bus.png'});
R.busEnd=await p.evaluate(async()=>{const g=__game;g.endMission('cancel');await new Promise(r=>setTimeout(r,800));return !g.mis});
R.dog=await p.evaluate(async()=>{const g=__game;g.quietNow();try{g.startMission('dog');await new Promise(r=>setTimeout(r,2500));const m=g.mis;if(!m)return 'no mission';const P=g.player;P.x=m.tx+2;P.y=m.ty;await new Promise(r=>setTimeout(r,6000));g.quietNow();await new Promise(r=>setTimeout(r,5000));const m2=g.mis;if(!m2)return 'ended';const st1={stage:m2.stage,line:m2.line,dog:m2.dog&&[Math.round(m2.dog.x),Math.round(m2.dog.y)]};if(m2.dog){P.x=m2.dog.x+2;P.y=m2.dog.y;}await new Promise(r=>setTimeout(r,4000));return {st1,after:{stage:g.mis&&g.mis.stage,line:g.mis&&g.mis.line}}}catch(e){return 'err '+e.message}});
await p.screenshot({path:'k6_dog.png'});
await p.evaluate(()=>__game.endMission('cancel'));
R.bread=await p.evaluate(async()=>{const g=__game;g.quietNow();try{g.startMission('bread');await new Promise(r=>setTimeout(r,3500));return g.mis?{stage:g.mis.stage,line:g.mis.line}:'none'}catch(e){return 'err '+e.message}});
console.log(JSON.stringify(R));console.log('ERRS',JSON.stringify(errs.slice(0,6)));await b.close()})()
