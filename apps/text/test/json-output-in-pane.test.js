'use strict';
// A tool's output with its own label beside it stays in its pane (12-16, Codex's UI note #1439: the JSON Formatter's
// result moved into the frame's answer slot under the buttons, leaving "OUTPUT" over an empty right column). An output
// sitting straight in the box still moves to the answer slot, and a Markdown pane still stays.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, '..', '..', '_shared', 'public', 'tool-frame.js'), 'utf8');
const grab = (name) => {
    const m = src.match(new RegExp(`\\n    function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n    \\}\\n`));
    assert.ok(m, `tool-frame.js has ${name}()`);
    return m[0];
};

// Just enough of a page: elements with classes, children, closest() and the two selectors moveAnswer uses.
function el(tag, cls, id) {
    const e = { tagName: tag.toUpperCase(), classes: new Set((cls || '').split(/\s+/).filter(Boolean)), id: id || '', children: [], parentElement: null };
    e.classList = { add: (c) => e.classes.add(c) };
    e.append = (...kids) => { for (const k of kids) { if (k.parentElement) k.parentElement.children.splice(k.parentElement.children.indexOf(k), 1); k.parentElement = e; e.children.push(k); } };
    e.appendChild = (k) => { e.append(k); return k; };
    e.matches = (sel) => sel.split(',').map((s) => s.trim()).some((s) => (s.startsWith('.') ? e.classes.has(s.slice(1)) : s.startsWith('#') ? e.id === s.slice(1) : e.tagName === s.toUpperCase()));
    e.closest = (sel) => { for (let x = e; x; x = x.parentElement) if (x.matches(sel)) return x; return null; };
    e.all = () => e.children.flatMap((c) => [c, ...c.all()]);
    e.querySelector = (sel) => {
        if (sel.startsWith(':scope > ')) return e.children.find((c) => c.matches(sel.slice(9))) || null;
        return e.all().find((c) => c.matches(sel)) || null;
    };
    return e;
}
function page(build) {
    const body = el('body');
    const card = el('div', 'ovk-tool-card');
    const out = el('div', 'ovk-tool-out');
    body.append(card, out);
    const live = build(card);
    const document = { querySelector: (sel) => body.querySelector(sel) };
    const ctx = vm.createContext({ document });
    vm.runInContext(`${grab('inPane')}\n${grab('moveAnswer')}\nmoveAnswer();`, ctx);
    return { live, out };
}

// The JSON Formatter: Input and Output panes, each with its label.
{
    const { live, out } = page((card) => {
        const grid = el('div', 'json-grid');
        const inPane = el('div', 'json-pane'); inPane.append(el('label'), el('textarea', '', 'input'));
        const outPane = el('div', 'json-pane'); const o = el('div', 'json-output', 'output'); outPane.append(el('label'), o);
        grid.append(inPane, outPane); card.append(grid);
        return o;
    });
    assert.strictEqual(live.parentElement.classes.has('json-pane'), true, 'a labelled output stays beside its input');
    assert.strictEqual(out.children.length, 0, 'the answer slot stays empty (and hidden)');
    assert.ok(!out.classes.has('ovk-tool-out--live'));
}
// A plain tool: the output sits straight in the box and moves to the answer slot.
{
    const { live, out } = page((card) => { const o = el('div', '', 'output'); card.append(el('textarea', '', 'input'), o); return o; });
    assert.strictEqual(live.parentElement, out, 'a plain output moves to the answer slot');
    assert.ok(out.classes.has('ovk-tool-out--live'));
}
// The Markdown preview keeps its pane, as before.
{
    const { live } = page((card) => { const p = el('div', 'md-pane'); const o = el('div', '', 'output'); p.append(o); card.append(p); return o; });
    assert.ok(live.parentElement.classes.has('md-pane'), 'a Markdown pane keeps its preview');
}
console.log('json-output-in-pane: a labelled output keeps its pane, a plain one moves');
