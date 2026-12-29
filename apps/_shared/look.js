'use strict';
// The look before the first paint, on every html page a Tools app sends (the owner, 12-25: "the page flashes").
// The pages load theme-loader.js deferred, behind a small inline script that knew only a theme the visitor picked
// (localStorage ov_theme): a visitor on the default look got the stylesheet's blue, then the loader's teal.
// openvibe-shared/look-boot paints what theme-loader.js last painted on this site (ov_paint), whichever look it was.
//
//   const lookBoot = require('openvibe-shared/look-boot');           // the app's own pin
//   res.send(lookFirst(html, lookBoot));
//   app.use(lookPages(PUBLIC, lookBoot)); app.use(express.static(PUBLIC));   // the raw .html files too
//
// lookFirst() drops the old ov_theme script and puts the Tools boot first in <head> (after a leading <meta charset>),
// once. The Tools boot is the pinned look-boot with guards around it, so it paints what theme-loader.js will keep:
// - a link's look (?ov_look= from another OpenVibe page) against this site's own, as the loader merges them: the theme
//   from the side picked later, the display from the side changed later, each on its own. The colours come from the
//   link when the loader keeps its theme (or the same built-in theme, or the default on both sides) and the display
//   behind them (its Auto and seasonal switches); when the two sides differ in both, the theme decides. The text size
//   and the other display marks come from the side whose display the loader keeps. The link's colours count only when
//   its record shows the theme the link names, or under Auto the other half theme-loader.js pairs with it (a theme
//   previewed there without saving does not: the loader paints the saved one). A custom theme is the exception: the
//   loader takes the link's record itself for its variables, so those colours are painted, in the theme's mode (under
//   Auto in the other mode, the built-in half the loader paints instead, when the record shows that very half);
// - a link's theme and display only as theme-loader.js (adoptLook) writes them: a built-in it knows, a custom theme, and
//   each only when this site's storage takes the write (full storage, private mode: the loader keeps this site's own);
// - under Auto, colours painted in the other half than the device's (the device changed since) are not painted; this
//   site's colours painted under its Auto are not painted either when the loader takes a link's newer manual display and
//   they are in the other mode than this site's theme (manual paints the theme as it is);
// - when look-boot paints nothing (no ov_paint yet, a season that is over, a record left out above) or paints a record
//   that is not a whole one (missing, malformed, a part of the tokens), the theme the visitor picked here (ov_theme) is
//   painted, as the old script did.
// look-boot is handed the record chosen (its localStorage and location shadowed): it reads no link of its own.
// The app passes its own look-boot: this package has no dependencies.

const fs = require('fs');
const path = require('path');

// The pages' own script (var raw=…), and the same one in openvibe-shared's app-icon head tags (var r=…, the gateway's home
// shell): run after the Tools boot, it painted the picked theme's own variables over what the boot chose (under Auto on a
// dark device, Daylight's white over its dark half; a link's newer theme). The Tools boot paints that theme when it must.
const OLD = /(?:<!-- Critical theme bootstrap \(ov-theme-boot\)[\s\S]*?-->\s*)?<script>\s*\(function\(\)\{try\{var (?:raw|r)=localStorage\.getItem\('ov_theme'\)[\s\S]*?<\/script>[ \t]*\r?\n?/g;
const HEAD = /<head(?:\s[^>]*)?>(?:\s*<meta charset=[^>]*>)?/i;
// The colour values look-boot and theme-loader.js pass (SAFE_VALUE), the same in both.
const SAFE = /^(#[0-9a-f]{3,8}|rgba?\([0-9.,\s%]+\)|[0-9.,\s]+|light|dark|(-?[0-9.]+(px)?\s+){2,4}rgba?\([0-9.,\s%]+\))$/i;

/**
 * theme-loader.js's light and dark halves, read from the loader beside the app's pinned look-boot, as look-boot reads its
 * KEYS there: pairs "dark:light,…" (PAIRS with MODES), base its DEFAULT_ID. A look-boot not loaded from a file: none.
 * And what a link's adoption writes (adoptLook), so the boot measures each write as it will be: themes, the length of each
 * built-in's variables (THEME_ROWS over the default's, as THEMES is built), by id; display, readDisplay()'s defaults, the
 * values DISPLAY_OPTS allows and the loader's zoneOk() (an IANA zone it takes for tz). null when unread.
 */
const _halves = new WeakMap();
function halves(lookBoot) {
    if (_halves.has(lookBoot)) return _halves.get(lookBoot);
    let out = { pairs: '', base: 'vibe' };
    try {
        const mod = Object.values(require.cache).find((m) => m && m.exports === lookBoot);
        const src = mod ? fs.readFileSync(path.join(path.dirname(mod.filename), 'theme-loader.js'), 'utf8') : '';
        const read = (name) => JSON.parse(src.match(new RegExp(`const ${name} = (\\{[^}]+\\});`))[1].replace(/'/g, '"'));
        if (src) {
            const PAIRS = read('PAIRS'), MODES = read('MODES'), id = /^[a-z0-9-]+$/;
            const pairs = Object.keys(PAIRS).filter((k) => id.test(k) && id.test(PAIRS[k]) && MODES[k] === 'dark' && MODES[PAIRS[k]] === 'light' && PAIRS[PAIRS[k]] === k);
            const base = (src.match(/const DEFAULT_ID = '([a-z0-9-]+)';/) || [])[1];
            out = { pairs: pairs.map((k) => `${k}:${PAIRS[k]}`).join(','), base: base || 'vibe' };
        }
    } catch { /* the loader's tables unread: no halves, so a link's other half is not taken for its theme */ }
    out.themes = null; out.display = null;
    try {
        const mod = Object.values(require.cache).find((m) => m && m.exports === lookBoot);
        const src = fs.readFileSync(path.join(path.dirname(mod.filename), 'theme-loader.js'), 'utf8');
        const literal = (re) => JSON.parse(src.match(re)[1].replace(/'/g, '"').replace(/([{,]\s*)([a-z]+):/g, '$1"$2":').replace(/,(\s*\})$/, '$1'));
        const rows = literal(/const THEME_ROWS = (\{[\s\S]*?\n {4}\});/), base = rows[out.base] || [], themes = {};
        for (const id of Object.keys(rows)) {
            const vars = {};
            lookBoot.KEYS.forEach((k, i) => { const v = rows[id][i] || base[i]; if (v) vars[k] = v; });
            themes[id] = JSON.stringify(vars).length;
        }
        // readDisplay()'s defaults: inline in it, or (openvibe-shared 4.575.0) the DISPLAY_DEFAULT it copies.
        const opts = literal(/DISPLAY_OPTS = (\{[^}]+\});/);
        const defaults = /function readDisplay\(\) \{\s*const out = Object\.assign\(\{\}, DISPLAY_DEFAULT\);/.test(src)
            ? literal(/const DISPLAY_DEFAULT = (\{[^}]+\});/) : literal(/function readDisplay\(\) \{\s*const out = (\{[^}]+\});/);
        const zone = src.match(/\n {4}(function zoneOk\(z\) \{[^\n]*\})\n/)[1];
        if (!Object.values(opts).every((v) => Array.isArray(v) && v.every((x) => typeof x === 'string'))) throw new Error('DISPLAY_OPTS');
        if (!Object.values(defaults).every((x) => typeof x === 'string')) throw new Error('readDisplay');
        // readDisplay()'s defaults, when they are each option's first value in DISPLAY_OPTS' order (as they are): 0, the boot
        // takes them from opts (the page's bytes are budgeted).
        const firsts = JSON.stringify(Object.fromEntries(Object.entries(opts).map(([k, v]) => [k, v[0]])));
        out.themes = themes; out.display = { opts, defaults: JSON.stringify(defaults) === firsts ? 0 : defaults, zone };
    } catch { out.themes = null; out.display = null; /* unread: the boot uses its own bounds */ }
    _halves.set(lookBoot, out);
    return out;
}

/** The Tools boot around the pinned look-boot (lookBoot.BOOT, its token order lookBoot.KEYS). Plain ES5, inline. */
function bootScript(lookBoot) {
    const { pairs, base, themes, display } = halves(lookBoot);
    return '(function(){var d=document,e=d.documentElement,s=null,K=' + JSON.stringify(lookBoot.KEYS) + ',L=null,R=null,p=null,t=null,D=null,'
        + 'H={},Q={},Z=' + JSON.stringify(base) + ',TV=' + JSON.stringify(themes) + ',DO=' + JSON.stringify(display && display.opts) + ',DF=' + JSON.stringify(display ? display.defaults : null)
        + ',W=0,PK="",ok=' + SAFE + ',md=function(x){return x==="light"||x==="dark"?x:""};'
        // theme-loader.js's own test of a zone (tz), copied from the pinned loader.
        + (display ? display.zone : 'function zoneOk(){return false}')
        // theme-loader.js's light and dark halves of each built-in, both ways (H.daylight: "violet-hour"), and their modes
        // (Q.daylight: "light").
        + 'try{for(var g=' + JSON.stringify(pairs) + '.split(","),j=0,f;j<g.length;j++){f=g[j].split(":");if(f.length===2){H[f[0]]=f[1];H[f[1]]=f[0];Q[f[0]]="dark";Q[f[1]]="light"}}}catch(x){}'
        + 'try{s=localStorage}catch(x){}'
        + 'function get(k){try{return JSON.parse(s.getItem(k)||"null")}catch(x){return null}}'
        + 'function at(o){return o&&Number(o.at)>0?Number(o.at):0}'
        // Whether this site's storage takes a write of n characters to key k after the ones already taken (W), as
        // theme-loader.js's writes land or fail (quota, private mode): what the writes add, W, is set aside in a probe key
        // and kept there until gone() clears it. The probe key is one character (a key and its value count to the quota,
        // so W characters are exactly a one-letter key and W-1 letters), the first printable one from "~" down that this
        // site's storage does not hold: the boot creates it and removes only it, never a key it found. A write that adds
        // nothing is taken.
        + 'function fit(k,n){var w=0;try{var o=s.getItem(k);w=o===null?k.length+n:n-o.length;W+=w;'
        + 'if(W>0){for(var i=126;!PK&&i>32;i--)if(s.getItem(String.fromCharCode(i))===null)PK=String.fromCharCode(i);if(!PK)throw 0;s.setItem(PK,Array(W).join("x"))}else if(PK)s.removeItem(PK);return true}catch(x){W-=w;return false}}'
        + 'function gone(){try{if(PK)s.removeItem(PK)}catch(x){}PK=""}'
        // The display record adoptLook writes (setItem ov_display): readDisplay() (its defaults, this site's values
        // okDisplay() takes), the link's values it takes over them, and the link's date; its length. Unread: a bound.
        + 'function okd(k,v){return DO.hasOwnProperty(k)&&(DO[k].indexOf(String(v))>=0||k==="tz"&&zoneOk(v))}'
        + 'function dw(ld,da){if(!DO||DF===null)return 400;var r={},o=D||{},k;for(k in DF||DO)r[k]=DF?DF[k]:DO[k][0];for(k in DO)if(okd(k,o[k]))r[k]=String(o[k]);for(k in DO)if(okd(k,ld[k]))r[k]=String(ld[k]);r.at=da;return JSON.stringify(r).length}'
        + 'p=get("ov_paint");t=get("ov_theme");D=get("ov_display");if(!(p&&Array.isArray(p.k)))p=null;'
        // The link look-boot would read (?ov_look= after an OpenVibe page, as it tests it), so this boot knows what it paints.
        + 'try{var m=/[?&]ov_look=([^&#]+)/.exec(location.search);'
        + 'if(m&&d.referrer&&/(^|\\.)(openvibe\\.[a-z]{2,12}|openre\\.stream)$/i.test(new URL(d.referrer).hostname)&&m[1].length<4000){'
        + 'L=JSON.parse(atob(decodeURIComponent(m[1]).replace(/-/g,"+").replace(/_/g,"/")));if(!(L&&L.v===1&&L.p&&Array.isArray(L.p.k)))L=null}}catch(x){L=null}'
        // What theme-loader.js will show, from the two records it can come from: this site's (ov_paint) and the link's
        // (painted at the click, on this device, today). The loader takes the theme from the side picked later and the
        // display from the side changed later, each on its own. The colours follow the theme, and the display's Auto and
        // seasonal switches; the text size and the other display marks follow the display alone.
        + 'var C=p,V=p,M=D;'
        + 'try{if(L){var P=L.p,ld=L.d&&typeof L.d==="object"?L.d:null;'
        // The link's colours are those of the theme it names (L.t) only when its record shows that theme: the link names
        // the saved theme, but its record is what that tab painted, a theme previewed without saving (?ov-try=) too. The
        // record names it (data-theme), or a season stands in (a preview drops that mark), or that tab follows the device
        // and painted the theme's other half: the one theme-loader.js pairs with it (PAIRS, H), or for a theme without a
        // pair the default's half in the record's mode. Any other theme there is a preview.
        + 'var pa=P.a&&typeof P.a==="object"?P.a:{},th=pa["data-theme"],pm=md(pa["data-theme-mode"])||md(P.k[K.indexOf("--color-scheme")]),'
        + 'hf=typeof L.t==="string"&&H.hasOwnProperty(L.t)?H[L.t]:pm==="light"?H[Z]:Z,'
        // A custom theme is another matter: theme-loader.js (adoptLook) takes the link's record itself for its variables,
        // the colour values look-boot would pass (more than 8, or it keeps this site's theme), whatever that tab showed.
        + 'nk=0,vv={};for(var i=0;i<K.length;i++){var v=String(P.k[i]||"");if(v&&ok.test(v)){vv[K[i]]=v;nk++}}'
        // What adoptLook writes, in its order, each only when this site's storage takes it (a write it cannot make is
        // dropped, and the loader paints what storage still holds): the link's newer display, then the theme picked
        // later there, a built-in (THEMES) or a custom theme with more than 8 colours, as cacheLocally() writes it.
        // Nothing is written, probed or removed unless a date is newer than this site's; the probe is gone before anything
        // else runs (and when anything here throws: the catch below).
        + 'var n=Date.now(),c=function(v){v=Number(v)||0;return v>n+6e4?n:v},ta=c(L.ta),tn=ta>at(t),'
        + 'dl=!!ld&&c(L.da)>at(D)&&fit("ov_display",dw(ld,c(L.da))),'
        + 'ad=tn&&typeof L.t==="string"&&/^[a-z0-9][a-z0-9-]{0,63}$/.test(L.t)&&(L.c?nk>8:!TV||TV.hasOwnProperty(L.t)),'
        + 'tw=ad&&fit("ov_theme",L.c?JSON.stringify({id:L.t,slug:L.t,variables:vv,at:ta,custom:true}).length:JSON.stringify({id:L.t,slug:L.t,variables:0,at:ta}).length-1+(TV?TV[L.t]:1e3));gone();'
        // A built-in not written still shows when this site keeps no theme of its own (resolveAndApply: the ov_theme_id
        // cookie cacheLocally() set); a custom one does not (the cookie names it, not its colours).
        + 'var tv=!!t&&(!!t.variables&&typeof t.variables==="object"||H.hasOwnProperty(t.id||t.slug)),tl=tw||ad&&!L.c&&!tv,'
        + 'cu=!!L.c&&tw,'
        + 'own=L.c?cu:!th||th===L.t||!!pa["data-ov-season"]||!!ld&&ld.scheme==="auto"&&th===hf;'
        + 'if(!p&&!(t&&t.variables)){C=own&&(!ad||tl)?P:null;V=P}else{'
        + 'var o=D||{},q=ld||o;'
        // The same theme on both sides: a built-in of the same name, or neither side picked one (the default on both).
        + 'var same=!L.c&&(t?typeof t.id==="string"&&t.id===L.t&&!t.custom:!(ta>0));'
        + 'var eq=(o.scheme==="auto")===(q.scheme==="auto")&&(o.seasonal==="off")===(q.seasonal==="off");'
        // The link's colours when the loader keeps its theme and the display behind them; the theme decides when the
        // two sides differ in both. The link's text size and marks when the loader takes its display.
        + 'C=(same?dl||eq:tl)&&own?P:p;if(dl){V=P;M=ld}'
        // A custom theme not written, no theme kept here: the loader shows the theme the cookie names, not this record.
        + 'if(L.c&&ad&&!tw&&!tv)C=null;'
        // This site's colours, painted under its Auto, when the loader keeps this site's theme and takes the link's newer
        // manual display: manual paints the theme as it is, so colours in the other mode than the theme's are not shown.
        + 'if(C===p&&p&&(!tl||same)&&o.scheme==="auto"&&!(M&&M.scheme==="auto")){var tm=t?md(t.variables&&typeof t.variables==="object"?t.variables["--color-scheme"]:""):md(Q[Z]),'
        + 'h=md(p.a&&typeof p.a==="object"?p.a["data-theme-mode"]:"")||md(p.k[K.indexOf("--color-scheme")]);if(tm&&h&&h!==tm)C=null}}}}catch(x){gone();C=V=L?L.p:p}'
        // Auto paints the device's light or dark half: colours painted in the other half are not what the loader shows.
        // A custom theme taken from the link is in the mode theme-loader.js gives it (modeOf): its built-in's, else its own.
        // In the other mode the loader paints the built-in half instead (halfFor, otherHalf: the theme's pair in the
        // device's mode, else the default's half); a record painting that very half (a light device, Forest shown as
        // Meadow) is those colours, painted as that half.
        + 'var cv=!!(L&&C&&C===L.p&&cu);'
        + 'try{if(C&&M&&M.scheme==="auto"){var dv=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light",ca=C.a&&typeof C.a==="object"?C.a:{},'
        + 'h=cv?Q[L.t]||(C.k[K.indexOf("--color-scheme")]==="light"?"light":"dark"):ca["data-theme-mode"]||C.k[K.indexOf("--color-scheme")];'
        + 'if((h==="light"||h==="dark")&&h!==dv){var oh=H.hasOwnProperty(L&&L.t)&&Q[H[L.t]]===dv?H[L.t]:dv==="light"?H[Z]:Z;'
        + 'if(cv&&(md(ca["data-theme-mode"])||md(C.k[K.indexOf("--color-scheme")]))===dv&&(ca["data-ov-season"]?oh===Z||oh===H[Z]:ca["data-theme"]===oh))cv=false;else C=null}}}catch(x){}'
        + 'try{var a={},y=C&&C.a&&typeof C.a==="object"?C.a:{},z=V&&V.a&&typeof V.a==="object"?V.a:{},r=/^data-(theme|ov-season)/;'
        // That custom theme painted as itself, without a season (theme-loader.js seasons only the default).
        + 'for(var j in y)if(r.test(j)&&!(cv&&j==="data-ov-season"))a[j]=y[j];if(cv)a["data-theme"]=L.t;for(j in z)if(!r.test(j))a[j]=z[j];'
        + 'R=C||V?{k:C&&Array.isArray(C.k)?C.k:[],a:a,ts:V?V.ts:"",u:C&&!cv?C.u:0}:null}catch(x){R=null}'
        // look-boot paints R: its own colour checks, the season's end, the canvas. It reads no link and no storage of its own.
        + '(function(localStorage,location){' + lookBoot.BOOT + '})({getItem:function(k){return k==="ov_paint"?JSON.stringify(R):null}},{search:""});'
        // The theme picked here, as the old ov_theme script painted it, when look-boot painted nothing or its record is
        // not a whole one (theme-loader.js writes every token, painted or empty): a part of a look is not left standing.
        + 'try{var w=R&&Array.isArray(R.k)&&R.k.length===K.length;'
        + 'if(w)for(var i=0;i<K.length;i++)if(e.style.getPropertyValue(K[i]))return;'
        + 'var v=t&&t.variables;if(!v||typeof v!=="object")return;'
        + 'for(var k in v)if(k.charAt(0)==="-"&&k.charAt(1)==="-")e.style.setProperty(k,String(v[k]));'
        // <html>'s own background, colour and colour scheme too, as app-icon's script did (a page whose stylesheet sets
        // html's background itself, the home shell's ov-critical, would keep its own under the theme's variables).
        + 'if(v["--bg-primary"])e.style.background=String(v["--bg-primary"]);if(v["--text-primary"])e.style.color=String(v["--text-primary"]);'
        + 'if(v["--color-scheme"]==="light"||v["--color-scheme"]==="dark")e.style.colorScheme=v["--color-scheme"];'
        + 'if(typeof t.id==="string"&&/^[a-z0-9-]{1,40}$/.test(t.id))e.setAttribute("data-theme",t.id)}catch(x){}})();';
}

const _scripts = new WeakMap();
/** The <script> lookFirst() writes (the tests read it). */
function lookTag(lookBoot) {
    if (!_scripts.has(lookBoot)) _scripts.set(lookBoot, `<script>${bootScript(lookBoot)}</script>`);
    return _scripts.get(lookBoot);
}

// Resolve the same app's Shared pin as the supplied look-boot. theme-season.css is a virtual
// asset of serve.js, backed by theme-season.js. An older pin keeps the existing boot unchanged.
// The season sheet goes right after the Tools boot, not with theme-first.js: that pin's look-boot BOOT is theme-first.js's
// own code, already inside the boot with the guards around it, and the file loaded as well would paint the record or link
// as it is over what the guards chose (and, held back, leave the page to the season sheet alone).
function seasonTag(lookBoot) {
    const mod = Object.values(require.cache).find((m) => m && m.exports === lookBoot);
    if (!mod) return null;
    const dir = path.dirname(mod.filename);
    if (!fs.existsSync(path.join(dir, 'theme-season.js')) || !fs.existsSync(path.join(dir, 'theme-first.js'))) return null;
    const serve = require(path.join(dir, 'serve.js'));
    const attr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    return `<link rel="stylesheet" href="${attr(serve.url('theme-season.css'))}">`;
}
const LOADER = /<script\b(?=[^>]*\bsrc\s*=\s*["']\/shared\/theme-loader\.js(?:\?[^"']*)?["'])[^>]*>/gi;

/** One first-paint path for every themed page. Fixed-colour pages have no theme loader. */
function lookFirst(html, lookBoot) {
    if (typeof html !== 'string' || !HEAD.test(html)) return html;
    const season = seasonTag(lookBoot);
    if (season) {
        if (!html.match(LOADER)) return html;
        const out = html.replace(OLD, '').replace(LOADER, (tag) => /\sdefer(?:[\s=>]|$)/i.test(tag) ? tag : tag.replace(/>$/, ' defer>'));
        return out.includes(season) ? out : out.replace(HEAD, (m) => `${m}${lookTag(lookBoot)}\n${season}`);
    }
    const out = html.replace(OLD, '');
    if (out.includes(lookBoot.BOOT)) return out;
    return out.replace(HEAD, (m) => m + lookTag(lookBoot));
}

/** Every .html file under dir, by its URL path ('/net.html'; with extensions also '/net'). */
function htmlFiles(dir, extensions) {
    const out = new Map();
    (function walk(d, rel) {
        let entries = [];
        try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
        for (const ent of entries) {
            if (ent.name.startsWith('.') || ent.name === 'node_modules') continue;
            const p = path.join(d, ent.name), u = `${rel}/${ent.name}`;
            if (ent.isDirectory()) walk(p, u);
            else if (ent.isFile() && ent.name.endsWith('.html')) {
                out.set(u, p);
                if (extensions) out.set(u.slice(0, -5), p);
            }
        }
    })(dir, '');
    return out;
}

/**
 * Express middleware, mounted in front of express.static(dir): the .html files under dir go out through lookFirst()
 * (express.static would send the raw file, with the old script). Anything else goes on to the next handler.
 * opts.extensions: also '/name' for name.html (express.static's extensions: ['html']); opts.cacheControl: its header.
 */
function lookPages(dir, lookBoot, { extensions = false, cacheControl = 'no-cache' } = {}) {
    const files = htmlFiles(dir, extensions);
    const pages = new Map();
    return function lookPagesMiddleware(req, res, next) {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        let p;
        try { p = decodeURIComponent(req.path); } catch { return next(); }
        const file = files.get(p);
        if (!file) return next();
        let html = pages.get(file);
        if (html === undefined || process.env.NODE_ENV === 'development') {
            try { html = lookFirst(fs.readFileSync(file, 'utf8'), lookBoot); } catch { return next(); }
            pages.set(file, html);
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        if (cacheControl) res.setHeader('Cache-Control', cacheControl);
        return res.send(html);
    };
}

/** A renderer's fallback: the raw page file, still through lookFirst() (res.sendFile when it cannot be read). */
function sendPage(res, file, lookBoot) {
    let html;
    try { html = fs.readFileSync(file, 'utf8'); } catch { return res.sendFile(file); }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(lookFirst(html, lookBoot));
}

module.exports = { lookFirst, lookTag, lookPages, sendPage };
