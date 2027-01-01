// ═══════════════════════════════════════════════════════════════
// A small HTML tree, with no DOM and no dependencies, for the page and the server alike.
//
// parse(html) → { tag: '#root', children } where an element is { tag, attrs, children, parent } and
// text is { text } (entities decoded). A forgiving tokenizer: void elements, raw-text elements,
// implied </p> and </li>, comments dropped, nesting past 256 flattened into the parent (no recursion
// blow-ups). The reader (server/dev/reader.js) and HTML to Markdown (public/js/dev-engine.js) walk it.
// ═══════════════════════════════════════════════════════════════
(function (root) {
'use strict';
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title']);
const BLOCK = new Set(['p', 'div', 'section', 'article', 'main', 'ul', 'ol', 'li', 'blockquote', 'pre', 'table', 'tr', 'figure', 'figcaption', 'dl', 'dt', 'dd', 'address', 'details', 'summary', 'fieldset', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'caption', 'thead', 'tbody', 'tfoot']);
const MAX_DEPTH = 256;          // deeper nesting is flattened into the parent: no recursion blow-ups

const ENTITIES = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', shy: '',
    mdash: '—', ndash: '–', hellip: '…', copy: '©', reg: '®', trade: '™', laquo: String.fromCodePoint(0xAB), raquo: String.fromCodePoint(0xBB),
    lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', bull: '•', middot: '·',
    times: '×', divide: '÷', euro: '€', pound: '£', yen: '¥', cent: '¢', sect: '§', para: '¶',
    deg: '°', plusmn: '±', frac12: '½', frac14: '¼', frac34: '¾', larr: String.fromCodePoint(0x2190), rarr: String.fromCodePoint(0x2192), uarr: String.fromCodePoint(0x2191),
    darr: String.fromCodePoint(0x2193), hearts: '♥', check: '✓', iexcl: '¡', iquest: '¿', eacute: 'é', egrave: 'è', agrave: 'à',
    aacute: 'á', uuml: 'ü', ouml: 'ö', auml: 'ä', szlig: 'ß', ntilde: 'ñ', ccedil: 'ç',
};

function decodeEntities(s) {
    if (!s || s.indexOf('&') === -1) return s || '';
    return s.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z][a-z0-9]{1,9});/gi, (m, e) => {
        if (e[0] === '#') {
            const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
            if (!cp || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return '';
            return cp === 0xa0 ? ' ' : String.fromCodePoint(cp);
        }
        const v = ENTITIES[e] !== undefined ? ENTITIES[e] : ENTITIES[e.toLowerCase()];
        return v === undefined ? m : v;
    });
}

// ── Tokenizer + tree ─────────────────────────────────────────
function parseAttrs(src) {
    const attrs = {};
    const re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let m;
    while ((m = re.exec(src))) {
        const k = m[1].toLowerCase();
        if (attrs[k] === undefined) attrs[k] = decodeEntities(m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] || '');
    }
    return attrs;
}

function parse(html) {
    const root = { tag: '#root', attrs: {}, children: [], parent: null };
    let cur = root, depth = 0;
    const open = [];                       // element stack (cur is its top)
    const pushText = (t) => { if (t) cur.children.push({ text: decodeEntities(t) }); };
    const tokens = /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<\?[^>]*>|<\/([a-zA-Z][^\s>\/]*)[^>]*>|<([a-zA-Z][^\s>\/]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
    let last = 0, m;
    while ((m = tokens.exec(html))) {
        if (m.index > last) pushText(html.slice(last, m.index));
        last = tokens.lastIndex;
        if (m[1]) {                                           // </tag>
            const name = m[1].toLowerCase();
            for (let i = open.length - 1; i >= 0; i--) {
                if (open[i].tag === name) { open.length = i; cur = i ? open[i - 1] : root; depth = open.length; break; }
            }
        } else if (m[2]) {                                    // <tag ...>
            const name = m[2].toLowerCase();
            const attrs = parseAttrs(m[3] || '');
            // Implied end tags: a new <li> closes the open one in the same list, a new block closes an open <p>.
            if (name === 'li') {
                for (let i = open.length - 1; i >= 0; i--) {
                    if (/^(ul|ol|menu)$/.test(open[i].tag)) break;
                    if (open[i].tag === 'li') { open.length = i; cur = i ? open[i - 1] : root; depth = open.length; break; }
                }
            } else if (cur.tag === 'p' && BLOCK.has(name)) {
                open.pop(); cur = open.length ? open[open.length - 1] : root; depth = open.length;
            }
            const node = { tag: name, attrs, children: [], parent: cur };
            cur.children.push(node);
            const selfClose = /\/\s*$/.test(m[3] || '');
            if (VOID.has(name) || (selfClose && !RAW.has(name))) continue;
            if (RAW.has(name)) {                              // everything up to the matching close tag is text
                const close = new RegExp('</' + name + '\\s*>', 'ig');
                close.lastIndex = tokens.lastIndex;
                const c = close.exec(html);
                const end = c ? c.index : html.length;
                const body = html.slice(tokens.lastIndex, end);
                if (body && (name === 'title' || name === 'textarea')) node.children.push({ text: body });
                tokens.lastIndex = last = c ? close.lastIndex : html.length;
                continue;
            }
            if (depth >= MAX_DEPTH) continue;                 // too deep: its children stay with the parent
            open.push(node); cur = node; depth++;
        }
    }
    if (last < html.length) pushText(html.slice(last));
    return root;
}

function find(node, pred) {
    const stack = [node];
    while (stack.length) {
        const n = stack.pop();
        if (n.tag && pred(n)) return n;
        if (n.children) for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]);
    }
    return null;
}
function rawText(n) {
    if (n.text !== undefined) return n.text;
    return (n.children || []).map(rawText).join('');
}

const HtmlTree = { parse, find, rawText, decodeEntities, BLOCK, VOID };
if (typeof module !== 'undefined' && module.exports) module.exports = HtmlTree;
else root.HtmlTree = HtmlTree;
})(typeof window !== 'undefined' ? window : this);
