const {chromium}=require('playwright');const mob=process.argv[2]==='m';
(async()=>{const b=await chromium.launch({args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const ctx=await b.newContext(mob?{viewport:{width:800,height:380},hasTouch:true,isMobile:true}:{viewport:{width:800,height:450}});const p=await ctx.newPage();
await p.goto('http://localhost:8766/index.html?town=ky');await p.waitForFunction(()=>window.__game,null,{timeout:240000});await p.evaluate(()=>document.getElementById('go').click());await p.waitForTimeout(6000);
const r=await p.evaluate(()=>{const g=__game,R=g.renderer,sc=g.player.g.parent;let root=sc;while(root.parent)root=root.parent;const cat={};let total=0,calls=0;
 root.traverse(o=>{if(!(o.isMesh||o.isLine||o.isPoints||o.isSprite))return;let v=true,q=o;while(q){if(!q.visible){v=false;break;}q=q.parent;}if(!v)return;const ge=o.geometry;if(!ge)return;const n=(ge.index?ge.index.count:ge.attributes.position?ge.attributes.position.count:0)/3*(o.isInstancedMesh?o.count:1);
  let key=o.isInstancedMesh?'inst':o.isSkinnedMesh?'skinned':o.isSprite?'sprite':'mesh';const tri=(ge.index?ge.index.count:ge.attributes.position.count)/3;key+=o.isInstancedMesh?(':'+Math.round(tri)+'t'):'';if(!o.isInstancedMesh){key+=o.material&&o.material.map?':tex':o.material&&o.material.vertexColors?':vc':':plain';if(o.frustumCulled===false)key+=':nocull';}
  cat[key]=cat[key]||{n:0,tris:0};cat[key].n++;cat[key].tris+=n;total+=n;calls++;});
 const top=Object.entries(cat).sort((a,b)=>b[1].tris-a[1].tris).slice(0,22).map(([k,v])=>k+' x'+v.n+' = '+Math.round(v.tris/1000)+'k');
 return {render:{calls:R.info.render.calls,tris:R.info.render.triangles},sceneVisible:{calls,total:Math.round(total/1000)+'k'},top,pools:g.POOLS.length,poolInst:g.POOLS.reduce((a,p)=>a+(p.near?p.near.count:0)+(p.far?p.far.count:0),0)}});
console.log(JSON.stringify(r,null,1));await b.close()})()
