'use strict';
// Every html page a Tools app renders starts its <head> with openvibe-shared/look-boot, once, from the app's own pin,
// before any stylesheet, and no longer carries the pages' old script that knew only a picked theme (ov_theme), nor the
// same script from openvibe-shared's app-icon head tags (the home shell). The real-Chrome check of the colours is
// look-first-paint-chrome.test.js; this one walks every renderer, with or without Chrome, and, from the review of
// 0175c02c: the raw .html files each app serves (express.static) and the renderers' fallback after a render failure go
// out the same way, and the boot's two guards hold (a picked theme without ov_paint; a link older than this site's look).
// From the review of cd28d113: a part of a record (ov_paint {"k":["#ffffff"]}) still paints the picked theme, and with the
// same theme on both sides a link's newer display wins over its older theme pick, as theme-loader.js merges them.
// From the review of 195adb73: a link holding the theme and the display theme-loader.js keeps paints its colours, though
// this site's display is newer (this site's record was painted for a device mode that has since changed); a record painted
// in the other half of an Auto display is not painted; and the text size follows the display the loader keeps, with
// neither site's theme picked, or with the theme from one side and the display from the other.
// From the review of 2a21554e: on the gateway's home shell app-icon's ov_theme script ran after the boot and painted the
// picked theme's own variables over its choice (Daylight under Auto on a dark device: white over the dark half). Every
// inline script in a rendered page's <head>, run in order, must paint what the boot alone paints.
// From the review of 163f2b4f: this site's colours painted under Auto are not kept when the loader takes a link's newer
// manual display and they are in the other mode than this site's theme (the gateway's home too); and a record that
// follows the device is a theme's other half only when it is the half theme-loader.js pairs with it.
// From the review of 39dc2af5: a link's newer custom theme paints the colours its record carries, whatever that tab
// previewed, since theme-loader.js takes that record for the custom theme's variables.
// From the review of e9170c41: a link's look counts only when theme-loader.js can write it to this site's storage (full:
// this site's own), and under Auto a custom theme's record showing the built-in half the loader paints is painted.
// From the review of c18500e1: a display or built-in write that fits is taken (the boot measured the longest one there could
// be), checked against the pinned theme-loader.js itself on the same storage; and the boot's probe never touches a key it
// did not create (a stale link erased a value this site kept under ov~).
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');

const APPS = path.join(__dirname, '..', '..');
const SATELLITES = ['img', 'audio', 'docs', 'text', 'yt', 'maps', 'food'];
const missing = SATELLITES.filter((a) => !fs.existsSync(path.join(APPS, a, 'node_modules', 'openvibe-shared')));
if (missing.length) { console.log(`look-first: skipped (${missing.join(', ')} not installed)`); process.exit(0); }

const vm = require('vm');
const { lookFirst, lookTag, lookPages } = require('../../_shared/look');
const lookBootOf = (app) => require(require.resolve('openvibe-shared/look-boot', { paths: [path.join(APPS, app)] }));
const bootOf = (app) => lookBootOf(app).BOOT;
const OLD = /var (?:raw|r)=localStorage\.getItem\('ov_theme'\)/;
const bad = [];
let pages = 0;
function check(name, app, html) {
    pages++;
    const BOOT = bootOf(app), TAG = lookTag(lookBootOf(app));
    const head = String(html).slice(0, String(html).search(/<\/head>/i));
    const at = head.indexOf(TAG), css = head.search(/<link[^>]+rel="stylesheet"|<style/i);
    const times = String(html).split(BOOT).length - 1;
    if (times !== 1) bad.push(`${name}: look-boot ${times} times`);
    else if (at < 0) bad.push(`${name}: look-boot without the Tools guards (apps/_shared/look.js lookTag)`);
    else if (css >= 0 && at > css) bad.push(`${name}: look-boot after a stylesheet`);
    else if (!/^<head[^>]*>(\s*<meta charset=[^>]*>)?$/i.test(head.slice(head.search(/<head[\s>]/i), at))) bad.push(`${name}: look-boot is not first in <head>`);
    if (OLD.test(head)) bad.push(`${name}: the old ov_theme script is still there`);
    headPaints(name, html);
}

/**
 * The Tools boot run in a bare page: what it paints on <html>, and the referrer the page sees afterwards. The page's
 * storage holds a copy of store; quota: the most it holds (key and value lengths, as browsers count them), 'full' for
 * what store already holds. What it holds after the run: boot.left.
 */
function boot(store, { search = '', referrer = '', device = '', quota = Infinity } = {}, scripts = [lookTag(lookBootOf('img')).replace(/^<script>|<\/script>$/g, '')]) {
    const props = {}, attrs = {};
    const document = Object.create({ get referrer() { return referrer; } });
    // <html>'s style as a browser keeps it: background and colorScheme are the same values as setProperty('background')
    // and setProperty('color-scheme') (look-boot from openvibe-shared 4.575.0 writes them that way, theme-first.js).
    const style = { setProperty: (k, v) => { props[k] = v; }, getPropertyValue: (k) => props[k] || '' };
    for (const [prop, css] of [['background', 'background'], ['colorScheme', 'color-scheme'], ['color', 'color']]) {
        Object.defineProperty(style, prop, { get: () => props[css] || '', set: (v) => { props[css] = v; } });
    }
    document.documentElement = { style, setAttribute: (k, v) => { attrs[k] = v; }, getAttribute: (k) => attrs[k] || null };
    // What theme-first.js (look-boot's code from openvibe-shared 4.575.0) reaches on any page: the season sheet's link (none
    // here), the display styles' link and the pagereveal guard on window.
    Object.assign(document, { head: null, currentScript: null, querySelector: () => null, getElementById: () => null, createElement: () => ({ setAttribute() {} }) });
    const data = { ...store }, has = (k) => Object.prototype.hasOwnProperty.call(data, k);
    const size = () => Object.keys(data).reduce((n, k) => n + k.length + String(data[k]).length, 0), most = quota === 'full' ? size() : quota;
    const localStorage = {
        getItem: (k) => (has(k) ? data[k] : null),
        setItem: (k, v) => {
            if (size() - (has(k) ? k.length + String(data[k]).length : 0) + k.length + String(v).length > most) throw new Error('QuotaExceededError');
            data[k] = String(v);
        },
        removeItem: (k) => { delete data[k]; },
    };
    boot.left = data;
    const media = device ? { matchMedia: (q) => ({ matches: q === '(prefers-color-scheme: dark)' && device === 'dark' }) } : {};
    const context = vm.createContext({ document, localStorage, location: { search }, URL, Date, JSON, atob: (b) => Buffer.from(b, 'base64').toString('binary'), addEventListener() {}, ...media });
    context.window = context;
    // A page's other inline scripts may need what this bare page lacks: each one that throws is left out, as a browser would.
    for (const src of scripts) { try { vm.runInContext(src, context); } catch (e) { if (scripts.length === 1) throw e; } }
    const out = { accent: props['--accent'] || '', bg: props['--bg-primary'] || '', theme: attrs['data-theme'] || '', referrer: document.referrer };
    // Not compared with the rest: <html>'s own background and colour scheme, the text size and the display marks.
    Object.defineProperty(out, 'scale', { value: props['--ov-text-scale'] || '' });
    Object.defineProperty(out, 'text', { value: attrs['data-ov-text'] || '' });
    Object.defineProperty(out, 'scheme', { value: style.colorScheme });
    // The colour the canvas gets: var(--bg-primary, fallback) as theme-loader.js writes it, resolved as a browser does.
    const canvas = /^var\((--[a-z-]+),\s*(.+)\)$/.exec(style.background);
    return Object.defineProperty(out, 'background', { value: canvas ? props[canvas[1]] || canvas[2] : style.background });
}
/**
 * The pinned theme-loader.js (beside Img's look-boot) run once on a bare page with the same storage, link and quota as
 * boot(): what its storage holds afterwards, as adoptLook wrote it (no timer runs, so no ov_paint is written).
 */
const LOADER = fs.readFileSync(path.join(path.dirname(require.resolve('openvibe-shared/look-boot', { paths: [path.join(APPS, 'img')] })), 'theme-loader.js'), 'utf8');
function loader(store, { search = '', referrer = '', device = '', quota = Infinity } = {}) {
    const data = { ...store }, has = (k) => Object.prototype.hasOwnProperty.call(data, k);
    const size = () => Object.keys(data).reduce((n, k) => n + k.length + String(data[k]).length, 0), most = quota === 'full' ? size() : quota;
    const localStorage = {
        getItem: (k) => (has(k) ? data[k] : null),
        setItem: (k, v) => {
            if (size() - (has(k) ? k.length + String(data[k]).length : 0) + k.length + String(v).length > most) throw new Error('QuotaExceededError');
            data[k] = String(v);
        },
        removeItem: (k) => { delete data[k]; },
    };
    const el = () => ({ style: { setProperty() {}, removeProperty() {}, getPropertyValue() { return ''; } }, setAttribute() {}, removeAttribute() {}, getAttribute() { return null; }, appendChild() {}, querySelector() { return null; }, querySelectorAll() { return []; } });
    const document = { documentElement: el(), head: null, body: null, referrer, readyState: 'complete', cookie: '', addEventListener() {}, createElement: el, querySelector() { return null; }, querySelectorAll() { return []; }, getElementById() { return null; } };
    const context = { document, localStorage, location: { search, href: `https://img.openvibe.tools/${search}`, pathname: '/', hash: '' }, history: { replaceState() {} }, navigator: {},
        matchMedia: (q) => ({ matches: q === '(prefers-color-scheme: dark)' && device === 'dark', addEventListener() {} }), setTimeout: () => 0, clearTimeout() {}, CustomEvent: function CustomEvent() {},
        URL, Intl, atob: (b) => Buffer.from(b, 'base64').toString('binary'), btoa: (b) => Buffer.from(b, 'binary').toString('base64'),
        getComputedStyle: () => ({ getPropertyValue: () => '' }) };
    context.window = context; context.dispatchEvent = () => {}; context.addEventListener = () => {};
    vm.runInContext(LOADER, vm.createContext(context));
    return data;
}
/** The inline scripts of a page's <head>, in order (no src, no type other than JavaScript). */
const headScripts = (html) => [...String(html).slice(0, String(html).search(/<\/head>/i)).matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
    .filter((m) => !/\ssrc=/i.test(m[1] || '') && !/\stype=(?!["']?(?:text\/javascript|module)["']?)/i.test(m[1] || '')).map((m) => m[2]);
// What the head's scripts are run against (review of 2a21554e): Daylight picked here, Auto, painted in its dark half on a
// dark device; the default look under a season; a picked light theme with nothing painted yet.
const STORES = (KEYS) => {
    const half = (accent, bg, mode, id) => JSON.stringify({ k: KEYS.map((k) => ({ '--accent': accent, '--bg-primary': bg, '--color-scheme': mode, '--text-primary': mode === 'dark' ? '#eeeeee' : '#111111' }[k] || '')), a: { 'data-theme': id, 'data-theme-mode': mode } });
    const daylight = JSON.stringify({ id: 'daylight', variables: { '--accent': '#7a4ddb', '--bg-primary': '#ffffff', '--text-primary': '#111111', '--color-scheme': 'light' }, at: 1000 });
    return [
        ['Daylight under Auto on a dark device', { ov_theme: daylight, ov_display: JSON.stringify({ scheme: 'auto', at: 1000 }), ov_paint: half('#b9a2ff', '#0d0d0f', 'dark', 'violet-hour') }, { device: 'dark' }],
        ['the default look', { ov_paint: half('#2dd4bf', '#0b1416', 'dark', 'frost') }, { device: 'dark' }],
        ['Daylight, nothing painted yet', { ov_theme: daylight }, { device: 'dark' }],
    ];
};
// The review of 163f2b4f, point 3 (set in the guards below): a link the gateway's home must answer with Daylight as it is.
const TOOLS_FOREST = { store: null, opts: null };
const painted = (r) => JSON.stringify({ ...r, scale: r.scale, scheme: r.scheme, background: r.background });
const headBad = [];
/** Every inline script of the page's <head>, run in order, paints what the Tools boot alone paints. */
function headPaints(name, html) {
    const scripts = headScripts(html);
    for (const [why, store, opts] of STORES(lookBootOf('img').KEYS)) {
        const alone = painted(boot(store, opts)), all = painted(boot(store, opts, scripts));
        if (alone !== all) headBad.push(`${name}, ${why}: the boot paints ${alone}, the head's scripts in order ${all}`);
    }
}

(async () => {
    // The boot's guards (the review of 0175c02c, points 1 and 2), with or without Chrome.
    {
        const KEYS = lookBootOf('img').KEYS;
        const paint = (accent, bg) => JSON.stringify({ k: KEYS.map((k) => ({ '--accent': accent, '--bg-primary': bg }[k] || '')), a: {} });
        const token = (L) => Buffer.from(JSON.stringify(L)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        const picked = JSON.stringify({ id: 'daylight', variables: { '--accent': '#7a4ddb', '--bg-primary': '#ffffff' }, at: 2000 });
        // 1. A picked theme, ov_paint missing or broken: the picked theme, as the old ov_theme script painted it.
        for (const [why, store] of [['no ov_paint', { ov_theme: picked }], ['a broken ov_paint', { ov_theme: picked, ov_paint: '{"k":' }], ['an empty ov_paint', { ov_theme: picked, ov_paint: '{}' }]]) {
            assert.deepStrictEqual(boot(store), { accent: '#7a4ddb', bg: '#ffffff', theme: 'daylight', referrer: '' }, `a picked theme with ${why}`);
        }
        // <html>'s own background and colour scheme too, as app-icon's script painted them on the home shell (whose
        // ov-critical style sets html's background and color-scheme: dark itself).
        const light = JSON.stringify({ id: 'daylight', variables: { '--accent': '#7a4ddb', '--bg-primary': '#ffffff', '--color-scheme': 'light' }, at: 2000 });
        assert.deepStrictEqual([boot({ ov_theme: light }).background, boot({ ov_theme: light }).scheme], ['#ffffff', 'light'], 'a picked light theme, nothing painted: <html>\'s background and colour scheme');
        // ov_paint is what it paints when it is there; nothing kept: nothing painted, the stylesheet's own.
        // A part of a record (review of cd28d113, point 2): the picked theme over it, the background included.
        for (const [why, k] of [['the background alone', ['#ffffff']], ['another background alone', ['#000000']], ['every token but one', KEYS.slice(1).map(() => '#123456')]]) {
            const r = boot({ ov_theme: picked, ov_paint: JSON.stringify({ k, a: {} }) });
            assert.deepStrictEqual(r, { accent: '#7a4ddb', bg: '#ffffff', theme: 'daylight', referrer: '' }, `a picked theme with ov_paint holding ${why}`);
            assert.strictEqual(r.background, '#ffffff', `<html>'s background with ov_paint holding ${why}`);
        }
        assert.strictEqual(boot({ ov_theme: picked, ov_paint: paint('#0000ff', '#000011') }).accent, '#0000ff', 'ov_paint first');
        assert.strictEqual(boot({ ov_theme: picked, ov_paint: paint('#0000ff', '#000011') }).background, '#000011', 'a whole ov_paint: its background');
        assert.deepStrictEqual(boot({}), { accent: '', bg: '', theme: '', referrer: '' }, 'nothing kept');
        // 2. A link's look from an OpenVibe page: painted only when theme-loader.js keeps it (newer), else this site's own.
        const from = { referrer: 'https://openvibe.network/' };
        const here = { ov_paint: paint('#0000ff', '#000011'), ov_theme: JSON.stringify({ id: 'blue', variables: { '--accent': '#0000ff' }, at: 2000 }), ov_display: JSON.stringify({ at: 2000 }) };
        // The link's theme a built-in theme-loader.js knows (THEMES): a non-custom theme it does not know, it does not adopt.
        const link = (ta, da, t = 'ocean-deep', c = 0, d = undefined, p = JSON.parse(paint('#00aaaa', '#001111'))) => ({ ...from, search: `?q=1&ov_look=${token({ v: 1, ta, da, t, c, d, p })}` });
        assert.deepStrictEqual(boot(here, link(1000, 1000)), { accent: '#0000ff', bg: '#000011', theme: '', referrer: from.referrer }, 'an older link: this site\'s own, the referrer as it was');
        assert.strictEqual(boot(here, link(2000, 2000)).accent, '#0000ff', 'a link as old as this site\'s look: this site\'s own');
        assert.strictEqual(boot(here, link(1000, 3000)).accent, '#0000ff', 'an older theme with a newer display: this site\'s theme');
        assert.strictEqual(boot(here, link(3000, 0)).accent, '#00aaaa', 'a newer theme: the link\'s');
        assert.strictEqual(boot(here, link(3000, 0, 'teal')).accent, '#0000ff', 'a newer theme theme-loader.js does not know (not a built-in, not custom): this site\'s, as the loader keeps it');
        // theme-loader.js adopts a link's theme only when picked strictly later, so the same date keeps this site's theme.
        assert.strictEqual(boot(here, link(2000, 3000)).accent, '#0000ff', 'another theme picked at the same time, a newer display: this site\'s theme');
        // The same built-in theme on both sides (review of cd28d113, point 3): the newer display is what the loader paints.
        assert.strictEqual(boot(here, link(1000, 3000, 'blue')).accent, '#00aaaa', 'the same theme picked earlier there, a newer display: the link\'s');
        assert.strictEqual(boot(here, link(2000, 3000, 'blue')).accent, '#00aaaa', 'the same theme, a newer display: the link\'s');
        // The same theme picked later there, its older display a different one (manual there, Auto here on a dark device):
        // the loader keeps this site's display, whose colours this site painted.
        const autoHere = { ...here, ov_display: JSON.stringify({ scheme: 'auto', at: 2000 }) };
        assert.strictEqual(boot(autoHere, { ...link(3000, 1000, 'blue', 0, { scheme: 'manual' }), device: 'dark' }).accent, '#0000ff', 'the same theme picked later there, an older display: this site\'s');
        assert.strictEqual(boot(here, link(1000, 3000, 'blue', 1)).accent, '#0000ff', 'a custom theme of the same name picked earlier: this site\'s');
        assert.strictEqual(boot({}, link(0, 0)).accent, '#00aaaa', 'nothing kept here: the link\'s');
        assert.strictEqual(boot(here, { ...from, search: '?ov_look=%%%' }).accent, '#0000ff', 'a broken link: this site\'s own');
        assert.strictEqual(boot(here, { search: link(3000, 0).search, referrer: 'https://example.org/' }).accent, '#0000ff', 'not after an OpenVibe page: this site\'s own');

        // The review of 195adb73, point 3. Img painted Daylight in its dark half (Auto, a dark device); the device is on
        // light now. A link from a site where Daylight was picked later and Auto turned on earlier: the loader keeps
        // Daylight and Auto, so it paints Daylight's light half, as the link painted it at the click.
        const half = (accent, bg, mode, id) => ({ k: KEYS.map((k) => ({ '--accent': accent, '--bg-primary': bg, '--color-scheme': mode }[k] || '')), a: { 'data-theme': id, 'data-theme-mode': mode } });
        const daylight = JSON.stringify({ id: 'daylight', variables: { '--accent': '#7a4ddb', '--bg-primary': '#ffffff', '--color-scheme': 'light' }, at: 1000 });
        const img = { ov_theme: daylight, ov_display: JSON.stringify({ scheme: 'auto', at: 3000 }), ov_paint: JSON.stringify(half('#b9a2ff', '#0d0d0f', 'dark', 'violet-hour')) };
        const lightLink = link(2000, 1000, 'daylight', 0, { scheme: 'auto' }, half('#7a4ddb', '#ffffff', 'light', 'daylight'));
        assert.strictEqual(boot(img, { ...lightLink, device: 'light' }).bg, '#ffffff', 'the same theme picked later there, the same Auto turned on earlier: the link\'s colours, painted for this device now');
        assert.strictEqual(boot(img, { ...lightLink, device: 'light' }).theme, 'daylight', 'the link\'s half');
        // The same record on a return visit without a link: painted in the dark half, the device now light. Not painted;
        // the theme picked here is (the old ov_theme script's paint). On a device still dark: this site's record.
        assert.deepStrictEqual(boot(img, { device: 'light' }), { accent: '#7a4ddb', bg: '#ffffff', theme: 'daylight', referrer: '' }, 'Auto, a record in the other half: the picked theme');
        assert.strictEqual(boot(img, { device: 'dark' }).bg, '#0d0d0f', 'Auto, a record in the device\'s half: this site\'s own');
        assert.strictEqual(boot({ ...img, ov_display: JSON.stringify({ scheme: 'manual', at: 3000 }) }, { device: 'light' }).bg, '#0d0d0f', 'not Auto: the record whatever the device');

        // Point 4: the default theme on both sites (no ov_theme). The QR tool has text at 125%; the other site reset it to
        // 100% later. The loader takes that display: the page opens at 100%.
        const scaled = (ts) => ({ ...JSON.parse(paint('#2dd4bf', '#0b1416')), ts, a: ts ? { 'data-ov-text': String(Math.round(ts * 100)) } : {} });
        const qr = { ov_paint: JSON.stringify(scaled('1.25')), ov_display: JSON.stringify({ text: '125', at: 1000 }) };
        const reset = link(0, 2000, 'vibe', 0, { text: '100' }, scaled(''));
        assert.strictEqual(boot(qr, reset).scale, '', 'no theme picked on either side, the text reset there later: 100%');
        assert.strictEqual(boot(qr, reset).text, '', 'no theme picked on either side, the text reset there later: no 125% mark');
        assert.strictEqual(boot(qr, reset).accent, '#2dd4bf', 'the same default look: its colours');
        assert.strictEqual(boot(qr, link(0, 500, 'vibe', 0, { text: '100' }, scaled(''))).scale, '1.25', 'the text reset there earlier: this site\'s 125%');
        assert.strictEqual(boot(qr).scale, '1.25', 'no link: this site\'s 125%');
        // The theme from one side, the display from the other: this site's theme picked later, the text reset there later.
        const picks = { ...qr, ov_theme: JSON.stringify({ id: 'blue', variables: { '--accent': '#0000ff' }, at: 3000 }), ov_paint: JSON.stringify({ ...scaled('1.25'), k: JSON.parse(paint('#0000ff', '#000011')).k }) };
        const r = boot(picks, link(1000, 2000, 'ocean-deep', 0, { text: '100' }, scaled('')));
        assert.deepStrictEqual([r.accent, r.scale, r.text], ['#0000ff', '', ''], 'this site\'s theme, the link\'s newer display');
        const r2 = boot(picks, link(4000, 500, 'ocean-deep', 0, { text: '100' }, scaled('')));
        assert.deepStrictEqual([r2.accent, r2.scale, r2.text], ['#2dd4bf', '1.25', '125'], 'the link\'s newer theme, this site\'s newer display');

        // The review of 2d623932, point 3. Daylight saved on manual on both sites; on the site with the older settings,
        // Violet Hour previewed without saving (?ov-try=). Its link names the saved Daylight (theme-loader.js lookToken:
        // t is the theme shown, not the one tried) but carries what that tab painted, the preview (data-theme violet-hour).
        // The loader on Img keeps Daylight: the first paint is Img's own Daylight, not the preview's colours.
        const manual = { ...img, ov_display: JSON.stringify({ scheme: 'manual', at: 3000 }), ov_paint: JSON.stringify(half('#7a4ddb', '#ffffff', 'light', 'daylight')) };
        const preview = half('#b9a2ff', '#0d0d0f', 'dark', 'violet-hour');
        const tried = link(1000, 1000, 'daylight', 0, { scheme: 'manual' }, preview);
        assert.deepStrictEqual(boot(manual, { ...tried, device: 'light' }), { accent: '#7a4ddb', bg: '#ffffff', theme: 'daylight', referrer: from.referrer }, 'a link carrying a preview of another theme: this site\'s saved Daylight');
        assert.strictEqual(boot(manual, link(1000, 4000, 'daylight', 0, { scheme: 'manual' }, preview)).bg, '#ffffff', 'the preview with a newer display there: still not its colours');
        assert.strictEqual(boot(manual, link(4000, 1000, 'daylight', 0, { scheme: 'manual' }, preview)).bg, '#ffffff', 'the preview with Daylight picked later there: still not its colours');
        assert.strictEqual(boot({}, tried).bg, '', 'nothing kept here, a link carrying a preview: not its colours');
        assert.strictEqual(boot(manual, link(1000, 4000, 'daylight', 0, { scheme: 'manual' }, half('#7a4ddb', '#fafafa', 'light', 'daylight'))).bg, '#fafafa', 'the link painting the theme it names: its colours');
        // Following the device on both sides: a preview in the device's own mode (Cloud, light) is not Daylight's other
        // half, so not painted; Daylight's dark half (Violet Hour) painted for a dark device is, as before.
        const auto = { ...manual, ov_display: JSON.stringify({ scheme: 'auto', at: 3000 }) };
        assert.strictEqual(boot(auto, { ...link(1000, 4000, 'daylight', 0, { scheme: 'auto' }, half('#1d4ed8', '#f4f7fb', 'light', 'cloud')), device: 'light' }).bg, '#ffffff', 'Auto, a preview in the same mode: this site\'s Daylight');
        assert.strictEqual(boot(auto, { ...link(1000, 4000, 'daylight', 0, { scheme: 'auto' }, preview), device: 'dark' }).bg, '#0d0d0f', 'Auto, Daylight\'s dark half for a dark device: the link\'s');
        // A season standing in for the default look (a preview drops data-ov-season): the link's colours.
        const winter = { ...half('#5eead4', '#0a1a2a', 'dark', 'frost'), a: { 'data-theme': 'frost', 'data-ov-season': 'winter' } };
        assert.strictEqual(boot(qr, link(0, 2000, 'vibe', 0, { text: '100' }, winter)).bg, '#0a1a2a', 'the season on the default look: the link\'s colours');

        // The review of 163f2b4f, point 3. Daylight saved here under Auto, painted in its dark half on a dark device. A link
        // from a site with an older Forest pick and a newer manual display: the loader keeps Daylight and takes manual, so
        // it paints Daylight as it is (white), not the dark half this site painted under Auto. The gateway's home runs the
        // same boot (asserted on its whole <head> below).
        const tools = { ...img, ov_display: JSON.stringify({ scheme: 'auto', at: 3000 }) };
        const forestPaint = half('#4ade80', '#0f1a14', 'dark', 'forest');
        TOOLS_FOREST.store = tools;
        TOOLS_FOREST.opts = { ...link(500, 4000, 'forest', 0, { scheme: 'manual' }, forestPaint), device: 'dark' };
        assert.deepStrictEqual(boot(tools, TOOLS_FOREST.opts), { accent: '#7a4ddb', bg: '#ffffff', theme: 'daylight', referrer: from.referrer }, 'Auto here in the dark half, a link\'s newer manual display: this site\'s Daylight as it is');
        // This site's Auto record already in the theme's own mode (a light device): its colours, which manual paints too.
        const lightHere = { ...tools, ov_paint: JSON.stringify(half('#7a4ddb', '#fafafa', 'light', 'daylight')) };
        assert.strictEqual(boot(lightHere, { ...TOOLS_FOREST.opts, device: 'light' }).bg, '#fafafa', 'Auto here in the theme\'s own mode, a link\'s newer manual display: this site\'s colours');
        assert.strictEqual(boot(tools, { device: 'dark' }).bg, '#0d0d0f', 'no link: this site\'s Auto record on a dark device');

        // Point 5. Daylight under Auto on both sides; the other tab, on a dark device, previewed Forest (dark). Forest is not
        // Daylight's dark half (theme-loader.js pairs Daylight with Violet Hour): not its colours, here or with nothing kept.
        const forestTry = { ...link(1000, 4000, 'daylight', 0, { scheme: 'auto' }, forestPaint), device: 'dark' };
        assert.deepStrictEqual(boot(auto, forestTry), { accent: '#7a4ddb', bg: '#ffffff', theme: 'daylight', referrer: from.referrer }, 'Auto, a dark preview of another theme: not taken for Daylight\'s dark half');
        assert.strictEqual(boot({}, forestTry).bg, '', 'nothing kept here, Auto, a dark preview of another theme: not its colours');
        assert.strictEqual(boot({}, { ...link(1000, 4000, 'daylight', 0, { scheme: 'auto' }, preview), device: 'dark' }).bg, '#0d0d0f', 'nothing kept here, Auto, Daylight\'s dark half: the link\'s');
        // A theme without a pair (a custom one) follows the device with the default's half: that record is its other half.
        // A link's custom theme is its record itself (theme-loader.js adoptLook: the record's colour values, more than 8 of
        // them, become the theme's variables), so the record is a whole one, as theme-loader.js writes it.
        const full = (accent, bg, mode, id, more = {}) => ({ k: KEYS.map((k) => ({ '--accent': accent, '--bg-primary': bg, '--color-scheme': mode }[k] || '#808080')), a: { 'data-theme': id, 'data-theme-mode': mode, ...more } });
        const custom = { ...link(1000, 4000, 'my-teal', 1, { scheme: 'auto' }, full('#8b5cf6', '#0b0b12', 'dark', 'vibe')), device: 'dark' };
        assert.strictEqual(boot({}, custom).bg, '#0b0b12', 'a custom theme under Auto on a dark device: the default\'s dark half, the link\'s');
        assert.strictEqual(boot({}, { ...link(1000, 4000, 'my-teal', 1, { scheme: 'auto' }, half('#8b5cf6', '#0b0b12', 'dark', 'vibe')), device: 'dark' }).bg, '', 'a custom theme\'s record with too few colours: theme-loader.js does not take it, nor does the boot');

        // The review of 39dc2af5, point 3. Daylight saved on Img under Auto, painted in its dark half on a dark device. On
        // another site a customised Forest saved later, on Auto, with Daylight previewed (?ov-try=: that tab paints Daylight
        // as it is). theme-loader.js on Img takes the link's custom Forest with the record's colours for its variables and,
        // Forest being dark like the device, paints them: white. Not Img's Violet Hour.
        const daylightTry = full('#7a4ddb', '#ffffff', 'light', 'daylight', { 'data-ov-trying': 'daylight' });
        const customForest = { ...link(4000, 1000, 'forest', 1, { scheme: 'auto' }, daylightTry), device: 'dark' };
        assert.deepStrictEqual(boot(img, customForest), { accent: '#7a4ddb', bg: '#ffffff', theme: 'forest', referrer: from.referrer }, 'a link\'s newer custom Forest carrying a Daylight preview: the colours theme-loader.js adopts for it');
        assert.strictEqual(boot(img, { ...link(500, 1000, 'forest', 1, { scheme: 'auto' }, daylightTry), device: 'dark' }).bg, '#0d0d0f', 'the same custom Forest picked earlier there: Img\'s own Violet Hour');
        // A custom theme that tab painted as the default's half under a season: the loader adopts those colours as the
        // custom theme's own (no season on a custom theme), so a season since over does not stop them.
        const seasonal = { ...full('#5eead4', '#0a1a2a', 'dark', 'frost', { 'data-ov-season': 'winter' }), u: 1 };
        const r3 = boot({}, { ...link(1000, 4000, 'my-teal', 1, { scheme: 'auto' }, seasonal), device: 'dark' });
        assert.deepStrictEqual([r3.bg, r3.theme], ['#0a1a2a', 'my-teal'], 'a custom theme painted under a season that is over: its colours, as the custom theme');

        // The review of e9170c41, point 3. Daylight saved on Img on manual, its storage readable but full. A link from a tab
        // previewing Dracula, its custom Forest picked later: theme-loader.js (adoptLook) cannot write that custom theme
        // (cacheLocally's write is refused) and paints Daylight from storage. The first paint is Daylight, not Dracula.
        const dracula = full('#bd93f9', '#282a36', 'dark', 'dracula', { 'data-ov-trying': 'dracula' });
        const imgManual = { ...manual, ov_theme: JSON.stringify({ id: 'daylight', variables: { '--accent': '#7a4ddb', '--bg-primary': '#ffffff', '--color-scheme': 'light' }, at: 1000 }) };
        const forestDracula = { ...link(4000, 1000, 'forest', 1, { scheme: 'manual' }, dracula), device: 'dark' };
        assert.deepStrictEqual(boot(imgManual, { ...forestDracula, quota: 'full' }), { accent: '#7a4ddb', bg: '#ffffff', theme: 'daylight', referrer: from.referrer }, 'storage full, a link\'s newer custom Forest: the Daylight theme-loader.js keeps');
        assert.deepStrictEqual(Object.keys(boot.left).sort(), Object.keys(imgManual).sort(), 'storage full: the probe leaves nothing behind');
        assert.strictEqual(boot(imgManual, forestDracula).bg, '#282a36', 'storage with room, the same link: the colours adoptLook writes for the custom Forest');
        assert.deepStrictEqual(boot.left, imgManual, 'storage with room: the probe leaves nothing behind');
        // Room for less than the custom theme: the same as full. Room for exactly the write: taken.
        const need = JSON.stringify({ id: 'forest', slug: 'forest', variables: Object.fromEntries(KEYS.map((k, i) => [k, dracula.k[i]])), at: 4000, custom: true }).length - imgManual.ov_theme.length;
        const used = Object.keys(imgManual).reduce((n, k) => n + k.length + imgManual[k].length, 0);
        assert.strictEqual(boot(imgManual, { ...forestDracula, quota: used + need - 1 }).bg, '#ffffff', 'one character short of the custom theme\'s write: Daylight');
        assert.strictEqual(boot(imgManual, { ...forestDracula, quota: used + need }).bg, '#282a36', 'room for the custom theme\'s write exactly: the link\'s');
        // The same cause for a built-in and for the display: a newer Dracula link on a full storage keeps Daylight; with no
        // theme kept here the loader shows it all the same (the ov_theme_id cookie cacheLocally sets), so its colours.
        const draculaLink = { ...link(4000, 1000, 'dracula', 0, { scheme: 'manual' }, full('#bd93f9', '#282a36', 'dark', 'dracula')), device: 'dark' };
        assert.strictEqual(boot(imgManual, { ...draculaLink, quota: 'full' }).bg, '#ffffff', 'storage full, a newer built-in Dracula: the Daylight kept here');
        assert.strictEqual(boot(imgManual, draculaLink).bg, '#282a36', 'storage with room, a newer built-in Dracula: the link\'s');
        const noTheme = { ov_paint: imgManual.ov_paint, ov_display: imgManual.ov_display };
        assert.strictEqual(boot(noTheme, { ...draculaLink, quota: 'full' }).bg, '#282a36', 'storage full, no theme kept here, a newer built-in: the link\'s (the cookie)');
        assert.strictEqual(boot(noTheme, { ...forestDracula, quota: 'full' }).bg, '', 'storage full, no theme kept here, a newer custom theme: not its colours');
        const bigger = link(500, 4000, 'daylight', 0, { scheme: 'manual', text: '125' }, { ...half('#7a4ddb', '#ffffff', 'light', 'daylight'), ts: '1.25', a: { 'data-theme': 'daylight', 'data-ov-text': '125' } });
        assert.strictEqual(boot(imgManual, bigger).scale, '1.25', 'a newer display at 125%: the link\'s text size');
        assert.strictEqual(boot(imgManual, { ...bigger, quota: 'full' }).scale, '', 'storage full, a newer display: this site\'s text size, as the loader keeps it');
        assert.strictEqual(boot(imgManual, { ...bigger, quota: 'full' }).text, '', 'storage full, a newer display: no 125% mark');

        // The review of e9170c41, point 4. A light device; Daylight saved on Img on Auto. A link's newer custom Forest, from
        // a tab on Auto that showed Forest's light half, Meadow. theme-loader.js adopts the custom Forest (dark) and, Auto on
        // a light device, paints its light half, the built-in Meadow: the colours that record carries.
        const meadow = full('#2f855a', '#f2f8f0', 'light', 'meadow');
        const imgAuto = { ...imgManual, ov_display: JSON.stringify({ scheme: 'auto', at: 3000 }) };
        const forestMeadow = { ...link(4000, 1000, 'forest', 1, { scheme: 'auto' }, meadow), device: 'light' };
        assert.deepStrictEqual(boot(imgAuto, forestMeadow), { accent: '#2f855a', bg: '#f2f8f0', theme: 'meadow', referrer: from.referrer }, 'a light device, a link\'s newer custom Forest shown as Meadow: Meadow, as theme-loader.js paints it');
        assert.strictEqual(boot(imgAuto, forestMeadow).scheme, 'light', 'Meadow\'s colour scheme');
        // Another light record (a Cloud preview) is not Forest's light half: not its colours.
        const cloudTry = { ...link(4000, 1000, 'forest', 1, { scheme: 'auto' }, full('#1d4ed8', '#f4f7fb', 'light', 'cloud', { 'data-ov-trying': 'cloud' })), device: 'light' };
        assert.notStrictEqual(boot(imgAuto, cloudTry).bg, '#f4f7fb', 'a light device, a custom Forest carrying a Cloud preview: not the preview\'s colours');
        // A dark record of the custom Forest on that light device is not Meadow either: not its colours.
        assert.notStrictEqual(boot(imgAuto, { ...link(4000, 1000, 'forest', 1, { scheme: 'auto' }, full('#4ade80', '#0f1a14', 'dark', 'forest')), device: 'light' }).bg, '#0f1a14', 'a light device, a custom Forest painted dark: not those colours');
        // A custom theme without a pair takes its mode from its colours: light ones on a light device are painted as it.
        const tealLight = { ...link(4000, 1000, 'my-teal', 1, { scheme: 'auto' }, full('#0f766e', '#f0fdfa', 'light', 'vibe')), device: 'light' };
        assert.deepStrictEqual([boot(imgAuto, tealLight).bg, boot(imgAuto, tealLight).theme], ['#f0fdfa', 'my-teal'], 'a light device, a light custom theme without a pair: its colours, as itself');

        // The review of c18500e1, point 2. A dark device; Daylight saved on Img under Auto, its display the whole record
        // theme-loader.js writes, painted in its dark half; two characters of storage free. A link from a site with an older
        // Forest pick and a newer manual display: auto to manual is two characters more, so the loader writes it and paints
        // Daylight as it is, white. The boot measures that very record, not the longest display record there could be.
        const room = (store, n) => Object.keys(store).reduce((m, k) => m + k.length + store[k].length, 0) + n;
        const wholeAuto = loader({}, { ...link(0, 3000, 'vibe', 0, { scheme: 'auto' }) }).ov_display;
        const imgWhole = { ...tools, ov_display: wholeAuto };
        assert.ok(wholeAuto.length > 100 && JSON.parse(wholeAuto).scheme === 'auto', `the loader writes a whole display record (${wholeAuto})`);
        for (const [free, scheme, bg] of [[2, 'manual', '#ffffff'], [1, 'auto', '#0d0d0f']]) {
            const opts = { ...TOOLS_FOREST.opts, quota: room(imgWhole, free) };
            assert.strictEqual(JSON.parse(loader(imgWhole, opts).ov_display).scheme, scheme, `${free} free: theme-loader.js leaves the display ${scheme}`);
            assert.strictEqual(boot(imgWhole, opts).bg, bg, `${free} free, a link's newer manual display: ${bg}, what theme-loader.js paints`);
            assert.deepStrictEqual(boot.left, imgWhole, `${free} free: the probe leaves nothing behind`);
        }
        // The record holds a zone the loader takes (a 30-letter one) and drops one it does not: measured as it writes them.
        for (const tz of ['America/Argentina/Buenos_Aires', 'Not/A_Zone']) {
            const opts = { ...link(500, 4000, 'forest', 0, { scheme: 'manual', tz }, forestPaint), device: 'dark' };
            const need = loader(imgWhole, opts).ov_display.length - wholeAuto.length;
            assert.strictEqual(JSON.parse(loader(imgWhole, { ...opts, quota: room(imgWhole, need) }).ov_display).scheme, 'manual', `tz ${tz}: room for exactly the loader's write`);
            assert.strictEqual(boot(imgWhole, { ...opts, quota: room(imgWhole, need) }).bg, '#ffffff', `tz ${tz}, room for exactly the display's write: Daylight as it is`);
            assert.strictEqual(boot(imgWhole, { ...opts, quota: room(imgWhole, need - 1) }).bg, '#0d0d0f', `tz ${tz}, one character short: this site's Auto`);
        }
        // The same cause for a built-in: a newer Ocean Deep link on Img's manual Daylight, room for exactly its write.
        const ocean = { ...link(4000, 1000, 'ocean-deep', 0, { scheme: 'manual' }, full('#00bcd4', '#0a1215', 'dark', 'ocean-deep')), device: 'dark' };
        const oceanNeed = loader(imgManual, ocean).ov_theme.length - imgManual.ov_theme.length;
        assert.strictEqual(JSON.parse(loader(imgManual, { ...ocean, quota: room(imgManual, oceanNeed) }).ov_theme).id, 'ocean-deep', 'room for exactly the built-in: theme-loader.js writes it');
        assert.strictEqual(boot(imgManual, { ...ocean, quota: room(imgManual, oceanNeed) }).bg, '#0a1215', 'room for exactly the built-in\'s write: the link\'s Ocean Deep');
        assert.strictEqual(JSON.parse(loader(imgManual, { ...ocean, quota: room(imgManual, oceanNeed - 1) }).ov_theme).id, 'daylight', 'one character short: theme-loader.js keeps Daylight');
        assert.strictEqual(boot(imgManual, { ...ocean, quota: room(imgManual, oceanNeed - 1) }).bg, '#ffffff', 'one character short of the built-in\'s write: Daylight');

        // Point 3. Img keeps its own values under ov~ and ~ (the keys a probe could take). A link with both dates older
        // than Img's writes, probes and removes nothing; a newer one probes in a key Img does not hold and removes only it.
        const kept = { ...imgManual, 'ov~': 'saved', '~': 'mine' };
        boot(kept, { ...link(500, 500, 'forest', 1, { scheme: 'manual' }, dracula), device: 'dark' });
        assert.deepStrictEqual(boot.left, kept, 'a stale link: this site\'s storage as it was, ov~ included');
        const keptNeed = JSON.stringify({ id: 'forest', slug: 'forest', variables: Object.fromEntries(KEYS.map((k, i) => [k, dracula.k[i]])), at: 4000, custom: true }).length - kept.ov_theme.length;
        assert.strictEqual(boot(kept, { ...forestDracula, quota: room(kept, keptNeed) }).bg, '#282a36', 'ov~ and ~ held here, room for exactly the custom theme\'s write: the link\'s');
        assert.deepStrictEqual(boot.left, kept, 'a newer link: this site\'s storage as it was, ov~ and ~ included');
        assert.strictEqual(boot(kept, { ...forestDracula, quota: room(kept, keptNeed - 1) }).bg, '#ffffff', 'ov~ and ~ held here, one character short: Daylight');
        assert.deepStrictEqual(boot.left, kept, 'one character short: this site\'s storage as it was');
    }

    // The helper: once even when asked twice; anything that is not a page comes back as it was.
    const lb = require('openvibe-shared/look-boot');
    const page = fs.readFileSync(path.join(APPS, 'gateway', 'public', 'net.html'), 'utf8');
    assert.ok(OLD.test(page), 'the old script is in the file this test reads');
    assert.strictEqual(lookFirst(lookFirst(page, lb), lb), lookFirst(page, lb), 'twice is once');
    assert.strictEqual(lookFirst('{"ok":true}', lb), '{"ok":true}', 'not a page');
    assert.strictEqual(lookFirst(Buffer.from('x'), lb).toString(), 'x', 'a buffer passes untouched');

    // The gateway: the home, the A to Z list, search and the developers page (pages/site.js), and the net., dev. and codes pages.
    const app = express();
    app.use(require('../server/pages/site').createSiteRouter());
    const srv = http.createServer(app);
    await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
    try {
        for (const p of ['/', '/all-tools', '/search?q=png', '/developers']) {
            const r = await fetch(`http://127.0.0.1:${srv.address().port}${p}`);
            const html = await r.text();
            check(`gateway ${p}`, 'gateway', html);
            // Every inline script of its <head>, in order: Daylight as it is, the colours theme-loader.js paints.
            const got = boot(TOOLS_FOREST.store, TOOLS_FOREST.opts, headScripts(html));
            if (got.bg !== '#ffffff' || got.accent !== '#7a4ddb') bad.push(`gateway ${p}, Auto here in the dark half, a link's newer manual display: painted ${got.accent} on ${got.bg}, not Daylight's #7a4ddb on #ffffff`);
        }
    } finally { srv.close(); }
    const { renderTool } = require('../server/seo/render');
    for (const [file, sub] of [['net.html', 'dns'], ['net.html', 'net'], ['dev.html', 'dev'], ['dev.html', 'json'], ['codes.html', 'qr']]) {
        check(`gateway ${sub}`, 'gateway', renderTool(path.join(APPS, 'gateway', 'public', file), sub, null));
    }

    // The satellites, each through its own renderer.
    for (const a of ['img', 'audio', 'docs']) check(a, a, require(`../../${a}/server/seo`).renderIndex({}, `${a}.openvibe.tools`, `${a}.openvibe.tools`));
    check('yt', 'yt', require('../../yt/server/seo').renderIndex('yt.openvibe.tools'));
    for (const a of ['maps', 'food']) {
        const f = require(`../../${a}/server/frame`);
        check(`${a} (cached)`, a, f.renderIndex());
        check(`${a} (fresh)`, a, f.renderFrame());
        check(`${a} (custom domain)`, a, f.renderIndex(`${a}.example.org`));
    }
    const text = require('../../text/server/seo');
    const { HOSTNAME_MAP } = require('../../text/server/hosts');
    const files = [...new Set(Object.values(HOSTNAME_MAP))];
    for (const file of files) {
        const host = Object.keys(HOSTNAME_MAP).find((h) => HOSTNAME_MAP[h] === file);
        check(`text ${file}`, 'text', text.renderPage(file, host, HOSTNAME_MAP));
    }
    assert.ok(files.length >= 30, `the text pages: ${files.length}`);

    // The raw .html files (GET /index.html, /net.html…), each app as its server mounts them: lookPages() in front of
    // express.static, never the raw file with the old script (the review of 0175c02c, point 4).
    const RAW = { gateway: {}, img: {}, audio: {}, docs: {}, yt: {}, text: {}, maps: { extensions: true } };
    for (const [a, opts] of Object.entries(RAW)) {
        const src = fs.readFileSync(path.join(APPS, a, 'server', 'index.js'), 'utf8');
        const mount = src.indexOf("lookPages(path.join(__dirname, '..', 'public'), require('openvibe-shared/look-boot')");
        const stat = src.indexOf("express.static(path.join(__dirname, '..', 'public')");
        if (mount < 0 || mount > stat) bad.push(`${a}: server/index.js does not mount lookPages() in front of its public files`);
        const pub = path.join(APPS, a, 'public');
        const raw = express();
        raw.use(lookPages(pub, lookBootOf(a), opts));
        raw.use(express.static(pub, { index: false, extensions: opts.extensions ? ['html'] : false }));
        const s = http.createServer(raw);
        await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
        try {
            const htmls = fs.readdirSync(pub).filter((f) => f.endsWith('.html'));
            assert.ok(htmls.length, `${a}: html files`);
            for (const f of htmls) {
                for (const u of opts.extensions ? [`/${f}`, `/${f.slice(0, -5)}`] : [`/${f}`]) {
                    const r = await fetch(`http://127.0.0.1:${s.address().port}${u}`);
                    assert.strictEqual(r.status, 200, `${a} ${u}`);
                    check(`${a} raw ${u}`, a, await r.text());
                }
            }
            assert.strictEqual((await fetch(`http://127.0.0.1:${s.address().port}/nope.html`)).status, 404, `${a}: an unknown page is still a 404`);
        } finally { s.close(); }
    }

    // A render failure: img, audio and docs send the raw index.html, still with the look first.
    for (const a of ['img', 'audio', 'docs']) {
        const failing = express();
        failing.use((req, _res, next) => { Object.defineProperty(req, 'ctx', { get() { throw new Error('render failure'); } }); next(); });
        failing.get('/', require(`../../${a}/server/seo`).sendIndex);
        const s = http.createServer(failing);
        await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
        const err = console.error; console.error = () => {};
        try {
            const r = await fetch(`http://127.0.0.1:${s.address().port}/`);
            assert.strictEqual(r.status, 200, `${a}: the fallback`);
            const html = await r.text();
            assert.ok(!/<link rel="canonical"/.test(html), `${a}: this is the fallback, not the rendered page`);
            check(`${a} fallback`, a, html);
        } finally { console.error = err; s.close(); }
    }

    assert.deepStrictEqual(bad, [], bad.join('\n'));
    assert.deepStrictEqual(headBad, [], `a later script in <head> paints over the boot:\n${headBad.join('\n')}`);
    console.log(`look-first: ${pages} pages over the gateway and ${SATELLITES.length} satellites (rendered, raw and fallback) start with look-boot, once, before any stylesheet; its guards hold`);
})().catch((e) => { console.error(e); process.exit(1); });
