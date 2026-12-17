const {chromium}=require('playwright');const TYPES=(process.argv[2]).split(',');
(async()=>{const b=await chromium.launch({args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const p=await b.newPage({viewport:{width:640,height:400}});const errs=[];p.on('pageerror',e=>errs.push(e.message));
await p.goto('http://localhost:8766/index.html?town=ky');await p.waitForFunction(()=>window.__game,null,{timeout:240000});await p.evaluate(()=>document.getElementById('go').click());await p.waitForTimeout(2500);
await p.evaluate(()=>{document.querySelectorAll('.hud,#toast,#hint,#mini').forEach(e=>e.style.display='none');});
const out={};
for(const T of TYPES){
  await p.evaluate(T=>{const g=__game,P=g.player,c=g.myCar;g.quietNow();g.hour=12;if(P.car){P.car=null;}P.jack=null;const n=g.nearestNode(g.DRIVE||[], 0,0);c.x=60;c.y=-40;const q=g.roadInfo(60,-40);c.x=q.qx;c.y=q.qy;c.heading=q.ang;c.headFix=undefined;c.seatN=0;g.setVehicle(c,T,0x2f6db5);c.headFix=undefined;c.seatN=0;const ch=Math.cos(c.heading),sh=Math.sin(c.heading);P.x=c.x-sh*2.6;P.y=c.y+ch*2.6;},T);
  await p.waitForTimeout(500);await p.keyboard.press('KeyE');const seq=[];
  for(let i=0;i<60;i++){await p.waitForTimeout(300);const s=await p.evaluate(()=>{const P=__game.player;return (P.jack&&P.jack.ph)||(P.car?'car':'foot')});if(seq[seq.length-1]!==s)seq.push(s);if(s==='car')break;}
  await p.evaluate(()=>{const g=__game,c=g.player.car||g.myCar;g.cam.yaw=c.heading-Math.PI/2+0.25;g.cam.pitch=0.1;g.cam.free=99999;g.cam.dist=3.4;});
  await p.waitForTimeout(2500);await p.screenshot({path:`s_${T}.png`});
  out[T]={seq:seq.join('>'),headFix:await p.evaluate(()=>__game.myCar.headFix)};
  await p.keyboard.press('KeyE');try{await p.waitForFunction(()=>!__game.player.jack&&!__game.player.car,null,{timeout:60000});}catch(e){out[T].exit='stuck'}
}
console.log(JSON.stringify(out));console.log('ERRS',JSON.stringify(errs.slice(0,4)));await b.close()})()
