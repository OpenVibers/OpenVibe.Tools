'use strict';
// The title maker's real controls and shared browser/server drawing engine, with the repository's fonts.
// Only local static fixtures; no app, downloads, external font service or other requests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const h = require('openvibe-shared/browser-harness');
const { BUILTIN_THEMES } = require('openvibe-shared/builtin-themes');
if (process.env.OV_SKIP_BROWSER === '1' || !h.findChrome()) {
    if (process.env.OV_REQUIRE_BROWSER === '1') throw Error('Chrome required');
    console.log('logo-effect-bounds-chrome: skipped (no Chrome)'); process.exit(0);
}
const ROOT = path.join(__dirname, '..');
const publicDir = path.join(ROOT, 'public');
const fonts = path.join(ROOT, 'fonts');
const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://fixture.invalid');
    const origin = 'http://127.0.0.1:' + server.address().port;
    const send = (type, body) => { res.writeHead(200, {'content-type':type}); res.end(body); };
    if (u.pathname === '/title.html') {
        // The site chrome is not part of the maker. Keep its real controls and code, without external services.
        const html = fs.readFileSync(path.join(publicDir,'title.html'),'utf8')
            .replace(/<script src="\/shared\/[^"]+"[^>]*><\/script>/g, '')
            .replace('<script src="/js/shared.js"></script>', '<script>window.OpenVibeUI={initPage(){}};</script>')
            .replace(/https:\/\/openvibe\.design/g, origin)
            .replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\' \'unsafe-inline\'; style-src \'self\' \'unsafe-inline\'; font-src \'self\'; img-src data:; connect-src \'none\';">');
        return send('text/html',html);
    }
    if (u.pathname === '/js/logo-engine.js') return send('text/javascript', fs.readFileSync(path.join(publicDir,'js/logo-engine.js'),'utf8').split('https://openvibe.design').join(origin));
    if (u.pathname === '/css/shared.css') return send('text/css',fs.readFileSync(path.join(publicDir,'css/shared.css')));
    if (u.pathname === '/fonts/css2') {
        const family = String(u.searchParams.get('family') || '').split(':')[0];
        const slug = family.toLowerCase().replace(/\s+/g,'-');
        if (!/^[a-z0-9-]+$/.test(slug) || !fs.existsSync(path.join(fonts,slug))) { res.writeHead(404); return res.end(); }
        const css = fs.readdirSync(path.join(fonts,slug)).filter(x=>x.endsWith('.woff2')).map(f=>`@font-face{font-family:"${family}";font-weight:${/-(\d00)-/.exec(f)[1]};src:url('/font-files/${slug}/${f}') format('woff2');}`).join('\n');
        return send('text/css', css);
    }
    const file = /^\/font-files\/([a-z0-9-]+)\/([a-z0-9-]+\.woff2)$/.exec(u.pathname);
    if (file && fs.existsSync(path.join(fonts,file[1],file[2]))) return send('font/woff2',fs.readFileSync(path.join(fonts,file[1],file[2])));
    res.writeHead(404); res.end();
});
const cases = [
    {name:'plain', text:'ÉgjpqyÇ', stroke:0, blur:0},
    {name:'script stroke', text:'ÉgjpqyÇ', stroke:10, blur:0},
    {name:'script glow', text:'ÉgjpqyÇ', stroke:0, blur:50},
    {name:'two lines stroke and glow', text:'ÉgjpqyÇ\nÉgjpqyÇ', stroke:10, blur:50},
    {name:'offset shadow', text:'ÉgjpqyÇ', stroke:0, blur:12, extra:{shadowOffsetX:-18,shadowOffsetY:14}},
    {name:'long shadow', text:'ÉgjpqyÇ', stroke:0, blur:0, extra:{longShadow:true,longShadowLength:18}},
];
const measure = `(c) => {
    const w=c.width,h=c.height,a=c.getContext('2d').getImageData(0,0,w,h).data;
    let x0=w,y0=h,x1=-1,y1=-1,ink=0;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++) {const alpha=a[(y*w+x)*4+3]; if(alpha>2){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);ink++;}}
    return {w,h,ink,left:x0,right:w-1-x1,top:y0,bottom:h-1-y1,inkW:x1-x0+1,inkH:y1-y0+1};
}`;
(async () => {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(),'ov-logo-bounds-'));
    const browser = await h.launch({tmpDir});
    try {
        for (const width of [390,1280]) for (const theme of BUILTIN_THEMES.filter(t=>['paper','vibe'].includes(t.id))) {
            const page = await h.openPage(browser,await browser.newContext(),{width,height:900});
            if (width===390) await page.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
            await page.goto(`http://127.0.0.1:${server.address().port}/title.html`,{maxMs:8000});
            await h.eventually(async()=>assert.equal(await page.evaluate('typeof getOpts'), 'function'));
            await page.evaluate(`Object.assign(document.documentElement.dataset,{theme:'${theme.id}',themeMode:'${theme.mode}',ovMotion:'off'});for(const [k,v] of Object.entries(${JSON.stringify(theme.variables)}))document.documentElement.style.setProperty(k,v);`);
            await page.evaluate("document.getElementById('strokeWidth').value=9;document.getElementById('strokeWidth').focus()");
            for(const type of ['keyDown','keyUp']) await page.send('Input.dispatchKeyEvent',{type,key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
            assert.equal(await page.evaluate("+document.getElementById('strokeWidth').value"),10,'keyboard range control');
            for (const c of cases) {
                const result = await page.evaluate(`(async()=> {
                    clearTimeout(renderTimeout); activePreset='minimal';
                    const set=(id,v)=>document.getElementById(id).value=v;
                    const f=${JSON.stringify(c)};
                    set('text',f.text);set('font','Pacifico');set('fontWeight','400');set('fontSize',72);set('padding',10);
                    set('strokeWidth',f.stroke);set('strokeColor','#000000');set('shadowBlur',f.blur);set('shadowColor','#000000');set('color','#ffffff');
                    document.getElementById('bgTransparent').checked=true;
                    const options={...getOpts(),...f.extra}; await E.render(canvas,f.text,options);
                    const m=${measure}, got=m(canvas);
                    const ref=document.createElement('canvas');
                    await E.render(ref,f.text,{...options,padding:120});
                    return {got,ref:m(ref),font:document.fonts.check('400 72px Pacifico')};
                })()`);
                assert.equal(result.font,true,'real local Pacifico loaded');
                console.log(width,theme.id,c.name,JSON.stringify(result));
                assert.ok(result.got.ink>0 && Math.min(...(c.name==='plain' ? [result.got.top,result.got.bottom] : [result.got.left,result.got.right,result.got.top,result.got.bottom]))>=1, `${width} ${c.name}: ink reaches edge ${JSON.stringify(result)}`);
                assert.ok(Math.abs(result.got.inkW-result.ref.inkW)<=2 && Math.abs(result.got.inkH-result.ref.inkH)<=2 && Math.abs(result.got.ink-result.ref.ink) <= result.ref.ink * 0.01, `${width} ${c.name}: clipped against roomy reference ${JSON.stringify(result)}`);
            }
        }
    } finally { await browser.close();server.close();fs.rmSync(tmpDir,{recursive:true,force:true}); }
})().catch(e=>{console.error(e);process.exitCode=1;});
