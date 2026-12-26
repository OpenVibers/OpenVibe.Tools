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
// once. The Tools boot is the pinned look-boot with two guards around it, so it paints what theme-loader.js will keep:
// - a link's look (?ov_look= from another OpenVibe page) is painted only when it is newer than this site's own (its theme
//   picked later, or the same theme and its display changed later), as theme-loader.js adopts it; else this site's own;
// - when look-boot paints nothing (no ov_paint yet, a malformed one, a season that is over), the theme the visitor
//   picked here (ov_theme) is painted, as the old script did.
// The app passes its own look-boot: this package has no dependencies.

const fs = require('fs');
const path = require('path');

const OLD = /(?:<!-- Critical theme bootstrap \(ov-theme-boot\)[\s\S]*?-->\s*)?<script>\s*\(function\(\)\{try\{var raw=localStorage\.getItem\('ov_theme'\)[\s\S]*?<\/script>[ \t]*\r?\n?/g;
const HEAD = /<head(?:\s[^>]*)?>(?:\s*<meta charset=[^>]*>)?/i;

/** The Tools boot around the pinned look-boot (lookBoot.BOOT, its token order lookBoot.KEYS). Plain ES5, inline. */
function bootScript(lookBoot) {
    return '(function(){var d=document,e=d.documentElement,s=null,K=' + JSON.stringify(lookBoot.KEYS) + ',own=0;'
        + 'try{s=localStorage}catch(x){}'
        + 'function get(k){try{return JSON.parse(s.getItem(k)||"null")}catch(x){return null}}'
        + 'function at(k){var o=get(k);return o&&Number(o.at)>0?Number(o.at):0}'
        // A link's look against this site's own: theme-loader.js keeps the link's theme only when it was picked later.
        + 'try{var m=/[?&]ov_look=([^&#]+)/.exec(location.search),p=get("ov_paint"),t=get("ov_theme");'
        + 'if(m&&d.referrer&&((p&&p.k)||(t&&t.variables))){var L=null,n=Date.now(),c=function(v){v=Number(v)||0;return v>n+6e4?n:v};'
        + 'try{L=JSON.parse(atob(decodeURIComponent(m[1]).replace(/-/g,"+").replace(/_/g,"/")))}catch(x){}'
        + 'var lt=L?c(L.ta):0,ld=L?c(L.da):0,ta=at("ov_theme"),da=at("ov_display");'
        + 'own=!(L&&L.v===1&&lt>=ta&&(lt>ta||ld>da))}}catch(x){}'
        // look-boot reads a link only after an OpenVibe page: without the referrer it paints this site's own look.
        + 'if(own)try{Object.defineProperty(d,"referrer",{value:"",configurable:true})}catch(x){own=0}'
        + 'try{' + lookBoot.BOOT + '}finally{if(own)try{delete d.referrer}catch(x){}}'
        // Nothing painted: the theme picked here, as the old ov_theme script did.
        + 'try{for(var i=0;i<K.length;i++)if(e.style.getPropertyValue(K[i]))return;'
        + 'var T=get("ov_theme"),v=T&&T.variables;if(!v||typeof v!=="object")return;'
        + 'for(var k in v)if(k.charAt(0)==="-"&&k.charAt(1)==="-")e.style.setProperty(k,String(v[k]));'
        + 'if(typeof T.id==="string"&&/^[a-z0-9-]{1,40}$/.test(T.id))e.setAttribute("data-theme",T.id)}catch(x){}})();';
}

const _scripts = new WeakMap();
/** The <script> lookFirst() writes, for a page that builds its own <head> (the gateway's home shell). */
function lookTag(lookBoot) {
    if (!_scripts.has(lookBoot)) _scripts.set(lookBoot, `<script>${bootScript(lookBoot)}</script>`);
    return _scripts.get(lookBoot);
}

/** The page with the Tools boot first in its <head> in place of the old ov_theme script; not a page: as it came. */
function lookFirst(html, lookBoot) {
    if (typeof html !== 'string' || !HEAD.test(html)) return html;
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
