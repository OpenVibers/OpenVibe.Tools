'use strict';
const assert = require('node:assert/strict');
const h = require('openvibe-shared/browser-harness');
const { start } = require('./helpers/home-arrow-fixture');
(async () => {
    const fixture = await start();
    let browser;
    try {
        browser = await h.launch({});
        for (const width of [390, 1280]) for (const theme of ['dark', 'light']) {
            const context = await browser.newContext();
            const page = await h.openPage(browser, context, { width, height: 900 });
            await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
            await page.goto(fixture.url);
            await page.settle({ minMs: 300, maxMs: 1000 });
            const result = await page.evaluate(`(() => {
                const arrows = [...document.querySelectorAll('.start-go,.promo-foot a')].map(link => {
                    const glyph = link.querySelector('svg').getBoundingClientRect();
                    const label = link.querySelector('.home-action-label').getBoundingClientRect();
                    return { width: glyph.width, height: glyph.height,
                        dy: glyph.y + glyph.height / 2 - label.y - label.height / 2 };
                });
                return { arrows, overflow: document.documentElement.scrollWidth - innerWidth };
            })()`);
            if (width < 700) {
                // promo-touch-target: on a touch pointer the Fancy Text link is one contiguous hit area at least 44px tall.
                const touch = await page.evaluate(`(() => {
                    const link = document.querySelector('.promo-foot a');
                    link.scrollIntoView({ block: 'center' });
                    const box = link.getBoundingClientRect();
                    const x = box.x + Math.min(box.width / 2, 40);
                    const hits = y => link.contains(document.elementFromPoint(x, y));
                    const mid = box.y + box.height / 2;
                    let top = mid, bottom = mid;
                    while (top > mid - 80 && hits(top - 0.5)) top -= 0.5;
                    while (bottom < mid + 80 && hits(bottom + 0.5)) bottom += 0.5;
                    return { coarse: matchMedia('(pointer: coarse)').matches, centred: hits(mid), height: bottom - top + 0.5 };
                })()`);
                assert(touch.coarse, width + ' ' + theme + ': the phone run emulates a touch pointer');
                assert(touch.centred, width + ' ' + theme + ': the Fancy Text link is reachable at its centre');
                assert(touch.height >= 44, width + ' ' + theme + ': Fancy Text hit height ' + touch.height + 'px, expected at least 44');
            }
            assert.equal(result.arrows.length, 5, 'demo and all four start cards keep their action arrows');
            assert(result.overflow <= 1, 'home fits the viewport');
            for (const arrow of result.arrows) {
                assert.equal(arrow.width, 16);
                assert.equal(arrow.height, 16);
                assert(Math.abs(arrow.dy) <= 1, width + ' ' + theme + ': action arrow follows its label');
            }
            await page.close();
            await context.dispose();
        }
        console.log('home action arrows have equal cells centred beside their labels');
    } finally {
        if (browser) await browser.close();
        await fixture.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
