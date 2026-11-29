const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch({args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const p=await b.newPage({viewport:{width:640,height:400}});
await p.goto('http://localhost:8766/index.html');await p.waitForFunction(()=>window.__game,null,{timeout:150000});await p.evaluate(()=>document.getElementById('go').click());await p.waitForTimeout(1500);
await p.evaluate(()=>{const g=__game,P=g.player,c=g.myCar;g.quietNow();
  for(const B of g.W.buildings){if(B.area<120)continue;let cx=0,cy=0;for(const q of B.poly){cx+=q[0]/B.poly.length;cy+=q[1]/B.poly.length;}if(Math.abs(cx)>250||Math.abs(cy)>250)continue;let rad=0;for(const q of B.poly)rad=Math.max(rad,Math.hypot(q[0]-cx,q[1]-cy));
    for(let a=0;a<6.28;a+=0.5){const sx=cx+Math.cos(a)*(rad+10),sy=cy+Math.sin(a)*(rad+10);let ok=g.spotFree(sx,sy,1.6);for(let d=1;d<8&&ok;d++)ok=g.spotFree(sx-Math.cos(a)*d,sy-Math.sin(a)*d,1.2);if(!ok)continue;
      c.x=sx;c.y=sy;c.heading=a+Math.PI;c.mv=c.heading;c.v=15;P.car=c;P.jack=null;g.cam.free=0;window.__S=[cx,cy,rad];return;}}});
await p.keyboard.down('KeyW');const log=[];for(let i=0;i<16;i++){await p.waitForTimeout(350);if(i===8)await p.keyboard.up('KeyW');log.push(await p.evaluate(()=>{const c=__game.player.car;return [+c.v.toFixed(1),+c.x.toFixed(2),+c.y.toFixed(2)]}));}
console.log(JSON.stringify(await p.evaluate(()=>window.__S)),JSON.stringify(log));await p.screenshot({path:'bld2.png'});await b.close()})()
