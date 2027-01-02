'use strict';
// The actual Badge page controls and shared drawing engine, with local repository fonts only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const h = require('openvibe-shared/browser-harness');
const { BUILTIN_THEMES, deriveTokens } = require('openvibe-shared/builtin-themes');
if (process.env.OV_SKIP_BROWSER === '1' || !h.findChrome()) {
    if (process.env.OV_REQUIRE_BROWSER === '1' || process.env.OV_REQUIRE_CHROME === '1') throw Error('Chrome required');
    console.log('badge-radius-zero-chrome: skipped (no Chrome)'); process.exit(0);
}
const publicDir = path.join(__dirname,'../public'), fonts = path.join(__dirname,'../fonts');
const server = http.createServer((req,res)=>{
    const u = new URL(req.url,'http://fixture.invalid'), origin = 'http://127.0.0.1:'+server.address().port;
    const send = (type,body)=>{res.writeHead(200,{'content-type':type});res.end(body)};
    if (u.pathname === '/badge.html') {
        const html = fs.readFileSync(path.join(publicDir,'badge.html'),'utf8')
            .replace(/<script src="\/shared\/[^"]+"[^>]*><\/script>/g,'')
            .replace('<script src="/js/shared.js"></script>','<script>window.OpenVibeUI={initPage(){}};</script>')
            .replace(/https:\/\/openvibe\.design/g,origin)
            .replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\' \'unsafe-inline\'; style-src \'self\' \'unsafe-inline\'; font-src \'self\'; img-src data:; connect-src \'none\';">');
        return send('text/html',html);
    }
    if (u.pathname === '/js/logo-engine.js') return send('text/javascript',fs.readFileSync(path.join(publicDir,'js/logo-engine.js'),'utf8').split('https://openvibe.design').join(origin));
    if (u.pathname === '/css/shared.css') return send('text/css',fs.readFileSync(path.join(publicDir,'css/shared.css')));
    if (u.pathname === '/fonts/css2') {
        const family = String(u.searchParams.get('family')||'').split(':')[0], slug=family.toLowerCase().replace(/\s+/g,'-');
        if (!/^[a-z0-9-]+$/.test(slug) || !fs.existsSync(path.join(fonts,slug))) {res.writeHead(404);return res.end();}
        return send('text/css',fs.readdirSync(path.join(fonts,slug)).filter(x=>x.endsWith('.woff2')).map(f=>`@font-face{font-family:"${family}";font-weight:${/-(\d00)-/.exec(f)[1]};src:url('/font-files/${slug}/${f}') format('woff2');}`).join('\n'));
    }
    const file = /^\/font-files\/([a-z0-9-]+)\/([a-z0-9-]+\.woff2)$/.exec(u.pathname);
    if(file && fs.existsSync(path.join(fonts,file[1],file[2]))) return send('font/woff2',fs.readFileSync(path.join(fonts,file[1],file[2])));
    res.writeHead(404);res.end();
});
const pixels = `(() => {
    const c=document.getElementById('canvas'), ctx=c.getContext('2d'), w=c.width,h=c.height;
    const alpha=(x,y)=>ctx.getImageData(x,y,1,1).data[3];
    return {radius:+document.getElementById('radius').value, label:document.getElementById('radiusVal').textContent,
        w,h,overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),corners:[alpha(0,0),alpha(w-1,0),alpha(0,h-1),alpha(w-1,h-1)], edge:alpha(Math.floor(w/2),0)};
})()`;
(async()=>{
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const tmpDir=fs.mkdtempSync(path.join(os.tmpdir(),'ov-badge-radius-'));
    const browser=await h.launch({tmpDir});
    try {
        for (const width of [390,1280]) for (const theme of BUILTIN_THEMES.filter(t=>['paper','vibe'].includes(t.id))) {
            const label=width+' '+theme.id, page=await h.openPage(browser,await browser.newContext(),{width,height:900,block:['https://*']});
            try {
                if(width===390) await page.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
                await page.goto(`http://127.0.0.1:${server.address().port}/badge.html`,{maxMs:8000});
                await page.evaluate(`Object.assign(document.documentElement.dataset,{theme:${JSON.stringify(theme.id)},themeMode:${JSON.stringify(theme.mode)},ovMotion:'off'});for(const [k,v] of Object.entries(${JSON.stringify(deriveTokens(theme.variables,theme.mode))}))document.documentElement.style.setProperty(k,v)`);
                let initial;
                await h.eventually(async()=>{initial=await page.evaluate(pixels);assert.equal(initial.edge,255,label+': initial badge is drawn');});
                assert.deepEqual(initial.corners,[0,0,0,0],label+': default 16 rounded');
                assert.equal(initial.radius,16);
                assert.equal(initial.overflow,0,label+': no sideways scroll');
                const range = await page.evaluate(`(() => { const e=document.getElementById('radius'); e.scrollIntoView({block:'center'});e.focus();const r=e.getBoundingClientRect();return {x:r.left+1,y:r.top+r.height/2};})()`);
                if(width===390){
                    await page.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[range]});
                    await page.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
                } else {
                    const k={key:'Home',code:'Home',windowsVirtualKeyCode:36};
                    await page.send('Input.dispatchKeyEvent',{type:'keyDown',...k});
                    await page.send('Input.dispatchKeyEvent',{type:'keyUp',...k});
                }
                let current;
                await h.eventually(async()=>{current=await page.evaluate(pixels);assert.equal(current.radius,0,label+': real range reaches zero');assert.equal(current.label,'0');assert.deepEqual(current.corners,[255,255,255,255],label+': zero has square corners');},{timeout:2000});
                assert.deepEqual([current.w,current.h,current.edge,current.overflow],[initial.w,initial.h,255,0],label+': only the corners change');
                await page.evaluate("const el=document.getElementById('radius');el.value=32;el.dispatchEvent(new Event('input',{bubbles:true}))");
                await h.eventually(async()=>{const value=await page.evaluate(pixels);assert.equal(value.radius,32);assert.deepEqual(value.corners,[0,0,0,0],label+': positive radius still rounded');});
                assert.ok(await page.evaluate("document.fonts.check('700 48px Inter')"),label+': local Inter');
                console.log(label+': radius 16 transparent corners -> 0 opaque corners -> 32 rounded; '+(width===390?'touch':'keyboard'));
            } finally {await page.close();}
        }
    } finally {await browser.close();server.close();fs.rmSync(tmpDir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exit(1)});
