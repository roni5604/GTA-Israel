// QA: for each vehicle type, put the player's car as that type, enter, drive, turn, brake, exit; screenshots of each stage
const {chromium}=require('playwright');const TYPES=(process.argv[2]||'sedan').split(',');const NIGHT=process.argv[3]==='n';
(async()=>{const b=await chromium.launch({args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const p=await b.newPage({viewport:{width:640,height:400}});const errs=[];p.on('pageerror',e=>errs.push(e.message+' '+(e.stack||'').split('\n')[1]));
await p.goto('http://localhost:8766/index.html');await p.waitForFunction(()=>window.__game,null,{timeout:150000});await p.evaluate(()=>document.getElementById('go').click());await p.waitForTimeout(1500);
const res={};
for(const T of TYPES){
  await p.evaluate(([T,N])=>{const g=__game,P=g.player,c=g.myCar;g.quietNow();g.hour=N?22:12;g.setVehicle(c,T,T==="taxi"?0xf2f2f2:0x2f6db5);const ch=Math.cos(c.heading),sh=Math.sin(c.heading);P.x=c.x-sh*2.6+ch*0.5;P.y=c.y+ch*2.6+sh*0.5;g.cam.yaw=c.heading-1.2;g.cam.pitch=0.18;g.cam.free=999;g.cam.dist=5.5;},[T,NIGHT]);
  await p.waitForTimeout(600);await p.keyboard.press('KeyE');const seq=[];
  for(let i=0;i<40;i++){await p.waitForTimeout(250);const s=await p.evaluate(()=>{const P=__game.player;return (P.jack&&P.jack.ph)||(P.car?'car':'foot')});if(seq[seq.length-1]!==s){seq.push(s);await p.screenshot({path:`q_${T}_${seq.length}_${s}.png`});}if(s==='car')break;}
  await p.evaluate(()=>{__game.cam.free=0});
  await p.keyboard.down('KeyW');await p.waitForTimeout(3000);await p.keyboard.down('KeyA');await p.waitForTimeout(1200);const turn=await p.evaluate(()=>{const c=__game.player.car;return c&&{v:+c.v.toFixed(1),lean:+c.lean.toFixed(2),steer:+c.steer.toFixed(2)}});
  await p.screenshot({path:`q_${T}_turn.png`});await p.keyboard.up('KeyA');await p.keyboard.up('KeyW');await p.keyboard.down('KeyS');await p.waitForTimeout(700);await p.screenshot({path:`q_${T}_brake.png`});await p.waitForTimeout(2500);await p.keyboard.up('KeyS');
  await p.waitForTimeout(800);await p.evaluate(()=>{const c=__game.player.car;if(c)c.v=0;__game.cam.yaw=c?c.heading-1.2:0;__game.cam.free=999});await p.keyboard.press('KeyE');const out=[];
  for(let i=0;i<30;i++){await p.waitForTimeout(250);const s=await p.evaluate(()=>{const P=__game.player;return (P.jack&&P.jack.ph)||(P.car?'car':'foot')});if(out[out.length-1]!==s){out.push(s);await p.screenshot({path:`q_${T}_x${out.length}_${s}.png`});}if(s==='foot')break;}
  res[T]={seq,turn,out};
}
console.log(JSON.stringify(res));console.log('ERRS',JSON.stringify(errs));await b.close()})()
