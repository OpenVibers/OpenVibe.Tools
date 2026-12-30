'use strict';
const assert = require('node:assert/strict');
const h = require('openvibe-shared/browser-harness');
const { start } = require('./helpers/home-arrow-fixture');
const { pageFamily } = require('../server/pages/site');
const registry = require('../server/registry');

(async () => {
    // The tool cards' page: a category's (the home's most opened cards are rows of its one usage block since 12-30).
    const family = registry.get().families.find(f => f.id === 'dev');
    const fixture = await start({ page: () => pageFamily(family) });
    let browser;
    try {
        browser = await h.launch({});
        for (const width of [390, 1280]) for (const theme of ['dark', 'light']) {
            const context = await browser.newContext();
            const page = await h.openPage(browser, context, { width, height: 900 });
            await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
            await page.goto(fixture.url);
            await page.evaluate('document.fonts.ready.then(() => true)');
            await page.settle({ minMs: 300, maxMs: 1000 });
            const cards = await page.evaluate(`(() => [...document.querySelectorAll('.grid .tool')].slice(0, 4).map(link => {
                const glyph = link.firstElementChild.getBoundingClientRect();
                const words = link.querySelector('.tool-t').getBoundingClientRect();
                return { width: glyph.width, height: glyph.height,
                    dy: glyph.y + glyph.height / 2 - words.y - words.height / 2 };
            }))()`);
            assert.equal(cards.length, 4, 'the category renders populated cards, including multiline descriptions');
            for (const card of cards) {
                assert.equal(card.width, 36);
                assert.equal(card.height, 36);
                assert(Math.abs(card.dy) <= 1, width + ' ' + theme + ': icon follows the middle of its text column');
            }
            const before = await page.evaluate("document.querySelector('main .grid .tool').getBoundingClientRect().y");
            await page.evaluate("document.querySelector('main .grid .tool').focus({ preventScroll: true })");
            await page.settle({ minMs: 300, maxMs: 500 });
            const after = await page.evaluate("document.querySelector('main .grid .tool').getBoundingClientRect().y");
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
