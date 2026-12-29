'use strict';
// One shared head path for all themed Tools HTML; a pin without the assets stays on its existing boot.
// From the review of 96c09482 (the 4.576.0 pin): with the assets, the head is the guarded Tools boot (lookTag, whose look-boot
// BOOT is theme-first.js's own code) and then theme-season.css, not theme-first.js as a file: loaded, it painted ov_paint or
// a link as they were over what the guards chose, and held back it left the page to the season sheet alone.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { lookFirst, lookTag, lookPages, sendPage } = require('../../_shared/look');
const APPS = path.join(__dirname, '..', '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-theme-head-'));
function fixture(name, modern) {
    const dir = path.join(tmp, name);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'look-boot.js'), `module.exports={KEYS:[],BOOT:"/* dummy ${modern ? 'theme-first' : 'old'} boot */"};`);
    if (modern) {
        fs.writeFileSync(path.join(dir, 'theme-season.js'), '');
        fs.writeFileSync(path.join(dir, 'theme-first.js'), '');
        fs.writeFileSync(path.join(dir, 'serve.js'), 'exports.url = name => "/shared/" + name + "?v=" + ({"theme-season.css":"abc123","theme-first.js":"def456"}[name]);');
    }
    return require(path.join(dir, 'look-boot.js'));
}
function htmlFiles(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? htmlFiles(path.join(dir, entry.name)) : entry.name.endsWith('.html') ? [path.join(dir, entry.name)] : []);
}
try {
    const modern = fixture('modern', true), older = fixture('older', false);
    const season = '<link rel="stylesheet" href="/shared/theme-season.css?v=abc123">';
    const first = '<script src="/shared/theme-first.js?v=def456"></script>';
    const raw = '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/page.css"></head><body><script src="/shared/theme-loader.js"></script></body></html>';
    assert.equal(lookFirst(raw, older), raw.replace('<meta charset="utf-8">', `<meta charset="utf-8">${lookTag(older)}`), 'without assets the old head is unchanged');
    const fixed = '<html><head><style>body{color:red}</style></head><body>fixed palette</body></html>';
    assert.equal(lookFirst(fixed, modern), fixed, 'a fixed-colour page has no theme loader');
    assert.equal(lookFirst('{"ok":true}', modern), '{"ok":true}');
    const files = ['gateway','img','audio','docs','text','yt','maps','food'].flatMap(app => htmlFiles(path.join(APPS, app, 'public')));
    assert.ok(files.length >= 40);
    for (const input of [raw, ...files.map(file => fs.readFileSync(file, 'utf8'))]) {
        const out = lookFirst(input, modern);
        const head = out.slice(0, out.search(/<\/head>/i));
        assert.match(head, /^[\s\S]*?<head[^>]*>(\s*<meta charset=[^>]*>)?<script>/i, 'the Tools boot is first in <head>');
        assert.ok(head.includes(lookTag(modern) + '\n' + season), 'the guarded Tools boot followed immediately by the hashed season sheet');
        assert.equal(head.match(/<link\b[^>]*rel="stylesheet"[^>]*>/i)[0], season, 'season is first stylesheet');
        assert.equal(out.split(season).length - 1, 1, 'one season sheet');
        assert.equal(out.split(lookTag(modern)).length - 1, 1, 'one Tools boot');
        assert.equal(out.split(first).length - 1, 0, 'no theme-first.js file over the guarded boot');
        assert.ok(!head.includes(older.BOOT) && !/var (?:raw|r)=localStorage\.getItem\('ov_theme'\)/.test(head), 'no old inline theme boot');
        const loader = out.match(/<script\b[^>]*src="\/shared\/theme-loader\.js(?:\?[^\"]*)?"[^>]*>/i)[0];
        assert.match(loader, /\bdefer\b/, 'theme loader deferred');
        assert.equal(lookFirst(out, modern), out, 'idempotent head');
    }
    // Exercise the same response helpers used by the apps' static middleware and fallback renderers.
    const publicDir = path.join(tmp, 'public');
    fs.mkdirSync(publicDir);
    fs.writeFileSync(path.join(publicDir, 'index.html'), raw);
    const response = () => ({ headers: {}, setHeader(name, value) { this.headers[name] = value; }, send(body) { this.body = body; } });
    const res = response();
    lookPages(publicDir, modern)({ method: 'GET', path: '/index.html' }, res, () => assert.fail('known page must be served'));
    assert.equal(res.body, lookFirst(raw, modern));
    assert.equal(res.headers['Content-Type'], 'text/html; charset=utf-8');
    const fallback = response();
    sendPage(fallback, path.join(publicDir, 'index.html'), modern);
    assert.equal(fallback.body, res.body);
    let next = 0;
    lookPages(publicDir, modern)({ method: 'GET', path: '/missing.html' }, response(), () => next++);
    assert.equal(next, 1, 'an absent file still falls through');
    console.log(`theme-first-head: ${files.length + 1} themed heads, response helpers, old-pin and fixed-colour controls passed`);
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
