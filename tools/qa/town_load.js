const {chromium}=require('playwright');const town=process.argv[2]||'ky';
(async()=>{const b=await chromium.launch({args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const p=await b.newPage({viewport:{width:800,height:450}});p.on('pageerror',e=>console.log('ERR',e.message,(e.stack||'').split('\n').slice(1,3).join(' | ')));p.on('console',m=>{if(m.type()==='error'||m.text().startsWith('['))console.log('CON',m.text().slice(0,300))});
const t0=Date.now();await p.goto('http://localhost:8766/index.html?town='+town);
try{await p.waitForFunction(()=>window.__game,null,{timeout:240000});}catch(e){console.log('no game after',Date.now()-t0);console.log(await p.evaluate(()=>document.getElementById('go').textContent));await b.close();return;}
console.log('loaded in',Date.now()-t0,'ms');await p.screenshot({path:`k1_${town}_start.png`});
await p.evaluate(()=>document.getElementById('go').click());await p.waitForTimeout(4000);
const r=await p.evaluate(()=>{const g=__game,R=g.renderer;return new Promise(res=>setTimeout(()=>{const t0=performance.now();let f=0;const tick=()=>{f++;if(performance.now()-t0<3000)requestAnimationFrame(tick);else res({calls:R.info.render.calls,tris:R.info.render.triangles,fps:+(f/3).toFixed(1),cars:g.cars.length,npcs:g.npcs.length,geoms:R.info.memory.geometries,tex:R.info.memory.textures,heap:performance.memory&&Math.round(performance.memory.usedJSHeapSize/1e6)});};tick();},500));});
console.log(JSON.stringify(r));await p.screenshot({path:`k1_${town}.png`});
await p.evaluate(()=>{const g=__game;g.hour=12;g.cam.pitch=0.5;g.cam.dist=14;g.cam.free=9999;});await p.waitForTimeout(2500);await p.screenshot({path:`k1_${town}_b.png`});
await b.close()})()
