'use strict';
const assert = require('node:assert/strict');
const h = require('openvibe-shared/browser-harness');
const { start } = require('./helpers/home-arrow-fixture');

(async () => {
    const fixture = await start({ top: ['dns', 'case', 'fancy', 'mergepdf'].map(tool => ({ tool, opens: 12 })) });
    let browser;
    try {
        browser = await h.launch({});
        for (const width of [390, 1280]) for (const theme of ['dark', 'light']) {
            const context = await browser.newContext();
            const page = await h.openPage(browser, context, { width, height: 900 });
            await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
            await page.goto(fixture.url);
            await page.evaluate("document.querySelector('label[for=fold-top-open]').click(); document.fonts.ready.then(() => true)");
            await page.settle({ minMs: 300, maxMs: 1000 });
            const cards = await page.evaluate(`(() => [...document.querySelectorAll('#fold-top .tool')].map(link => {
                const glyph = link.firstElementChild.getBoundingClientRect();
                const words = link.querySelector('.tool-t').getBoundingClientRect();
                return { width: glyph.width, height: glyph.height,
                    dy: glyph.y + glyph.height / 2 - words.y - words.height / 2 };
            }))()`);
            assert.equal(cards.length, 4, 'popular section renders four populated cards, including multiline descriptions');
            for (const card of cards) {
                assert.equal(card.width, 36);
                assert.equal(card.height, 36);
                assert(Math.abs(card.dy) <= 1, width + ' ' + theme + ': icon follows the middle of its text column');
            }
            const before = await page.evaluate("document.querySelector('#fold-top .tool').getBoundingClientRect().y");
            await page.evaluate("document.querySelector('#fold-top .tool').focus({ preventScroll: true })");
            await page.settle({ minMs: 300, maxMs: 500 });
            const after = await page.evaluate("document.querySelector('#fold-top .tool').getBoundingClientRect().y");
            assert(Math.abs(after - before) <= 0.1, 'focusing a card keeps it on its row');
            await page.close();
            await context.dispose();
        }
        console.log('Populated tool cards centre their icon beside the text column and keep their row on focus');
    } finally {
        if (browser) await browser.close();
        await fixture.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
