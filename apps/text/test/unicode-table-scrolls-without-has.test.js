'use strict';
// The character table scrolls sideways inside the answer's place on a phone (12-29). That scroll used to hang off
// `.ovk-tool-out:has(> .char-table)`, and a browser without :has() (Safari < 15.4, Firefox < 121) drops a rule whose
// selector it cannot parse, so on an old phone the wide table was clipped by the page (body overflow-x: hidden) and
// its right-hand columns could not be reached. The answer's place on this page holds only this table (the frame's
// browser glue moves #output straight into it), so the scroll is unconditional: no :has(), at any width.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'unicode.html'), 'utf8');
const style = (html.match(/<style>([\s\S]*?)<\/style>/) || [])[1] || '';
assert.ok(style, 'the page carries its own styles');

// One level of @media is all this page uses: unwrap it, then read plain selector { declarations } rules.
function unwrapMedia(css) {
    let out = '';
    let i = 0;
    for (;;) {
        const m = /@media[^{]+\{/.exec(css.slice(i));
        if (!m) return out + css.slice(i);
        out += css.slice(i, i + m.index);
        let depth = 1;
        let j = i + m.index + m[0].length;
        const bodyStart = j;
        while (j < css.length && depth > 0) {
            if (css[j] === '{') depth++;
            else if (css[j] === '}' && --depth === 0) break;
            j++;
        }
        out += css.slice(bodyStart, j);
        i = j + 1;
    }
}
const rules = [...unwrapMedia(style.replace(/\/\*[\s\S]*?\*\//g, '')).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map((m) => ({ selector: m[1].trim(), body: m[2] }));

// What an old browser keeps: it drops every rule whose selector uses :has(), sight unseen.
const kept = rules.filter((r) => !r.selector.includes(':has('));
const scroll = kept.find((r) => r.selector === '.ovk-tool-out' && /overflow-x:\s*auto\b/.test(r.body));
assert.ok(scroll, 'a browser without :has() still gets overflow-x: auto on .ovk-tool-out, where the table sits');
assert.ok(!rules.some((r) => r.selector.includes(':has(') && /overflow-x:\s*auto\b/.test(r.body)),
    'no overflow-x rule is gated on :has(), which old browsers drop whole');

console.log('unicode-table-scrolls-without-has: the character table scrolls inside its box even where :has() is unknown: passed');
