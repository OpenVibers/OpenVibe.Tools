'use strict';
// Real public search script and CSS; the catalog, recent list and form destination are local fixtures only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { dir: shared } = require('openvibe-shared/files');
const { BUILTIN_THEMES } = require('openvibe-shared/builtin-themes');
const h = require('openvibe-shared/browser-harness');
const source = fs.readFileSync(path.join(__dirname, '../public/js/site.js'), 'utf8');
const pageSource = fs.readFileSync(path.join(__dirname, '../server/pages/site.js'), 'utf8');
const styles = pageSource.match(/const CSS = `([\s\S]*?)\n`;/)[1].replace('$'+'{icons.CSS}', '');
assert.ok(!styles.includes('$'+'{'));
const css = fs.readFileSync(path.join(shared,'kit.css'),'utf8')+'\n'+styles;
const tool = { id:'fixture-pdf', name:'Fixture PDF', tagline:'Sample document', icon:'file', hosts:{canonical:'fixture.invalid'}, url:'#fixture' };
let mode='bad-json', calls=0, formQueries=[];
const server=http.createServer((req,res)=>{
    const u=new URL(req.url,'http://localhost');
    const json=(code,obj)=>{res.writeHead(code,{'content-type':'application/json'});res.end(JSON.stringify(obj));};
    if(u.pathname==='/api/catalog.json'){
        calls++;
        if(mode==='bad-json'){res.writeHead(200,{'content-type':'text/plain'});return res.end('unavailable');}
        if(mode==='503')return json(503,{tools:[tool]});
        if(mode==='disconnect')return req.socket.destroy();
        return json(200,{tools:[tool]});
    }
    if(u.pathname==='/api/v1/me/recent-tools')return json(200,{mode:'browser',recent:[{tool:tool.id}],favorites:[tool.id]});
    if(u.pathname==='/ask-tool'){formQueries.push(u.searchParams.get('q'));return res.end('Local ask-tool fixture');}
    if(u.pathname!=='/')return res.writeHead(404).end();
    const theme=BUILTIN_THEMES.find(t=>t.id===u.searchParams.get('theme'));
    const vars=Object.entries(theme.variables).map(([k,v])=>k+':'+v).join(';');
    res.setHeader('Content-Security-Policy',"default-src 'none';script-src 'unsafe-inline';style-src 'unsafe-inline';connect-src 'self';form-action 'self';base-uri 'none'");
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end(`<!doctype html><html data-theme-mode="${theme.mode}" data-ov-motion="off" style="${vars}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><main class="wrap"><div class="hero hero-split"><div class="hero-copy"><h1>Tools</h1><form class="search" action="/ask-tool" method="get"><input type="search" id="q" name="q" aria-label="Search tools"><button type="submit" class="ovk-btn">Search</button></form></div></div><section class="lists"><h2>Tools people use</h2></section><section id="results" hidden><h2>Results</h2><div class="grid" id="results-grid"></div><p id="results-empty" hidden>No match</p></section><section id="recent" hidden><h2>Your tools</h2><span id="recent-note"></span><div class="grid" id="recent-grid"></div></section></main><script>window.errors=[];window.OpenVibeIcons={mount(){}};window.addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));${source.replace(/<\/script/gi,'<\\/script')}</script></body></html>`);
});
const snapshot=`(()=>({results:!document.getElementById('results').hidden,empty:!document.getElementById('results-empty').hidden,old:!document.querySelector('.lists').hidden,cards:[...document.querySelectorAll('#results-grid .tool b')].map(e=>e.textContent),errors:[...window.errors],wide:document.documentElement.scrollWidth>innerWidth}))()`;
const type=(q)=>`(()=>{const e=document.getElementById('q');e.value=${JSON.stringify(q)};e.dispatchEvent(new Event('input',{bubbles:true}));})()`;
const key=async(p,k,code,n)=>{for(const type of ['keyDown','keyUp'])await p.send('Input.dispatchKeyEvent',{type,key:k,code,windowsVirtualKeyCode:n,...(type==='keyDown'&&k==='Enter'?{nativeVirtualKeyCode:n,text:'\r',unmodifiedText:'\r'}:{})});};
(async()=>{
    if(process.env.OV_SKIP_BROWSER==='1'||!h.findChrome()){if(process.env.OV_REQUIRE_BROWSER==='1')throw Error('Chrome required');return console.log('home-search-catalog-failure: skipped (no Chrome)');}
    await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
    const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'tools-catalog-failure-'));
    const browser=await h.launch({tmpDir:tmp,args:['--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
    try{
        for(const width of [390,1280])for(const theme of ['paper','vibe']){
            mode='bad-json';calls=0;formQueries=[];
            const context=await browser.newContext(),p=await h.openPage(browser,context,{width,height:900,block:['https://*']});const tag=`${width}px ${theme}`;
            try{
                await p.goto(`http://127.0.0.1:${server.address().port}/?theme=${theme}`);
                await h.eventually(async()=>assert.ok(calls>0)); // recents asks the same failed catalog
                if(width===390){await p.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});const xy=await p.evaluate(`(()=>{const r=document.getElementById('q').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()`);await p.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[xy]});await p.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});}
                else await p.evaluate("document.getElementById('q').focus()");
                await h.eventually(async()=>assert.equal(await p.evaluate('document.activeElement.id'),'q',tag+' search focus'));
                for(const failure of ['bad-json','503','disconnect']){
                    mode=failure;const before=calls;
                    await p.evaluate(type(''));await h.eventually(async()=>assert.equal((await p.evaluate(snapshot)).results,false));
                    await p.evaluate(type('pdf'));
                    await h.eventually(async()=>{assert.ok(calls>before,tag+' retry');assert.deepEqual(await p.evaluate(snapshot),{results:true,empty:true,old:false,cards:[],errors:[],wide:false},tag+' '+failure);},{timeout:5000});
                }
                // The ordinary form submit path is not prevented when the catalog did not answer; keep this page for retry.
                await p.evaluate(`document.addEventListener('submit',e=>{window.route={allowed:!e.defaultPrevented,path:new URL(e.target.action).pathname,q:e.target.elements.q.value};e.preventDefault();},{once:true});`);
                await key(p,'Enter','Enter',13);
                await h.eventually(async()=>assert.deepEqual(await p.evaluate('window.route'),{allowed:true,path:'/ask-tool',q:'pdf'},tag+' Enter after outage'));
                // The other load() consumer must also leave the home alone on the same failure.
                await p.evaluate(type(''));await h.eventually(async()=>assert.equal((await p.evaluate(snapshot)).results,false));
                mode='bad-json';const favBefore=calls;
                await p.evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true}))");
                await h.eventually(async()=>assert.ok(calls>favBefore,tag+' favourites retries unavailable catalog'));
                assert.deepEqual(await p.evaluate(snapshot),{results:false,empty:true,old:true,cards:[],errors:[],wide:false},tag+' failed favourites leaves home intact');
                mode='ok';await p.evaluate(type('PDF'));
                await h.eventually(async()=>assert.deepEqual(await p.evaluate(snapshot),{results:true,empty:false,old:false,cards:['Fixture PDF'],errors:[],wide:false},tag+' recovered'));
                await key(p,'Enter','Enter',13);
                await h.eventually(async()=>assert.ok(await p.evaluate("document.activeElement===document.querySelector('#results-grid a')"),tag+' Enter reaches real match'));
                await p.evaluate("document.getElementById('q').focus()");await p.evaluate(type(''));
                await h.eventually(async()=>assert.equal((await p.evaluate(snapshot)).results,false));
                await p.evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true}))");
                await h.eventually(async()=>assert.deepEqual(await p.evaluate(`({heading:document.querySelector('#results h2').textContent,state:${snapshot}})`),{heading:'Your favourites',state:{results:true,empty:false,old:false,cards:['Fixture PDF'],errors:[],wide:false}},tag+' favourites recover'));
                await p.evaluate(type('zzqxnomatch'));
                await h.eventually(async()=>assert.equal((await p.evaluate(snapshot)).empty,true));
                await key(p,'Enter','Enter',13);
                await h.eventually(async()=>assert.deepEqual(formQueries,['zzqxnomatch']));
                console.log(tag+' catalog failures, retry, result and form: ok');
            }finally{await p.close();await context.dispose();}
        }
    }finally{await browser.close();await new Promise(ok=>server.close(ok));fs.rmSync(tmp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
