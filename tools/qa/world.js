const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch({args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const p=await b.newPage({viewport:{width:640,height:400}});const errs=[];p.on('pageerror',e=>errs.push(e.message));
await p.goto('http://localhost:8766/index.html');await p.waitForFunction(()=>window.__game,null,{timeout:150000});await p.evaluate(()=>document.getElementById('go').click());await p.waitForTimeout(1500);
const bs=await p.evaluate(()=>{const g=__game,R=window.__propReport,m=R.moved.find(m=>m.kind==='bus_stop');g.quietNow();g.hour=10;document.getElementById('toast').style.display='none';const P=g.player,q=g.roadInfo(m.to[0],m.to[1]);P.x=m.to[0]+q.nx*6;P.y=m.to[1]+q.ny*6;g.cam.yaw=Math.atan2(-q.ny,-q.nx)+0.5;g.cam.free=99999;g.cam.dist=9;g.cam.pitch=0.3;return {m,d:+q.d.toFixed(2)};});
await p.waitForTimeout(1500);await p.screenshot({path:'w_busstop.png'});
// people and traffic over time
const samples=[];for(let i=0;i<10;i++){await p.waitForTimeout(3000);samples.push(await p.evaluate(()=>{const g=__game;let walk=0,inRoad=0;for(const n of g.npcs){if(!n.g.visible||n.state!=='walk')continue;walk++;if(g.roadInfo(n.x,n.y).d<-0.3)inRoad++;}let stuck=0,ai=0;for(const c of g.cars)if(c.ai){ai++;if((c.stuckT||0)>4)stuck++;}return {walk,inRoad,ai,stuck};}));}
console.log(JSON.stringify({bs,samples}));console.log('ERRS',JSON.stringify(errs));await b.close()})()
