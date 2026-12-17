const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch({args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const p=await b.newPage({viewport:{width:800,height:450}});const errs=[];p.on('pageerror',e=>errs.push(e.message+' '+(e.stack||'').split('\n').slice(1,2).join('')));
await p.goto('http://localhost:8766/index.html?town=ky');await p.waitForFunction(()=>window.__game,null,{timeout:240000});await p.evaluate(()=>document.getElementById('go').click());await p.waitForTimeout(3000);
// autopilot to the Paz station
const s0=await p.evaluate(()=>{const g=__game,P=g.player,c=g.myCar;g.quietNow();g.hour=12;P.car=c;P.jack=null;const q=g.W.places.find(q=>q.name==='פז');g.setWaypoint(q.x,q.y,'פז');return {d:Math.round(Math.hypot(q.x-c.x,q.y-c.y)),car:[c.x,c.y]}});
await p.waitForTimeout(1500);await p.keyboard.press('KeyN');
const log=[];for(let i=0;i<36;i++){await p.waitForTimeout(8000);log.push(await p.evaluate(()=>{const g=__game,c=g.myCar,q=g.W.places.find(q=>q.name==='פז');const P=g.AP.path;let rem=0;if(P)for(let i=1;i<P.length;i++)rem+=Math.hypot(P[i][0]-P[i-1][0],P[i][1]-P[i-1][1]);return [Math.round(rem),+c.v.toFixed(1),c.auto?1:0,g.AP.why||'',g.AP.rev>0?'R':'']}));if(i===3)await p.screenshot({path:'k3_auto.png'});}
const st=await p.evaluate(()=>{const g=__game;let near=0,walk=0;for(const n of g.npcs){if(n.g.visible){walk++;if(Math.hypot(n.x-g.player.x,n.y-g.player.y)<200)near++;}}return {cars:g.cars.length,ai:g.cars.filter(c=>c.ai).length,aiNear:g.cars.filter(c=>c.ai&&Math.hypot(c.x-g.player.x,c.y-g.player.y)<360).length,npcVisible:walk,npcNear:near,headFix:g.myCar.headFix}});
console.log(JSON.stringify({s0,log,st}));console.log('ERRS',JSON.stringify(errs.slice(0,5)));await p.screenshot({path:'k3_end.png'});await b.close()})()
