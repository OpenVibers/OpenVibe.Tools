'use strict';
// /make run as a browser runs it (a small DOM, a fake network), for what only the running page shows:
//   - a /make page cached from before made-body.js (the HTML is public, max-age=300, stale-while-revalidate=86400; the
//     script is no-cache, so the new make.js meets the old HTML) still starts: make.js loads made-body.js itself;
//   - a 409 that is not a taken short name (a person at the 200-tool limit: tools.made.too_many) says so once, instead
//     of picking another short name and posting again without end; a taken short name is still made under another.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const JS = path.join(__dirname, '..', 'public', 'js');

// ── A DOM just big enough for make.js ──
class El {
    constructor(tag, doc) {
        this.tagName = String(tag).toUpperCase(); this.ownerDocument = doc; this.children = []; this.parentNode = null;
        this.attrs = {}; this.listeners = {}; this.style = {}; this.dataset = {}; this._text = ''; this._cls = [];
        this.value = ''; this.checked = false; this.disabled = false; this.type = ''; this.hidden = false;
        const self = this;
        this.classList = {
            add: (...c) => c.forEach((x) => { if (!self._cls.includes(x)) self._cls.push(x); }),
            remove: (...c) => { self._cls = self._cls.filter((x) => !c.includes(x)); },
            toggle: (c, on) => { const want = on === undefined ? !self._cls.includes(c) : !!on; if (want) self.classList.add(c); else self.classList.remove(c); return want; },
            contains: (c) => self._cls.includes(c),
        };
    }
    get className() { return this._cls.join(' '); }
    set className(v) { this._cls = String(v || '').split(/\s+/).filter(Boolean); }
    get id() { return this.attrs.id || ''; }
    set id(v) { this.attrs.id = String(v); }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
    set textContent(v) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; this._text = v == null ? '' : String(v); }
    get innerHTML() { return this.textContent; }
    get firstChild() { return this.children[0] || null; }
    get lastChild() { return this.children[this.children.length - 1] || null; }
    get childNodes() { return this.children; }
    get options() { return this.children.filter((c) => c.tagName === 'OPTION'); }
    _adopt(nodes) { return nodes.filter((n) => n != null).map((n) => { const e = typeof n === 'string' ? Object.assign(new El('#text', this.ownerDocument), { _text: n }) : n; if (e.parentNode) e.remove(); e.parentNode = this; return e; }); }
    append(...n) { this.children.push(...this._adopt(n)); }
    appendChild(n) { this.append(n); if (n.tagName === 'SCRIPT' && this.ownerDocument) this.ownerDocument.scripts.push(n); return n; }
    prepend(...n) { this.children.unshift(...this._adopt(n)); }
    insertBefore(n, ref) { const [e] = this._adopt([n]); const i = this.children.indexOf(ref); this.children.splice(i < 0 ? this.children.length : i, 0, e); return e; }
    before(...n) { const p = this.parentNode; if (!p) return; const es = p._adopt(n); p.children.splice(p.children.indexOf(this), 0, ...es); }
    after(...n) { const p = this.parentNode; if (!p) return; const es = p._adopt(n); p.children.splice(p.children.indexOf(this) + 1, 0, ...es); }
    replaceWith(...n) { const p = this.parentNode; if (!p) return; const i = p.children.indexOf(this); const es = p._adopt(n); p.children.splice(p.children.indexOf(this) >= 0 ? p.children.indexOf(this) : i, 1, ...es); this.parentNode = null; }
    replaceChildren(...n) { this.textContent = ''; this.append(...n); }
    remove() { if (this.parentNode) { const p = this.parentNode; p.children = p.children.filter((c) => c !== this); this.parentNode = null; } }
    removeChild(n) { n.remove(); return n; }
    contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
    removeAttribute(k) { delete this.attrs[k]; }
    hasAttribute(k) { return k in this.attrs; }
    toggleAttribute(k, on) { if (on === false || (on === undefined && k in this.attrs)) { delete this.attrs[k]; return false; } this.attrs[k] = ''; return true; }
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
    removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); }
    dispatch(t, extra = {}) { const e = { type: t, target: this, currentTarget: this, preventDefault() {}, stopPropagation() {}, key: '', ...extra }; (this.listeners[t] || []).slice().forEach((f) => f.call(this, e)); if (typeof this['on' + t] === 'function') this['on' + t](e); }
    click() { this.dispatch('click'); }
    focus() {} blur() {} select() {} scrollIntoView() {} showModal() {} close() {}
    getBoundingClientRect() { return { top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 }; }
    closest() { return null; }
    matches(sel) { return matchOne(this, sel); }
    all() { const out = []; const walk = (e) => e.children.forEach((c) => { out.push(c); walk(c); }); walk(this); return out; }
    querySelectorAll(sel) { const parts = String(sel).split(',').map((s) => s.trim()); return this.all().filter((e) => parts.some((s) => matchOne(e, s.split(/\s+/).pop()))); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}
function matchOne(e, s) {
    const m = /^([a-z0-9]*)((?:[.#][\w-]+)*)(?:\[([\w-]+)(?:="?([^"\]]*)"?)?\])?$/i.exec(s);
    if (!m) return false;
    if (m[1] && e.tagName !== m[1].toUpperCase()) return false;
    for (const p of (m[2].match(/[.#][\w-]+/g) || [])) if (p[0] === '.' ? !e.classList.contains(p.slice(1)) : e.id !== p.slice(1)) return false;
    if (m[3] && !(m[3] in e.attrs && (m[4] === undefined || e.attrs[m[3]] === m[4]))) return false;
    return true;
}

/** make.js in a page; `withBody`: the HTML loads made-body.js first (today's page) or not (a page cached from before). */
function page({ withBody, answer }) {
    const doc = { scripts: [] };
    const root = new El('div', doc); root.id = 'mk-app';
    const head = new El('head', doc); const body = new El('body', doc);
    body.append(root);
    Object.assign(doc, {
        head, body, documentElement: body,
        getElementById: (id) => (id === 'mk-app' ? root : body.all().find((e) => e.id === id) || null),
        createElement: (t) => new El(t, doc), createTextNode: (t) => Object.assign(new El('#text', doc), { _text: String(t) }),
        createDocumentFragment: () => new El('#fragment', doc),
        querySelector: (s) => body.querySelector(s), querySelectorAll: (s) => body.querySelectorAll(s),
        addEventListener() {}, removeEventListener() {}, cookie: '', visibilityState: 'visible',
    });
    const requests = [];
    const ctx = {
        document: doc, console, JSON, Math, Date, Promise, Object, Array, String, Number, RegExp, Error, encodeURIComponent, decodeURIComponent, Intl,
        location: { hash: '', pathname: '/make', search: '', href: 'https://openvibe.tools/make', origin: 'https://openvibe.tools' },
        history: { replaceState() {}, pushState() {} },
        navigator: { clipboard: { writeText: async () => {} }, userAgent: 'test' },
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
        setTimeout: (f) => { Promise.resolve().then(f); return 1; }, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
        requestAnimationFrame: (f) => { Promise.resolve().then(f); return 1; }, addEventListener() {}, removeEventListener() {},
        fetch: async (url, init = {}) => {
            const req = { url: String(url), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null };
            requests.push(req);
            const [status, json] = answer(req, requests);
            return { ok: status >= 200 && status < 300, status, json: async () => json, text: async () => (json == null ? '' : JSON.stringify(json)) };
        },
    };
    ctx.window = ctx; ctx.self = ctx;
    vm.createContext(ctx);
    const run = (file) => vm.runInContext(fs.readFileSync(path.join(JS, file), 'utf8'), ctx, { filename: file });
    if (withBody) run('made-body.js');
    run('make.js');
    return { ctx, doc, root, requests, run };
}
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
const DRAFT = { draft: { kind: 'prompt', name: 'Meeting notes', summary: 'Turns a note into actions.', instructions: 'List the actions.', inputs: [{ label: 'Note', kind: 'long' }], answer: 'text', fields: [{ label: 'Answer' }] }, model: 'gpt-5-nano' };
function answers(make) {
    return (req, all) => {
        if (req.url === '/auth/me') return [200, { user: { id: 'usr_1', name: 'Ada' } }];
        if (req.url === '/api/v1/made-tools?mine=1') return [200, { tools: [], count: 0 }];
        if (req.url === '/api/v1/made-tools/draft') return [200, DRAFT];
        if (req.url === '/api/v1/made-tools' && req.method === 'POST') return make(req, all.filter((r) => r.url === req.url && r.method === 'POST').length);
        if (/^\/api\/v1\/made-tools\/models/.test(req.url)) return [200, { models: [] }];
        return [200, { tools: [], triggers: [], models: [] }];
    };
}
/** Draft a tool on the page, then press Make it. */
async function draftAndMake(p) {
    await settle();
    const ta = p.root.querySelector('textarea');
    assert.ok(ta, 'the page drew its form');
    ta.value = 'turn meeting notes into actions'; ta.dispatch('input');
    const go = p.root.all().find((e) => e.tagName === 'BUTTON' && e.textContent === 'Draft it');
    go.click();
    await settle();
    const form = p.root.querySelector('form');
    form.dispatch('submit');
    await settle();
    return p.root.querySelector('.mk-status').textContent;
}

(async () => {
    // ── An old cached /make (no made-body.js before make.js) meets the new make.js ──
    const old = page({ withBody: false, answer: answers(() => [201, { id: 'mtl_1' }]) });
    const tag = old.doc.scripts.find((s) => s.src === '/js/made-body.js');
    assert.ok(tag, 'make.js asks for made-body.js when the page did not load it');
    old.run('made-body.js');
    tag.dispatch('load');
    await settle();
    assert.ok(old.root.querySelector('form'), 'then the page starts');
    // Today's page loads made-body.js first: make.js does not load it again.
    const now = page({ withBody: true, answer: answers(() => [201, { id: 'mtl_1' }]) });
    assert.strictEqual(now.doc.scripts.length, 0);

    // ── A 409 that is not a taken short name ──
    const full = page({ withBody: true, answer: answers((req, n) => (n > 20 ? [500, null] : [409, { status: 409, code: 'tools.made.too_many', detail: 'A person keeps at most 200 tools: delete one first' }])) });
    const said = await draftAndMake(full);
    const posts = full.requests.filter((r) => r.url === '/api/v1/made-tools' && r.method === 'POST');
    assert.strictEqual(posts.length, 1, `at the limit the page posts once, not again and again (${posts.length})`);
    assert.strictEqual(said, 'A person keeps at most 200 tools: delete one first');

    // ── A taken short name: made under another ──
    const taken = page({ withBody: true, answer: answers((req, n) => (n === 1 ? [409, { status: 409, code: 'tools.made.slug_taken', detail: 'You already have a tool called meeting-notes: pick another short name' }] : [201, { id: 'mtl_01JCZ3NDEKTSV4RRFFQ69G5FAW', slug: req.body.slug, ...req.body, version: 1, owner: { subject: 'usr_1' } }])) });
    await draftAndMake(taken);
    const tries = taken.requests.filter((r) => r.url === '/api/v1/made-tools' && r.method === 'POST').map((r) => r.body.slug);
    assert.strictEqual(tries.length, 2);
    assert.strictEqual(tries[0], 'meeting-notes');
    assert.match(tries[1], /^meeting-notes-[a-z0-9]{4}$/);
    console.log('make page run: an old cached page loads made-body.js and starts; at the tool limit it says so once; a taken short name is made under another');
})().catch((err) => { console.error(err); process.exit(1); });
