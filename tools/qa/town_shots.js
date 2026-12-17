const {chromium}=require('playwright');const town=process.argv[2]||'ky';const shots=JSON.parse(process.argv[3]);
(async()=>{const b=await chromium.launch({args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const p=await b.newPage({viewport:{width:960,height:540}});p.on('pageerror',e=>console.log('ERR',e.message,(e.stack||'').split('\n').slice(1,3).join(' | ')));
await p.goto('http://localhost:8766/index.html?town='+town);await p.waitForFunction(()=>window.__game,null,{timeout:240000});await p.evaluate(()=>document.getElementById('go').click());await p.waitForTimeout(2500);
await p.evaluate(()=>{document.querySelectorAll('.hud,#toast,#hint,#mini,#touch').forEach(e=>e.style.display='none');__game.quietNow();});
for(const s of shots){await p.evaluate(s=>{const g=__game,P=g.player;g.hour=s.hour||12;if(s.x!=null){P.x=s.x;P.y=s.y;}if(s.place){const q=g.W.places.find(q=>(q.name+q.en).indexOf(s.place)>=0);P.x=q.x+(s.dx||0);P.y=q.y+(s.dy||0);}P.z=g.H(P.x,P.y)+0.14;g.cam.yaw=s.yaw||0;g.cam.pitch=s.pitch==null?0.35:s.pitch;g.cam.dist=s.dist||12;g.cam.free=99999;},s);await p.waitForTimeout(s.wait||2500);await p.screenshot({path:`k2_${s.n}.png`});}
await b.close()})()
