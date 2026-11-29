const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch({args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const p=await b.newPage({viewport:{width:800,height:450}});
await p.goto('http://localhost:8766/index.html');await p.waitForFunction(()=>window.__game,null,{timeout:150000});await p.evaluate(()=>document.getElementById('go').click());await p.waitForTimeout(3000);
const s=await p.context().newCDPSession(p);await s.send('Profiler.enable');await s.send('Profiler.setSamplingInterval',{interval:500});await s.send('Profiler.start');await p.waitForTimeout(8000);const {profile}=await s.send('Profiler.stop');
const self={},tot={};const dt=profile.timeDeltas;const id2n={};for(const n of profile.nodes)id2n[n.id]=n;const cnt={};for(const sm of profile.samples)cnt[sm]=(cnt[sm]||0)+1;
for(const n of profile.nodes){const k=n.callFrame.functionName+'@'+n.callFrame.lineNumber+(n.callFrame.url.includes('index.html')?'':'['+n.callFrame.url.split('/').pop().slice(0,20)+']');self[k]=(self[k]||0)+(cnt[n.id]||0);}
const all=Object.values(cnt).reduce((a,b)=>a+b,0);console.log('samples',all);console.log(Object.entries(self).sort((a,b)=>b[1]-a[1]).slice(0,25).map(([k,v])=>(v/all*100).toFixed(1)+'% '+k).join('\n'));await b.close()})()
