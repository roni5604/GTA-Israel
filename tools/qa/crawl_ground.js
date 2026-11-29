const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch({args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const p=await b.newPage({viewport:{width:640,height:400}});
await p.goto('http://localhost:8766/index.html');await p.waitForFunction(()=>window.__game,null,{timeout:150000});await p.evaluate(()=>document.getElementById('go').click());await p.waitForTimeout(1500);
await p.evaluate(()=>{const g=__game,P=g.player;g.quietNow();g.hour=12;P.x=g.STABLE.x+30;P.y=g.STABLE.y;P.heading=0;g.cam.yaw=Math.PI/2;g.cam.pitch=0.02;g.cam.dist=4;g.cam.free=99999;});
await p.keyboard.press('KeyZ');await p.waitForTimeout(2500);
const m=()=>p.evaluate(()=>{const g=__game,P=g.player,u=P.g.userData,v=new THREE.Vector3(),gr=g.H(P.x,P.y);const out={};for(const n of ['Head','spine_03','pelvis','hand_r','hand_l','calf_r','calf_l','foot_r','foot_l','lowerarm_r']){const o=u.inner.getObjectByName(n);if(!o)continue;o.getWorldPosition(v);out[n]=+(v.y-gr).toFixed(2);}return out;});
console.log('idle',JSON.stringify(await m()));await p.keyboard.down('KeyD');for(let i=0;i<3;i++){await p.waitForTimeout(700);console.log('move',JSON.stringify(await m()));}
await p.screenshot({path:'cr_wide.png'});await b.close()})()
