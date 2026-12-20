'use strict';
/**
 * SEO titles (M6-1): what people search for must survive into the <title> search engines show.
 * seo.headTags clips titles at 60 characters on a word boundary, so a family page titled
 * "Name: tagline" must fit name + tagline in 60 or the searched words are cut off mid-thought.
 * The static text-tool pages carry hand-written titles (server/seo.js reuses them at serve time),
 * so each must also fit 60. The maps and food hubs must carry WebApplication JSON-LD like every
 * other satellite page gets stamped at serve time.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

(async () => {
    let failed = 0;
    const check = (name, fn) => {
        try { fn(); console.log(`  ✓ ${name}`); }
        catch (e) { failed++; console.log(`  ✗ ${name}\n      ${e.message}`); }
    };

    const { FAMILIES } = require('../server/registry/families');
    check('family page titles (name: tagline) fit 60 characters unclipped', () => {
        for (const f of FAMILIES) {
            const title = `${f.name}: ${f.tagline}`;
            assert.ok(title.length <= 60, `${f.name}: "${title}" is ${title.length} chars`);
        }
    });

    const textPublic = path.join(__dirname, '..', '..', 'text', 'public');
    check('every text tool <title> fits 60 characters', () => {
        for (const file of fs.readdirSync(textPublic).filter((f) => f.endsWith('.html')).sort()) {
            const html = fs.readFileSync(path.join(textPublic, file), 'utf8');
            const title = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
            assert.ok(title.length > 0 && title.length <= 60, `${file}: "${title}" is ${title.length} chars`);
        }
    });

    // Maps is served as this static file. Food's file is the source the frame stamps at serve time
    // when the app's redirect to OpenVibe.Food is off (OV_FOOD_PUBLIC_URL=''); by default / 301s to
    // OpenVibe.Food, which supplies its own head. The served behaviour is pinned in
    // apps/food/test/frame.test.js (default and custom canonical hosts).
    check('maps hub and the food frame source carry WebApplication JSON-LD with a feature list', () => {
        for (const app of ['maps', 'food']) {
            const html = fs.readFileSync(path.join(__dirname, '..', '..', app, 'public', 'index.html'), 'utf8');
            const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
            const appLd = blocks.find((b) => b['@type'] === 'WebApplication');
            assert.ok(appLd, `${app}: no WebApplication JSON-LD`);
            assert.ok(Array.isArray(appLd.featureList) && appLd.featureList.length >= 3, `${app}: featureList`);
            assert.ok(html.includes('property="og:title"') && html.includes('https://openvibe.tools'), `${app}: OG tags name the network`);
        }
    });

    check('text tool structured data carries a feature list (runs in the browser, no sign-up)', () => {
        const seo = fs.readFileSync(path.join(__dirname, '..', '..', 'text', 'server', 'seo.js'), 'utf8');
        assert.ok(/featureList/.test(seo), 'text server/seo.js stamps no featureList');
    });

    // Follow-up to #566: the maps/food static heads carried older twitter:title
    // values that disagreed with their og:title, and the reader's plain-text
    // output mode was labelled with the generic 'Text'.
    check('maps and food twitter:title matches og:title', () => {
        for (const app of ['maps', 'food']) {
            const html = fs.readFileSync(path.join(__dirname, '..', '..', app, 'public', 'index.html'), 'utf8');
            const og = (html.match(/<meta property="og:title" content="([^"]*)"/) || [])[1];
            const tw = (html.match(/<meta name="twitter:title" content="([^"]*)"/) || [])[1];
            assert.ok(og && tw, `${app}: og:twitter titles present`);
            assert.strictEqual(tw, og, `${app}: twitter:title "${tw}" != og:title "${og}"`);
        }
    });

    check('the reader plain-text mode is labelled Plain text, not generic Text', () => {
        const { CATALOG } = require('../server/seo/catalog');
        const modes = CATALOG.get('read') && CATALOG.get('read').modes;
        assert.ok(Array.isArray(modes), 'read modes present');
        assert.ok(modes.includes('Plain text'), `modes: ${modes.join(', ')}`);
        assert.ok(!modes.includes('Text'), 'generic Text label still present');
    });

    if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
    console.log('\nall passed');
})().catch((e) => { console.error(e); process.exit(1); });
