const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch({args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const p=await b.newPage({viewport:{width:640,height:400}});p.on('pageerror',e=>console.log('PAGEERR',e.message,(e.stack||'').split('\n').slice(0,3).join(' | ')));
await p.goto('http://localhost:8766/index.html');await p.waitForFunction(()=>window.__game,null,{timeout:150000});await p.evaluate(()=>document.getElementById('go').click());await p.waitForTimeout(1500);
await p.evaluate(()=>{const g=__game,P=g.player,c=g.myCar;g.quietNow();
  for(const B of g.W.buildings){if(B.area<120)continue;let cx=0,cy=0;for(const q of B.poly){cx+=q[0]/B.poly.length;cy+=q[1]/B.poly.length;}if(Math.abs(cx)>250||Math.abs(cy)>250)continue;let rad=0;for(const q of B.poly)rad=Math.max(rad,Math.hypot(q[0]-cx,q[1]-cy));
    for(let a=0;a<6.28;a+=0.5){const sx=cx+Math.cos(a)*(rad+10),sy=cy+Math.sin(a)*(rad+10);let ok=g.spotFree(sx,sy,1.6);for(let d=1;d<8&&ok;d++)ok=g.spotFree(sx-Math.cos(a)*d,sy-Math.sin(a)*d,1.2);if(!ok)continue;
      c.x=sx;c.y=sy;c.heading=a+Math.PI;c.mv=c.heading;g.setVehicle(c,'sport',0xb53a3a);c.x=sx;c.y=sy;c.heading=a+Math.PI;c.mv=c.heading;c.v=26;P.car=c;P.jack=null;g.cam.free=0;window.__S=[cx,cy,rad];return;}}});
await p.keyboard.down('KeyW');const log=[];for(let i=0;i<16;i++){await p.waitForTimeout(350);if(i===8)await p.keyboard.up('KeyW');log.push(await p.evaluate(()=>{const c=__game.player.car;const P=__game.player;return [c?+c.v.toFixed(1):'off',+(__game.myCar.lean||0).toFixed(2),+__game.myCar.g.rotation.x.toFixed(2),!!P.car,+P.hp.toFixed(0),__game.spotFree(P.x,P.y,0.3),P.dead>0]}));}
console.log(JSON.stringify(await p.evaluate(()=>window.__S)),JSON.stringify(log));await p.evaluate(()=>{const g=__game,c=g.myCar;g.cam.yaw=c.heading+2.4;g.cam.free=9999;g.cam.dist=5;g.cam.pitch=1.0;});await p.waitForTimeout(1500);await p.screenshot({path:'bikecrash2.png'});await b.close()})()
