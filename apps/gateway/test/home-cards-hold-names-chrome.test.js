'use strict';
// The cards hold their names (12-30). At 1280 px "The rest of OpenVibe" is five cards of about 220 px, and the name
// OpenVibe.Community ran out of its card on the right: a site's name now breaks after its dot when the card is too narrow.
// And a folded part of the home (the other sites, Questions, Recently shipped) kept a section's own top padding inside
// its fold, about 60 px between its heading and its first line on a wide screen: every heading of the home now sits the
// same few pixels above what it heads.
// In real Chrome with script off, at 390, 820, 1024, 1280 and 1920 px, dark and light, every fold opened: no text of a
// card is wider than its card, no heading is further than 20 px above its first line, and no sideways scroll; and each
// card's accessible name holds the site's name in plain words and then its line, with no dot inside a word (a screen
// reader pauses at one or says "dot").
//   node apps/gateway/test/home-cards-hold-names-chrome.test.js
const assert = require('assert');
const site = require('../server/pages/site');
const { start } = require('./helpers/home-arrow-fixture');
let h;
try { h = require('openvibe-shared/browser-harness'); } catch { h = null; }

// ── The HTML: a site's name may break after its dot ──
const html = site.pageIndex();
const net = html.split('<div class="net">')[1].split('</div>')[0];
assert.match(net, /<b>OpenVibe\.<wbr>[A-Z]/, 'the other sites\' names may break after the dot');
assert.ok(!/<b>OpenVibe\.[A-Z]/.test(net), 'no site name is one unbreakable word');
// The cards' names and lines as a person reads them (the page's own text, tags out), in the page's order.
const sites = [...net.matchAll(/<b>([\s\S]*?)<\/b><small>([\s\S]*?)<\/small>/g)].map((m) => [m[1].replace(/<[^>]+>/g, ''), m[2]]);
assert.ok(sites.length >= 5 && sites.every(([name]) => /^OpenVibe\.[A-Z][a-z]+$/.test(name)), `the other sites are named (${JSON.stringify(sites)})`);

const READ = `(() => {
    // Every fold open (on a phone and a tablet they start closed), so all the cards and headings are drawn.
    for (const t of document.querySelectorAll('.fold-toggle')) if (getComputedStyle(t.parentElement.querySelector('.fold-body')).display === 'none') t.click();
    for (const d of document.querySelectorAll('main details')) d.open = true;
    // A card's text: every line box of every text node in it, against the card's own box.
    const out = [];
    for (const card of document.querySelectorAll('main .tool')) {
        const box = card.getBoundingClientRect();
        if (!box.width) continue;
        const walk = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
            if (!n.textContent.trim()) continue;
            const range = document.createRange(); range.selectNodeContents(n);
            for (const r of range.getClientRects()) if (r.width && (r.left < box.left - 0.5 || r.right > box.right + 0.5)) out.push({ text: n.textContent.trim(), card: Math.round(box.width), over: Math.round(Math.max(box.left - r.left, r.right - box.right)) });
        }
        if (card.scrollWidth > card.clientWidth + 1) out.push({ text: card.textContent.trim().slice(0, 40), card: Math.round(box.width), over: card.scrollWidth - card.clientWidth });
    }
    // A heading's gap: from the bottom of its row to the top of the first thing drawn under it (a line of text, a card, a row).
    const gaps = [];
    for (const id of ['net-h', 'faq-h', 'shipped-h', 'lists-h']) {
        const hd = document.getElementById(id);
        if (!hd) continue;
        const row = hd.closest('.fold-h, .sec-h') || hd;
        const bottom = row.getBoundingClientRect().bottom;
        const scope = hd.closest('.fold-block, section') || row.parentElement;
        let first = null;
        for (const el of scope.querySelectorAll('p, summary, a, li, .tool, [role=radiogroup], h3')) {
            if (row.contains(el)) continue;
            const r = el.getBoundingClientRect();
            if (r.height && r.top >= bottom - 1) { first = r.top; break; }
        }
        if (first != null) gaps.push({ id, gap: Math.round(first - bottom) });
    }
    return { out, gaps, cards: document.querySelectorAll('main .net .tool').length, wide: document.documentElement.scrollWidth > document.documentElement.clientWidth };
})()`;

(async () => {
    if (process.env.OV_SKIP_BROWSER === '1' || !h || !h.findChrome()) {
        if (process.env.OV_REQUIRE_BROWSER === '1') throw new Error('home-cards-hold-names-chrome requires Chrome');
        console.log('home-cards-hold-names-chrome: HTML ok; browser part skipped (no Chrome)');
        return;
    }
    const fixture = await start();
    const b = await h.launch({});
    try {
        for (const width of [390, 820, 1024, 1280, 1920]) for (const theme of ['dark', 'light']) {
            const where = `${width}px ${theme}`;
            const ctx = await b.newContext();
            const p = await h.openPage(b, ctx, { width, height: 900, js: false, block: ['https://*'] });
            try {
                await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
                await p.goto(fixture.url, { quietMs: 300, maxMs: 20000 });
                await p.evaluate('document.fonts.ready.then(() => true)');
                const s = await p.evaluate(READ);
                assert.ok(s.cards >= 5, `${where}: the other sites are cards (${s.cards})`);
                assert.deepStrictEqual(s.out, [], `${where}: no card's text is wider than its card`);
                for (const g of s.gaps) assert.ok(g.gap >= 0 && g.gap <= 20, `${where}: #${g.id} sits ${g.gap} px above its first line (at most 20)`);
                assert.ok(s.gaps.some((g) => g.id === 'net-h'), `${where}: the other sites' heading is measured`);
                assert.strictEqual(s.wide, false, `${where}: no sideways scroll`);
                // How a screen reader is told each card: Chrome reads the <wbr> as a space, so without its label a card was
                // named "OpenVibe. Community Pastes, posts and people", the dot read as the end of a sentence (12-30). The
                // label says the name in plain words, then its line: a dot inside a word is a pause to VoiceOver and the
                // word "dot" to NVDA's eSpeak.
                await p.send('Accessibility.enable', {});
                const ax = await p.send('Accessibility.getFullAXTree', {});
                const isSite = new RegExp(`^OpenVibe\\s+(?:${sites.map(([name]) => name.split('.')[1]).join('|')})\\b`);
                const named = ax.nodes.filter((n) => n.role && n.role.value === 'link' && n.name && isSite.test(n.name.value)).map((n) => n.name.value);
                assert.deepStrictEqual(named, sites.map(([name, line]) => `${name.replace(/\.(?=[A-Za-z])/g, ' ')} ${line}`), `${where}: each site card is named by its name in plain words, then its line`);
                console.log(`home-cards-hold-names-chrome ${where}: ok (${s.gaps.map((g) => `${g.id} ${g.gap}`).join(', ')})`);
            } finally { await p.close(); await ctx.dispose(); }
        }
    } finally {
        await b.close();
        await fixture.close();
    }
    console.log('home-cards-hold-names-chrome: ok');
})().catch((e) => { console.error(e); process.exit(1); });
