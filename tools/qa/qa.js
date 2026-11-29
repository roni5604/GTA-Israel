// QA scenarios for the fixes round. usage: node qa.js <scenario> ; screenshots go to qa_<scenario>_*.png
const {chromium}=require('playwright');const SC=process.argv[2];
(async()=>{const b=await chromium.launch({args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const p=await b.newPage({viewport:{width:640,height:400}});const errs=[];p.on('pageerror',e=>errs.push(e.message+' '+(e.stack||'').split('\n')[1]));
await p.goto('http://localhost:8766/index.html');await p.waitForFunction(()=>window.__game,null,{timeout:150000});await p.evaluate(()=>document.getElementById('go').click());await p.waitForTimeout(1500);
await p.evaluate(()=>{const g=__game;g.quietNow();g.hour=12;document.getElementById('toast').style.display='none';
  // monitor: deepest penetration of the player into any vehicle box, every frame
  window.__pen=0;window.__mon=true;const tick=()=>{const P=g.player;if(!P.car&&!P.jack&&!P.pk){for(const c of g.cars){const o=g.carObb(c),dx=P.x-o.cx,dy=P.y-o.cy,lx=Math.abs(dx*o.ux+dy*o.uy),ly=Math.abs(-dx*o.uy+dy*o.ux);if(lx<o.hl+0.45&&ly<o.hw+0.45){const pen=Math.min(o.hl+0.45-lx,o.hw+0.45-ly);if(pen>window.__pen)window.__pen=pen;}}}if(window.__mon)requestAnimationFrame(tick);};tick();});
const R={};const shot=n=>p.screenshot({path:`qa_${SC}_${n}.png`});const ev=(f,a)=>p.evaluate(f,a);const wait=ms=>p.waitForTimeout(ms);
if(SC==='crawl'){
  await ev(()=>{const g=__game,P=g.player;P.x=g.STABLE.x+30;P.y=g.STABLE.y;P.heading=0;g.cam.yaw=Math.PI/2;g.cam.pitch=0.12;g.cam.dist=3.6;g.cam.free=9999;});
  await p.keyboard.press('KeyZ');await wait(2500);await shot('idle');
  await p.keyboard.down('KeyW');for(let i=0;i<4;i++){await wait(900);await ev(()=>{const g=__game;g.cam.yaw=Math.PI/2+g.player.heading;});await shot('move'+i);}await p.keyboard.up('KeyW');
  R.crawl=await ev(()=>({stance:__game.player.stance,ph:__game.player.crawlPh}));
  await p.keyboard.press('KeyZ');await wait(2000);await shot('stand');
}
if(SC==='carhit'){            // run into parked/moving vehicles from many angles; record the deepest penetration
  const res=[];
  for(let i=0;i<10;i++){const r=await ev(i=>{const g=__game,P=g.player,list=g.cars.filter(c=>c.g.visible&&c!==g.myCar);list.sort((a,b)=>Math.hypot(a.x-P.x,a.y-P.y)-Math.hypot(b.x-P.x,b.y-P.y));const c=g.cars.filter(c=>!c.ai)[i*7%g.cars.filter(c=>!c.ai).length];
    const ang=[0,Math.PI/2,Math.PI,-Math.PI/2,0.8,2.3,-0.8,-2.3,0.3,1.2][i]+c.heading,dd=c.L/2+3;P.x=c.x-Math.cos(ang)*dd;P.y=c.y-Math.sin(ang)*dd;P.heading=ang;g.cam.yaw=ang;g.cam.free=0;window.__pen=0;return c.type;},i);
    await p.keyboard.down('ShiftLeft');await p.keyboard.down('KeyW');await wait(2600);await p.keyboard.up('KeyW');await p.keyboard.up('ShiftLeft');res.push([r,await ev(()=>+window.__pen.toFixed(3))]);if(i<3)await shot('hit'+i);}
  // a moving traffic car comes at a standing player
  await ev(()=>{const g=__game,P=g.player,c=g.cars.find(c=>c.ai);P.x=c.x+Math.cos(c.heading)*6;P.y=c.y+Math.sin(c.heading)*6;window.__pen=0;});await wait(5000);res.push(['traffic',await ev(()=>+window.__pen.toFixed(3))]);
  R.carhit=res;
}
if(SC==='lamp'){            // roll a car into lamps at low, medium and high speed
  const res=[];
  for(const v of [3,8,15]){const r=await ev(v=>{const g=__game,P=g.player,c=g.myCar;let L=null;for(const A of g.OBST.values())for(const o of A)if(o.prop&&o.prop.kind==='lamp'&&!o.dead&&Math.hypot(o.cx-P.x,o.cy-P.y)<400&&g.spotFree(o.cx-20,o.cy,1.4)&&g.spotFree(o.cx-10,o.cy,1.4)&&g.spotFree(o.cx-5,o.cy,1.4)){L=o;break;}if(!L)return 'no lamp';
      c.heading=0;c.mv=0;c.x=L.cx-14;c.y=L.cy;c.v=v;c.auto=false;P.car=c;P.jack=null;window.__L=L;g.cam.yaw=0.6;g.cam.free=9999;g.cam.dist=10;return [L.cx,L.cy];},v);
    await p.keyboard.down('KeyW');await wait(300);await p.keyboard.up('KeyW');await ev(v=>{__game.player.car.v=v;},v);
    const t0=Date.now();let st=null;while(Date.now()-t0<9000){await wait(400);st=await ev(()=>{const c=__game.player.car,L=window.__L;return {dead:L.dead,v:+c.v.toFixed(1),dx:+(c.x-L.cx).toFixed(2)}});if(st.dead||st.dx>-1.5&&Math.abs(st.v)<0.5)break;}
    await wait(1500);await shot('v'+v);const fin=await ev(()=>{const c=__game.player.car,L=window.__L;return {dead:L.dead,v:+c.v.toFixed(1),dx:+(c.x-L.cx).toFixed(2)}});res.push({v,start:r,hit:st,end:fin});}
  // drive into a building at speed, then reverse out
  const bt=await ev(()=>{const g=__game,c=g.player.car;for(let k=0;k<400;k++){const x=c.x+(Math.random()-0.5)*300,y=c.y+(Math.random()-0.5)*300;if(!g.spotFree(x,y,1.5))continue;for(let a=0;a<6.28;a+=0.4){const ex=x+Math.cos(a)*12,ey=y+Math.sin(a)*12;let clear=true;for(let d=2;d<9;d++)if(!g.spotFree(x+Math.cos(a)*d,y+Math.sin(a)*d,1.2)){clear=false;break;}if(clear&&g.W&&0){} if(clear&&!g.spotFree(ex,ey,0.5)){c.x=x;c.y=y;c.heading=a;c.mv=a;c.v=15;return 'ok';}}}return 'none';});
  await wait(4000);const hitB=await ev(()=>{const c=__game.player.car;return {v:+c.v.toFixed(1),x:c.x,y:c.y}});await p.keyboard.down('KeyS');await wait(3000);await p.keyboard.up('KeyS');const back=await ev(()=>{const c=__game.player.car;return {v:+c.v.toFixed(1),x:c.x,y:c.y}});await shot('bld');
  res.push({building:bt,afterHit:hitB,reversedBy:+Math.hypot(back.x-hitB.x,back.y-hitB.y).toFixed(2)});R.lamp=res;
}
if(SC==='bike'){            // ten runs: get on, speed up, hard turn, brake, crash into a wall, get off
  const res=[];
  for(let i=0;i<10;i++){
    await ev(i=>{const g=__game,P=g.player,c=g.myCar;g.setVehicle(c,i%2?'scooter':'sport',0xb53a3a);P.car=null;P.jack=null;const ch=Math.cos(c.heading),sh=Math.sin(c.heading);P.x=c.x-sh*2.2+ch*(i%3-1);P.y=c.y+ch*2.2+sh*(i%3-1);g.cam.free=0;},i);
    await p.keyboard.press('KeyE');try{await p.waitForFunction(()=>__game.player.car,null,{timeout:60000});}catch(e){res.push({i,err:'no mount',ph:await ev(()=>__game.player.jack&&__game.player.jack.ph)});continue;}
    await p.keyboard.down('KeyW');await wait(2500);await p.keyboard.down(i%2?'KeyA':'KeyD');await wait(1500);const turn=await ev(()=>{const c=__game.player.car;return c&&{v:+c.v.toFixed(1),lean:+c.lean.toFixed(2)}});if(i===0)await shot('turn');await p.keyboard.up(i%2?'KeyA':'KeyD');await p.keyboard.up('KeyW');
    await p.keyboard.down('KeyS');await wait(1800);await p.keyboard.up('KeyS');const brake=await ev(()=>{const c=__game.player.car;return c&&+c.v.toFixed(1)});
    const nan=await ev(()=>{const c=__game.player.car||__game.myCar;return [c.x,c.y,c.heading,c.lean,__game.player.x].some(v=>!isFinite(v))});
    await ev(()=>{const c=__game.player.car;if(c)c.v=0;});await wait(600);await p.keyboard.press('KeyE');let off=true;try{await p.waitForFunction(()=>!__game.player.car&&!__game.player.jack,null,{timeout:60000});}catch(e){off=false;}
    const inside=await ev(()=>{const g=__game,P=g.player;return !g.spotFree(P.x,P.y,0.3)});
    res.push({i,turn,brake,nan,off,inside});}
  // crash at speed into a wall: rider thrown, no NaN
  await ev(()=>{const g=__game,P=g.player,c=g.myCar;g.setVehicle(c,'sport',0xb53a3a);c.v=0;});
  R.bike=res;
}
if(SC==='parkour'){            // vault a garden wall, climb a stone wall, jump a low rock, blocked by a building
  const res=[];
  for(const want of [0.95,1.6,1.35,0.5]){
    const ok=await ev(want=>{const g=__game,P=g.player;let best=null;for(const L of g.OBST.values())for(const o of L){if(o.dead||Math.abs(o.h-want)>(want===0.5?0.2:0.01)||o.hl<0.7)continue;const d=Math.hypot(o.cx-P.x,o.cy-P.y);
        for(const sg of [1,-1]){const nx=-o.uy*sg,ny=o.ux*sg,sx=o.cx+nx*(o.hw+1.0),sy=o.cy+ny*(o.hw+1.0),ex=o.cx-nx*(o.hw+0.9),ey=o.cy-ny*(o.hw+0.9);if(g.spotFree(sx,sy,0.5)&&(want===1.35||g.spotFree(ex,ey,0.5))&&(!best||d<best.d))best={o,d,sx,sy,h:Math.atan2(-ny,-nx),ex,ey};}}
      if(!best)return null;P.x=best.sx;P.y=best.sy;P.z=g.H(P.x,P.y)+0.14;P.heading=best.h;P.vx=P.vy=0;g.cam.yaw=best.h+1.35;g.cam.free=9999;g.cam.dist=4.2;g.cam.pitch=0.3;window.__O=best;return {h:best.o.h,ang:best.h};},want);
    if(!ok){res.push({want,none:true});continue;}
    await wait(800);await p.keyboard.press('Space');const frames=[];for(let k=0;k<6;k++){await wait(350);frames.push(await ev(()=>{const P=__game.player;return {pk:P.pk&&P.pk.kind,z:+P.z.toFixed(2)}}));if(k===1||k===3)await shot('h'+want+'_'+k);}
    await wait(2500);const end=await ev(()=>{const g=__game,P=g.player,B=window.__O,o=B.o,side=((P.x-o.cx)*(-o.uy)+(P.y-o.cy)*o.ux),start=((B.sx-o.cx)*(-o.uy)+(B.sy-o.cy)*o.ux);return {crossed:Math.sign(side)!==Math.sign(start),onTop:P.z>g.H(P.x,P.y)+0.5,z:+(P.z-g.H(P.x,P.y)).toFixed(2),free:g.spotFree(P.x,P.y,0.3)}});
    await shot('h'+want+'_end');res.push({want,ok,frames:frames.map(f=>f.pk||'-').join(','),end});}
  // a building: jump in front of a wall, nothing strange
  R.parkour=res;
}
await ev(()=>{window.__mon=false});
console.log(JSON.stringify(R));console.log('ERRS',JSON.stringify(errs));await b.close()})()
