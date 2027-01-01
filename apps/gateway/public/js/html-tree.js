// ═══════════════════════════════════════════════════════════════
// A small HTML tree, with no DOM and no dependencies, for the page and the server alike.
//
// parse(html) → { tag: '#root', children } where an element is { tag, attrs, children, parent } and
// text is { text } (entities decoded). A forgiving tokenizer: void elements, raw-text elements,
// implied </p>, </li>, </td>, </th>, </tr> and row-group ends, comments dropped, nesting past 256
// flattened into the parent (no recursion blow-ups). The reader (server/dev/reader.js) and HTML to Markdown (public/js/dev-engine.js) walk it.
// ═══════════════════════════════════════════════════════════════
(function (root) {
'use strict';
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title']);
const BLOCK = new Set(['p', 'div', 'section', 'article', 'main', 'ul', 'ol', 'li', 'blockquote', 'pre', 'table', 'tr', 'figure', 'figcaption', 'dl', 'dt', 'dd', 'address', 'details', 'summary', 'fieldset', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'caption', 'thead', 'tbody', 'tfoot']);
// Implied end tags by start tag: walking the open elements from the innermost, the first in `close` is
// closed with all inside it, the first in `keep` stays open with all inside it closed, one in `stop` ends
// the walk unchanged. So <td>a<td>b is two cells, <tr> ends the open row and its cell, and a list or a
// table nested in a cell is its own scope.
const sets = (o) => ({ close: new Set(o.close || []), keep: new Set(o.keep || []), stop: new Set(o.stop || []) });
const CELL = sets({ keep: ['tr', 'thead', 'tbody', 'tfoot', 'table'] });
const GROUP = sets({ keep: ['table'] });
const IMPLIED = {
    li: sets({ close: ['li'], stop: ['ul', 'ol', 'menu', 'table', 'caption', 'td', 'th'] }),
    td: CELL, th: CELL,
    tr: sets({ keep: ['thead', 'tbody', 'tfoot', 'table'] }),
    thead: GROUP, tbody: GROUP, tfoot: GROUP,
};
const MAX_DEPTH = 256;          // deeper nesting is flattened into the parent: no recursion blow-ups

// Named references are case-sensitive, as in a browser: &Eacute; is É and &eacute; is é. The table is
// the HTML 4 set (Latin-1, the typographic marks, Greek, arrows, maths) with the values a browser gives,
// plus the all-caps spellings browsers also accept (&AMP; &LT; &GT; &QUOT; &COPY; &REG;) and &check;.
// A name not in it is left as written. &nbsp; stays a plain space, &shy; nothing, as before.
const ENTITIES = Object.create(null);
const named = (start, names) => names.split(' ').forEach((n, i) => { if (n !== '-') ENTITIES[n] = String.fromCodePoint(start + i); });
named(0xA0, 'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest ' +
    'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig ' +
    'agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml');
named(0x391, 'Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho - Sigma Tau Upsilon Phi Chi Psi Omega');
named(0x3B1, 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigmaf sigma tau upsilon phi chi psi omega');
named(0x2190, 'larr uarr rarr darr harr');
named(0x21D0, 'lArr uArr rArr dArr hArr');
named(0x2202, 'part exist - empty - nabla isin notin - ni');
named(0x2227, 'and or cap cup int');
named(0x2308, 'lceil rceil lfloor rfloor');
named(0x2002, 'ensp emsp');
named(0x200C, 'zwnj zwj lrm rlm');
named(0x2013, 'ndash mdash');
named(0x2018, 'lsquo rsquo sbquo');
named(0x201C, 'ldquo rdquo bdquo');
named(0x2020, 'dagger Dagger bull');
named(0x2032, 'prime Prime');
named(0x2039, 'lsaquo rsaquo');
named(0x2660, 'spades');
named(0x2663, 'clubs');
named(0x2665, 'hearts diams');
const ONE = {
    quot: 0x22, amp: 0x26, apos: 0x27, lt: 0x3C, gt: 0x3E, QUOT: 0x22, AMP: 0x26, LT: 0x3C, GT: 0x3E, COPY: 0xA9, REG: 0xAE,
    OElig: 0x152, oelig: 0x153, Scaron: 0x160, scaron: 0x161, Yuml: 0x178, fnof: 0x192, circ: 0x2C6, tilde: 0x2DC,
    thetasym: 0x3D1, upsih: 0x3D2, piv: 0x3D6, thinsp: 0x2009, hellip: 0x2026, permil: 0x2030, oline: 0x203E, frasl: 0x2044,
    euro: 0x20AC, image: 0x2111, weierp: 0x2118, real: 0x211C, trade: 0x2122, alefsym: 0x2135, crarr: 0x21B5, forall: 0x2200,
    prod: 0x220F, sum: 0x2211, minus: 0x2212, lowast: 0x2217, radic: 0x221A, prop: 0x221D, infin: 0x221E, ang: 0x2220,
    there4: 0x2234, sim: 0x223C, cong: 0x2245, asymp: 0x2248, ne: 0x2260, equiv: 0x2261, le: 0x2264, ge: 0x2265,
    sub: 0x2282, sup: 0x2283, nsub: 0x2284, sube: 0x2286, supe: 0x2287, oplus: 0x2295, otimes: 0x2297, perp: 0x22A5,
    sdot: 0x22C5, lang: 0x27E8, rang: 0x27E9, loz: 0x25CA, check: 0x2713,
};
for (const k of Object.keys(ONE)) ENTITIES[k] = String.fromCodePoint(ONE[k]);
ENTITIES.nbsp = ' ';
ENTITIES.shy = '';
ENTITIES.ensp = ENTITIES.emsp = ENTITIES.thinsp = ' ';

function decodeEntities(s) {
    if (!s || s.indexOf('&') === -1) return s || '';
    return s.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z][a-z0-9]{1,9});/gi, (m, e) => {
        if (e[0] === '#') {
            const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
            if (!cp || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return '';
            return cp === 0xa0 ? ' ' : String.fromCodePoint(cp);
        }
        const v = ENTITIES[e];
        return v === undefined ? m : v;
    });
}

// ── Tokenizer + tree ─────────────────────────────────────────
// An unquoted value keeps its slashes, as in a browser: <a href=/docs/> is href="/docs/", an open <a>.
// Only a / after the last attribute (<br/>, <x a="b"/>, <a href=/docs/ />) marks the tag self-closing.
function parseAttrs(src) {
    const attrs = {};
    const re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let m, end = 0;
    while ((m = re.exec(src))) {
        end = re.lastIndex;
        const k = m[1].toLowerCase();
        if (attrs[k] === undefined) attrs[k] = decodeEntities(m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] || '');
    }
    return { attrs, selfClose: /\/\s*$/.test(src.slice(end)) };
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
            const { attrs, selfClose } = parseAttrs(m[3] || '');
            // Implied end tags, as a browser reads them: a new <li> closes the open one in the same list, a new
            // cell the open cell of its row, a new row the open row, a new row group the open group of its
            // table; a new block closes an open <p>. A nested list or table is its own scope.
            const ends = IMPLIED[name];
            if (ends) {
                for (let i = open.length - 1; i >= 0; i--) {
                    const t = open[i].tag;
                    if (ends.close.has(t)) { open.length = i; cur = i ? open[i - 1] : root; depth = open.length; break; }
                    if (ends.keep.has(t)) { open.length = i + 1; cur = open[i]; depth = open.length; break; }
                    if (ends.stop.has(t)) break;
                }
            }
            if (!ends && cur.tag === 'p' && BLOCK.has(name)) {
                open.pop(); cur = open.length ? open[open.length - 1] : root; depth = open.length;
            }
            const node = { tag: name, attrs, children: [], parent: cur };
            cur.children.push(node);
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
