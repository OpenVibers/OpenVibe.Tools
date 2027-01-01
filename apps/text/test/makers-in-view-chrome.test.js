'use strict';
// Picture makers on a phone: what you make stays in view while you change it (12-31 at 390 px on Badge: the picture
// was below every setting, so nobody saw what a slider did; the shape buttons were 32 px high; with a pill chosen the
// Padding row stuck to the shape buttons). In real Chrome against the real text app, at 390 px (touch) and 1280 px:
//   • the last setting of each maker is changed the way a person reaches it (it takes the focus, the page scrolls to it)
//     and then the picture is whole on the screen, nothing covers it, and nothing covers the setting either;
//   • on a phone Download is in the lower half of the screen, where the thumb is; nothing scrolls sideways at 320 or 390 px;
//   • the shape, preset, position and size buttons are 44 px on touch, say which one is chosen with aria-pressed and a
//     mark (not colour alone), and Enter chooses one; Badge's rows keep the same space whatever is hidden.
//   node apps/text/test/makers-in-view-chrome.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startApp } = require('../../_shared/test/spawn');
let h;
try { h = require('openvibe-shared/browser-harness'); } catch { h = null; }

// Each maker and the setting at the bottom of its settings (wordmark's pictures are its cards, under its settings).
const MAKERS = [
    { host: 'badge', control: '#strokeWidth', value: '4' },
    { host: 'title', control: '#padding', value: '90' },
    { host: 'transparent', control: '#color', value: '#3498db' },
    { host: 'watermark', control: '#wmPadding', value: '60' },
    { host: 'thumbnail', control: '.size-pill:last-child', key: true },
    { host: 'logo', control: '.preset-btn:last-child', key: true },
    { host: 'wordmark', control: '#fontWeight', value: '900', picture: '#grid canvas' },
];

// Reads where things are once the page has stopped scrolling and the navbar and the picture have stopped moving (the bar
// steps away while one scrolls down a phone page, and the picture takes its place). The page scrolls instantly here, not
// smoothly as html's scroll-behavior has it: a smooth scroll that had not yet moved a frame looked settled at scrollY 0 on
// a busy machine, so the setting read as off the screen. It ends at the same place either way.
const SETTLED = `new Promise((ok) => { let y = -1, n = 0; const tick = () => { const moving = document.getAnimations().some((a) => a instanceof CSSTransition && a.playState === 'running');
    if (scrollY === y && !moving && ++n > 3) return ok(); if (scrollY !== y || moving) n = 0; y = scrollY; requestAnimationFrame(tick); }; tick(); })`;
const LOOK = (m) => `(async () => {
    await ${SETTLED};
    const m = ${JSON.stringify(m)};
    const de = document.documentElement, vh = innerHeight, vw = de.clientWidth;
    const nav = document.querySelector('.openvibe-navbar');
    const navBottom = nav ? Math.max(0, nav.getBoundingClientRect().bottom) : 0;
    const inView = (r) => r.width > 0 && r.top >= navBottom - 1 && r.bottom <= vh + 1 && r.left >= -1 && r.right <= vw + 1;
    const onTop = (el) => { const r = el.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!at && (el.contains(at) || at.contains(el)); };
    const el = document.querySelector(m.control);
    const shown = el.getBoundingClientRect().width > 2 ? el : (el.closest('.ovcp') || el.nextElementSibling);
    const pics = m.picture ? [...document.querySelectorAll(m.picture)] : [document.querySelector('.maker-pic') || document.querySelector('canvas').parentElement];
    const pic = pics.find((p) => inView(p.getBoundingClientRect()) && onTop(p));
    const canvas = !m.picture && pics[0].querySelector('canvas:not([style*="none"])');
    const inside = (a, b) => a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
    const get = document.querySelector('.maker-get .btn-primary');
    return {
        picture: !!pic, settingFree: inView(shown.getBoundingClientRect()) && onTop(shown),
        wholeCanvas: !canvas || inside(canvas.getBoundingClientRect(), pics[0].getBoundingClientRect()),
        download: get ? { top: Math.round(get.getBoundingClientRect().top), bottom: Math.round(get.getBoundingClientRect().bottom), free: onTop(get), vh } : null,
    };
})()`;

(async () => {
    if (process.env.OV_SKIP_BROWSER === '1' || !h || !h.findChrome()) {
        if (process.env.OV_REQUIRE_BROWSER === '1') throw new Error('makers-in-view-chrome requires Chrome');
        console.log('makers-in-view-chrome: skipped (no Chrome)');
        return;
    }
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ov-makers-view-'));
    const app = await startApp('text', { DATA_DIR: data });
    const b = await h.launch({ tmpDir: data, args: ['--host-resolver-rules=MAP *.openvibe.tools 127.0.0.1'] });
    const open = async (host, width) => {
        const p = await h.openPage(b, await b.newContext(), { width, height: width < 700 ? 844 : 900, block: ['https://*'] });
        // Plain http on a test host: the CSP's upgrade-insecure-requests would send every asset to https.
        await p.send('Page.setBypassCSP', { enabled: true });
        await p.goto(`http://${host}.openvibe.tools:${app.port}/`, { quietMs: 300, maxMs: 20000 });
        // goto stops waiting after maxMs with the page still loading (a busy machine): its styles then were not all in, the
        // setting had no scroll to make and was measured where the finished page no longer has it. Wait for the page itself.
        await p.evaluate(`new Promise((ok) => document.readyState === 'complete' ? ok() : addEventListener('load', () => ok(), { once: true })).then(() => document.fonts.ready).then(() => {
            document.documentElement.style.scrollBehavior = 'auto'; })`);
        return p;
    };
    const press = async (p, key) => {
        const k = key === 'Enter' ? { key, code: key, windowsVirtualKeyCode: 13, text: '\r' } : { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' };
        await p.send('Input.dispatchKeyEvent', { type: 'keyDown', ...k });
        await p.send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
    };
    const problems = [];
    try {
        for (const width of [390, 1280]) {
            for (const m of MAKERS) {
                const p = await open(m.host, width);
                try {
                    // Reached as a person reaches it: it takes the focus and the page brings it into view.
                    await p.evaluate(`document.querySelector(${JSON.stringify(m.control)}).focus()`);
                    if (m.key) await press(p, 'Enter');
                    else await p.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(m.control)}); e.value = ${JSON.stringify(m.value)};
                        e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
                    const v = await p.evaluate(LOOK(m));
                    const at = `${m.host} at ${width}`;
                    if (!v.picture) problems.push(`${at}: the picture is not whole on the screen after the last setting changed`);
                    if (!v.settingFree) problems.push(`${at}: the setting is covered or off the screen`);
                    if (!v.wholeCanvas) problems.push(`${at}: the picture does not fit its box`);
                    if (width < 700 && !m.picture && !(v.download && v.download.free && v.download.bottom <= v.download.vh && v.download.top > v.download.vh / 2)) {
                        problems.push(`${at}: Download is not at the bottom of the screen (${JSON.stringify(v.download)})`);
                    }
                    if (m.key) {
                        const pressed = await p.evaluate(`[...document.querySelector(${JSON.stringify(m.control)}).parentElement.children].map((x) => x.getAttribute('aria-pressed')).join(',')`);
                        if (!/true$/.test(pressed) || (pressed.match(/true/g) || []).length !== 1) problems.push(`${at}: Enter did not choose the button (${pressed})`);
                    }
                    if (width < 700) {
                        // Touch targets and words on the choice buttons and sliders; the chosen one carries a mark.
                        const small = await p.evaluate(`[...document.querySelectorAll('.maker :is(.shape-pill, .preset-btn, .pos-btn, .size-pill, .quick-color), .maker input[type=range]')]
                            .map((e) => [e.dataset.shape || e.dataset.pos || e.textContent.trim() || e.id, e.getBoundingClientRect().height, parseFloat(getComputedStyle(e).fontSize)])
                            .filter(([, hgt, fs]) => hgt < 44 || fs < 12).map(([n, hgt, fs]) => n + ' ' + Math.round(hgt) + 'px/' + fs + 'px')`);
                        if (small.length) problems.push(`${at}: under 44 px or 12 px text: ${small.join(', ')}`);
                        const marks = await p.evaluate(`[...document.querySelectorAll('.maker [aria-pressed=true]')].map((e) => getComputedStyle(e, '::before').content)`);
                        if (marks.some((c) => !/\u2713/.test(c))) problems.push(`${at}: a chosen button has no mark: ${marks.join(' ')}`);
                    }
                } finally { await p.close(); }
            }
        }

        // Badge: the keys choose a shape, and the rows keep the same space whatever is hidden.
        {
            const p = await open('badge', 390);
            try {
                const gaps = `(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const pad = document.getElementById('padding').closest('.ctrl-row');
                    const rad = document.getElementById('radiusRow'); const shapes = r('#shapes');
                    return rad.offsetParent ? [Math.round(rad.getBoundingClientRect().top - shapes.bottom), Math.round(pad.getBoundingClientRect().top - rad.getBoundingClientRect().bottom)]
                        : [Math.round(pad.getBoundingClientRect().top - shapes.bottom)]; })()`;
                const before = await p.evaluate(gaps);
                await p.evaluate(`document.querySelector('[data-shape="pill"]').focus()`);
                await press(p, ' ');
                const pill = await p.evaluate(`document.querySelector('[data-shape="pill"]').getAttribute('aria-pressed') + ' ' + document.querySelector('[data-shape="roundedRect"]').getAttribute('aria-pressed')`);
                assert.strictEqual(pill, 'true false', 'Space on Pill chooses it and Rounded lets go');
                const after = await p.evaluate(gaps);
                assert.strictEqual(before.length, 2, 'Rounded shows its Radius row');
                assert.strictEqual(after.length, 1, 'a pill hides the Radius row');
                assert.ok(before[0] >= 8 && before[0] === before[1] && after[0] === before[0], `the same space between the rows: rounded ${before}, pill ${after}`);
                // Halfway down the settings, Download waits at the very bottom of the screen.
                await p.evaluate(`window.scrollTo(0, document.getElementById('padding').getBoundingClientRect().top + scrollY - 300)`);
                const mid = await p.evaluate(LOOK({ control: '#padding' }));
                assert.ok(mid.picture && mid.download && mid.download.free && mid.download.bottom >= mid.download.vh - 20 && mid.download.bottom <= mid.download.vh,
                    `halfway: the picture in view and Download at the bottom (${JSON.stringify(mid)})`);
            } catch (e) { problems.push(`badge: ${e.message.split('\n')[0]}`); } finally { await p.close(); }
        }

        // Nothing scrolls sideways on the smallest phones.
        for (const width of [320, 390]) {
            for (const m of MAKERS) {
                const p = await open(m.host, width);
                try {
                    const wide = await p.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth');
                    if (wide > 1) problems.push(`${m.host} at ${width}: ${wide} px sideways`);
                } finally { await p.close(); }
            }
        }
    } finally {
        await b.close().catch(() => {});
        await app.kill();
        fs.rmSync(data, { recursive: true, force: true });
    }
    assert.deepStrictEqual(problems, [], 'every maker keeps its picture in view');
    console.log(`makers-in-view-chrome: ${MAKERS.length} makers keep the picture in view at 390 and 1280 px`);
})().catch((e) => { console.error(e); process.exit(1); });
