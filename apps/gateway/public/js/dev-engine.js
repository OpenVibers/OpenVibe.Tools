// ═══════════════════════════════════════════════════════════════
// Dev.OpenVibe — the transforms behind the developer tools.
//
// One engine for two callers: the tool pages (dev.html loads this file and only adds presentation)
// and the server (server/dev/engines.js requires it for the tools API, ADR-027). Everything here is
// pure: no DOM, no network, no storage. The browser globals it uses exist in Node 22 as well
// (atob, btoa, escape, unescape, TextEncoder, URL, crypto.subtle, crypto.randomUUID).
//
// What is NOT here needs a browser: HTML entity decoding (a DOM element) stays in dev.html. HTML to
// Markdown walks public/js/html-tree.js (window.HtmlTree on the page, required on the server). The JavaScript minifier and beautifier are here, over terser: the
// caller hands it in (the page loads the gateway's pinned copy from /vendor/, the server requires it). The regex tester is here: on the server it runs in a worker thread that is
// stopped at the tool's time limit, so a pattern that backtracks without end cannot hold the server.
// ═══════════════════════════════════════════════════════════════
(function (root) {
'use strict';

const E = {};

// ── Data & formats ───────────────────────────────────────────
E.jsonfmt = (s, m) => { const o = JSON.parse(s); if (m === 'Minify') return JSON.stringify(o); if (m === 'Validate') return '\u2713 Valid JSON \u2014 ' + (Array.isArray(o) ? o.length + ' items' : typeof o === 'object' ? Object.keys(o).length + ' keys' : typeof o); return JSON.stringify(o, null, 2); };

function j2y(o, ind) {
    let r = '';
    if (Array.isArray(o)) o.forEach(v => { r += ind + '- ' + (typeof v === 'object' && v ? '\n' + j2y(v, ind + '  ') : v) + '\n'; });
    else if (typeof o === 'object' && o) for (const [k, v] of Object.entries(o)) r += typeof v === 'object' && v ? ind + k + ':\n' + j2y(v, ind + '  ') : ind + k + ': ' + v + '\n';
    else r += ind + o + '\n';
    return r;
}
/** mode 'YAML to JSON' (default) or 'JSON to YAML'. */
E.yaml = (s, m) => {
    if (String(m || '').includes('JSON to YAML')) { const o = JSON.parse(s); return j2y(o, ''); }
    const ln = s.split('\n').filter(l => l.trim() && !l.trim().startsWith('#')), r = {};
    for (const l of ln) { const mt = l.match(/^(\s*)([^:]+):\s*(.*)$/); if (mt) { let v = mt[3].trim(); v = v === '' || v === '~' || v === 'null' ? null : v === 'true' ? true : v === 'false' ? false : /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v.replace(/^["']|["']$/g, ''); r[mt[2].trim()] = v; } }
    return JSON.stringify(r, null, 2);
};

/** Indent markup one tag per line (the XML, HTML and beautify formatters). */
function indentTags(s) {
    let f = '', ind = 0;
    s.replace(/>\s*</g, '><').split(/(<[^>]+>)/g).filter(Boolean).forEach(n => { if (n.match(/^<\//)) ind--; f += '  '.repeat(Math.max(0, ind)) + n.trim() + '\n'; if (n.match(/^<[^\/!?]/) && !n.match(/\/>/)) ind++; });
    return f.trim();
}
/** mode 'Format' (default) or 'Minify'. Validation needs a DOM parser and stays on the page. */
E.xml = (s, m) => (m === 'Minify' ? s.replace(/>\s+</g, '><').replace(/\s{2,}/g, ' ').trim() : indentTags(s));

/** CSV → rows of cells; quoted fields keep their commas. */
E.csvRows = (s) => s.trim().split('\n').map(r => { const c = []; let cur = '', q = false; for (let i = 0; i < r.length; i++) { if (r[i] === '"') q = !q; else if (r[i] === ',' && !q) { c.push(cur.trim()); cur = ''; } else cur += r[i]; } c.push(cur.trim()); return c; });
/** CSV → one object per row, keyed by the header row. */
E.csvObjects = (s) => { const rows = E.csvRows(s); const hd = rows[0]; return rows.slice(1).map(r => { const o = {}; hd.forEach((h, i) => { o[h] = r[i] || ''; }); return o; }); };

/** mode 'Format' (default), 'Uppercase' or 'Compact'. */
E.sql = (s, m) => {
    if (m === 'Compact') return s.replace(/\s+/g, ' ').trim();
    const kw = ['SELECT', 'DISTINCT', 'FROM', 'WHERE', 'JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'INNER JOIN', 'ON', 'AND', 'OR', 'ORDER BY', 'GROUP BY', 'HAVING', 'LIMIT', 'OFFSET', 'INSERT INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE FROM', 'CREATE TABLE', 'ALTER TABLE', 'UNION', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END'];
    let r = s; if (m === 'Uppercase') kw.forEach(k => { r = r.replace(new RegExp('\\b' + k.replace(/ /g, '\\s+') + '\\b', 'gi'), k); });
    kw.slice(0, 20).forEach(k => { r = r.replace(new RegExp('(\\b)(' + k.replace(/ /g, '\\s+') + ')(\\b)', 'gi'), '\n$1$2$3'); });
    return r.replace(/^\n+/, '').replace(/\n{2,}/g, '\n');
};

/** Markdown → HTML as the Markdown editor renders it (inline styles use the page's theme variables). */
E.md = (s) => s.replace(/^######\s(.+)/gm, '<h6>$1</h6>').replace(/^#####\s(.+)/gm, '<h5>$1</h5>').replace(/^####\s(.+)/gm, '<h4>$1</h4>')
    .replace(/^###\s(.+)/gm, '<h3>$1</h3>').replace(/^##\s(.+)/gm, '<h2>$1</h2>').replace(/^#\s(.+)/gm, '<h1>$1</h1>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/`([^`]+)`/g, '<code style="background:var(--bg3);padding:2px 5px;border-radius:4px">$1</code>')
    .replace(/^\- (.+)/gm, '<li>$1</li>').replace(/^> (.+)/gm, '<blockquote style="border-left:3px solid var(--ac);padding-left:12px;color:var(--tx2)">$1</blockquote>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" style="color:var(--ac)">$1</a>')
    .replace(/^---$/gm, '<hr style="border:none;border-top:1px solid var(--brd);margin:16px 0">');
/** Markdown → clean HTML (no inline styles, lists wrapped, paragraphs), as Markdown to HTML copies it. */
E.md2html = (s) => {
    let h = E.md(s).replace(/ style="[^"]*"/g, '').replace(/((?:<li>.*<\/li>\n?)+)/g, '<ul>\n$1</ul>\n');
    h = h.split(/\n{2,}/).map(b => /^\s*<(h\d|ul|ol|li|blockquote|hr|pre|table)/.test(b) ? b : '<p>' + b.trim().replace(/\n/g, '<br>\n') + '</p>').join('\n');
    return h;
};

/** mode 'Format' (default), 'Minify' or 'Entities'. Unescaping entities needs a DOM and stays on the page. */
E.html = (s, m) => {
    if (m === 'Entities') return s.replace(/[\u00A0-\u9999<>&'"]/g, c => '&#' + c.charCodeAt(0) + ';');
    if (m === 'Minify') return s.replace(/\s+/g, ' ').replace(/>\s+</g, '><').trim();
    return indentTags(s);
};

// HTML to Markdown: headings, paragraphs, emphasis, links, images, lists (nested), code, quotes,
// tables. Scripts, styles, forms and the <head> give nothing; a javascript: link keeps only its text.
const MD_DROP = /^(script|style|noscript|template|iframe|form|input|button|select|textarea|svg|head|title)$/;
const MD_BLOCK = /^(p|div|section|article|header|footer|main)$/;
E.html2md = (s) => {
    const T = (typeof module !== 'undefined' && module.exports) ? require('./html-tree') : root.HtmlTree;
    const esc = (t) => t.replace(/([\\`*_{}\[\]#|])/g, '\\$1');
    const els = (n) => n.children.filter(c => c.tag);
    const inline = (n) => n.children.map(node).join('');
    const list = (n, ord, depth) => els(n).filter(c => c.tag === 'li').map((li, i) => '  '.repeat(depth) + (ord ? (i + 1) + '. ' : '- ') +
        li.children.map(c => c.tag === 'ul' || c.tag === 'ol' ? '\n' + list(c, c.tag === 'ol', depth + 1) : node(c)).join('').trim()).join('\n');
    function node(n) {
        if (n.text !== undefined) return esc(n.text.replace(/\s+/g, ' '));
        const t = n.tag;
        if (MD_DROP.test(t)) return '';
        if (/^h[1-6]$/.test(t)) return '\n\n' + '#'.repeat(+t[1]) + ' ' + inline(n).trim() + '\n\n';
        if (MD_BLOCK.test(t)) return '\n\n' + inline(n).trim() + '\n\n';
        if (t === 'br') return '  \n';
        if (t === 'hr') return '\n\n---\n\n';
        if (t === 'strong' || t === 'b') { const x = inline(n).trim(); return x ? '**' + x + '**' : ''; }
        if (t === 'em' || t === 'i') { const x = inline(n).trim(); return x ? '*' + x + '*' : ''; }
        if (t === 'del' || t === 's') return '~~' + inline(n).trim() + '~~';
        if (t === 'code' && n.parent.tag !== 'pre') return '`' + T.rawText(n) + '`';
        if (t === 'pre') { const c = T.find(n, x => x.tag === 'code'); const lang = (c && (/language-([\w-]+)/.exec(c.attrs.class || '') || [])[1]) || ''; return '\n\n```' + lang + '\n' + T.rawText(n).replace(/\n$/, '') + '\n```\n\n'; }
        if (t === 'a') { const h = (n.attrs.href || '').trim(); const x = inline(n).trim(); return h && !/^javascript:/i.test(h) ? '[' + (x || h) + '](' + h + ')' : x; }
        if (t === 'img') { const src = n.attrs.src || ''; return src ? '![' + esc(n.attrs.alt || '') + '](' + src + ')' : ''; }
        if (t === 'ul' || t === 'ol') return '\n\n' + list(n, t === 'ol', 0) + '\n\n';
        if (t === 'blockquote') return '\n\n' + inline(n).trim().split('\n').map(l => '> ' + l).join('\n') + '\n\n';
        if (t === 'table') {
            const trs = []; (function walk(x) { for (const c of els(x)) { if (c.tag === 'tr') trs.push(c); if (c.tag !== 'table') walk(c); } })(n);
            const rows = trs.map(r => els(r).map(c => inline(c).trim().replace(/\|/g, '\\|').replace(/\n+/g, ' ')));
            if (!rows.length) return '';
            const w = Math.max(...rows.map(r => r.length));
            const line = (r) => '| ' + Array.from({ length: w }, (_, i) => r[i] || '').join(' | ') + ' |';
            return '\n\n' + line(rows[0]) + '\n|' + ' --- |'.repeat(w) + '\n' + rows.slice(1).map(line).join('\n') + '\n\n';
        }
        return inline(n);
    }
    const doc = T.parse(s);
    return node(T.find(doc, x => x.tag === 'body') || doc).replace(/[ \t]+\n/g, (m) => m.startsWith('  ') ? '  \n' : '\n').replace(/\n{3,}/g, '\n\n').trim();
};

// ── Encoding & crypto ────────────────────────────────────────
/** mode 'Encode' (default) or 'Decode'; UTF-8 safe. */
E.base64 = (s, m) => (m === 'Decode' ? decodeURIComponent(escape(atob(s.trim()))) : btoa(unescape(encodeURIComponent(s))));

/** mode 'Encode', 'Decode' or 'Parse' (default). */
E.url = (s, m) => {
    if (m === 'Encode') return encodeURIComponent(s);
    if (m === 'Decode') return decodeURIComponent(s);
    try { const u = new URL(s); return 'Protocol: ' + u.protocol + '\nHost:     ' + u.host + '\nPath:     ' + u.pathname + '\nSearch:   ' + u.search + '\nHash:     ' + u.hash + '\nOrigin:   ' + u.origin; } catch { return 'Invalid URL \u2014 include protocol (https://)'; }
};

/** A JWT's parts, decoded (never verified). exp: { at: ISO time, msLeft } when the payload has one. */
E.jwt = (s, now = Date.now()) => {
    const p = s.trim().split('.'); if (p.length !== 3) throw new Error('JWT must have 3 dot-separated parts');
    const d = v => JSON.parse(decodeURIComponent(escape(atob(v.replace(/-/g, '+').replace(/_/g, '/')))));
    const header = d(p[0]), payload = d(p[1]);
    const exp = payload.exp ? { at: new Date(payload.exp * 1000).toISOString(), msLeft: payload.exp * 1000 - now } : null;
    return { header, payload, signature: p[2], exp };
};

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** n random v4 UUIDs, one per line. */
// crypto.randomUUID is missing on older Safari and WebViews (12-11): the same v4 id from getRandomValues there.
const uuid4 = () => {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};
E.uuids = (n) => Array.from({ length: n }, () => uuid4()).join('\n');
E.isUuid = (s) => UUID_V4.test(String(s).trim());
/** mode 'Generate' (default), 'Bulk 10', 'Bulk 100' or 'Validate'. */
E.uuid = (s, m) => {
    if (m === 'Validate') return E.isUuid(s) ? '\u2713 Valid UUID v4' : '\u2717 Invalid UUID v4';
    return E.uuids(String(m || '').includes('100') ? 100 : String(m || '').includes('10') ? 10 : 1);
};

/** Hex digest of the UTF-8 text: algorithm 'SHA-256' (default), 'SHA-1' or 'SHA-512'. */
E.hash = async (s, algorithm) => {
    const a = algorithm === 'SHA-1' ? 'SHA-1' : algorithm === 'SHA-512' ? 'SHA-512' : 'SHA-256';
    const buf = await crypto.subtle.digest(a, new TextEncoder().encode(s));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
};

/** mode 'To Hex' (default) or 'From Hex'. */
E.hex = (s, m) => {
    if (m === 'From Hex') return s.trim().replace(/\s+/g, '').match(/.{2}/g).map(h => String.fromCharCode(parseInt(h, 16))).join('');
    return [...s].map(c => c.charCodeAt(0).toString(16).padStart(2, '0')).join(' ');
};

// ── Time ─────────────────────────────────────────────────────
/** mode 'Now', 'To Date' or 'To Unix' (default). "Local" is the local time of whoever runs it. */
E.timestamp = (s, m, now = Date.now()) => {
    if (m === 'Now') { const n = now; return 'Unix (s):  ' + Math.floor(n / 1000) + '\nUnix (ms): ' + n + '\nISO 8601:  ' + new Date(n).toISOString() + '\nLocal:     ' + new Date(n).toLocaleString() + '\nUTC:       ' + new Date(n).toUTCString(); }
    if (m === 'To Date') { const v = Number(s.trim()), d = new Date(v < 1e12 ? v * 1000 : v); if (isNaN(d.getTime())) throw new Error('Invalid timestamp'); return 'ISO 8601:  ' + d.toISOString() + '\nLocal:     ' + d.toLocaleString() + '\nUTC:       ' + d.toUTCString() + '\nUnix (s):  ' + Math.floor(d / 1000) + '\nUnix (ms): ' + Number(d); }
    const d = new Date(s.trim()); if (isNaN(d.getTime())) throw new Error('Invalid date string'); return 'Unix (s):  ' + Math.floor(d / 1000) + '\nUnix (ms): ' + Number(d) + '\nISO 8601:  ' + d.toISOString() + '\nUTC:       ' + d.toUTCString();
};

/** A cron expression in words and its next five runs (local time of whoever runs it). */
E.cron = (s, now = Date.now()) => {
    const p = s.trim().split(/\s+/); if (p.length < 5) throw new Error('Need 5 fields: minute hour day month weekday');
    const N = [['minute', 0, 59], ['hour', 0, 23], ['day', 1, 31], ['month', 1, 12], ['weekday', 0, 6]];
    function desc(v, i) { if (v === '*') return 'every ' + N[i][0]; if (v.includes('/')) return 'every ' + v.split('/')[1] + ' ' + N[i][0] + 's'; return N[i][0] + ' ' + v; }
    function expand(v, mn, mx) {
        if (v === '*') return Array.from({ length: mx - mn + 1 }, (_, i) => i + mn);
        if (v.includes('/')) { const [b, st] = v.split('/'); const start = b === '*' ? mn : +b; const r = []; for (let i = start; i <= mx; i += +st) r.push(i); return r; }
        if (v.includes(',')) return v.split(',').map(Number);
        if (v.includes('-')) { const [a, b] = v.split('-').map(Number); return Array.from({ length: b - a + 1 }, (_, i) => i + a); }
        return [+v];
    }
    const mins = expand(p[0], 0, 59), hrs = expand(p[1], 0, 23), doms = expand(p[2], 1, 31), mos = expand(p[3], 1, 12), dws = expand(p[4], 0, 6);
    const nx = []; const d = new Date(now); d.setSeconds(0, 0); d.setMinutes(d.getMinutes() + 1);
    for (let i = 0; i < 525600 && nx.length < 5; i++) { if (mins.includes(d.getMinutes()) && hrs.includes(d.getHours()) && doms.includes(d.getDate()) && mos.includes(d.getMonth() + 1) && dws.includes(d.getDay())) nx.push(new Date(d)); d.setMinutes(d.getMinutes() + 1); }
    return 'Schedule: ' + p.map((v, i) => desc(v, i)).join(', ') + '\n\nNext 5 runs:\n' + nx.map((x, i) => '  ' + (i + 1) + '. ' + x.toLocaleString()).join('\n');
};

// ── Code quality ─────────────────────────────────────────────
/** mode 'JSON', 'CSS' or 'HTML' (default). */
E.beautify = (s, m) => {
    if (m === 'JSON') return JSON.stringify(JSON.parse(s), null, 2);
    if (m === 'CSS') { let r = '', ind = 0; for (const c of s) { if (c === '{') { r += ' {\n'; ind++; r += '  '.repeat(ind); } else if (c === '}') { ind--; r += '\n' + '  '.repeat(ind) + '}\n' + '  '.repeat(ind); } else if (c === ';') r += ';\n' + '  '.repeat(ind); else r += c; } return r.trim(); }
    return indentTags(s);
};

/** mode 'JSON', 'CSS', 'HTML' or anything else (JavaScript comments and whitespace). */
E.minify = (s, m) => {
    if (m === 'JSON') return JSON.stringify(JSON.parse(s));
    if (m === 'CSS') return s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/\s*([{}:;,])\s*/g, '$1').trim();
    if (m === 'HTML') return s.replace(/\s+/g, ' ').replace(/>\s+</g, '><').trim();
    return s.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim();
};

const LOREM = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua enim ad minim veniam quis nostrud exercitation ullamco laboris nisi aliquip ex ea commodo consequat duis aute irure in reprehenderit voluptate velit esse cillum fugiat nulla pariatur excepteur sint occaecat cupidatat non proident sunt culpa qui officia deserunt mollit anim id est laborum'.split(' ');
/** unit 'paragraphs' (default), 'sentences' or 'words'; count of that unit. */
E.lorem = (unit, count) => {
    const rw = () => LOREM[Math.random() * LOREM.length | 0];
    const sent = () => { const n = 8 + (Math.random() * 10 | 0); const s = Array.from({ length: n }, rw).join(' '); return s[0].toUpperCase() + s.slice(1) + '.'; };
    const para = () => Array.from({ length: 4 + (Math.random() * 4 | 0) }, sent).join(' ');
    if (unit === 'words') return Array.from({ length: count || 50 }, rw).join(' ');
    if (unit === 'sentences') return Array.from({ length: count || 10 }, sent).join(' ');
    return Array.from({ length: count || 3 }, para).join('\n\n');
};

/** A curl command → mode 'Parsed', 'To fetch', 'To Python' or Node.js (default). */
E.curlconvert = (s, m) => {
    const cmd = s.trim().replace(/\\\n/g, ' '); let method = 'GET', url = '', body = ''; const hd = {};
    const tok = []; let cur = '', inQ = false, qc = '';
    for (let i = 0; i < cmd.length; i++) { const c = cmd[i]; if (!inQ && (c === "'" || c === '"')) { inQ = true; qc = c; } else if (inQ && c === qc) { inQ = false; } else if (!inQ && c === ' ') { if (cur) { tok.push(cur); cur = ''; } continue; } else cur += c; }
    if (cur) tok.push(cur);
    for (let i = 0; i < tok.length; i++) {
        const t = tok[i];
        if (t === '-X' || t === '--request') method = tok[++i];
        else if (t === '-H' || t === '--header') { const h = tok[++i]; const ci = h.indexOf(':'); if (ci > 0) hd[h.slice(0, ci).trim()] = h.slice(ci + 1).trim(); }
        else if (t === '-d' || t === '--data' || t === '--data-raw') body = tok[++i];
        else if (!t.startsWith('-') && t !== 'curl') url = t;
    }
    if (body && method === 'GET') method = 'POST';
    if (m === 'Parsed') return 'Method:  ' + method + '\nURL:     ' + url + '\nHeaders:\n' + Object.entries(hd).map(([k, v]) => '  ' + k + ': ' + v).join('\n') + '\nBody:    ' + (body || '(none)');
    if (m === 'To fetch') return "fetch('" + url + "', {\n  method: '" + method + "',\n  headers: " + JSON.stringify(hd, null, 4).replace(/\n/g, '\n  ') + ',' + (body ? "\n  body: '" + body + "'," : '') + '\n});';
    if (m === 'To Python') return "import requests\n\nresponse = requests." + method.toLowerCase() + "(\n    '" + url + "',\n    headers=" + JSON.stringify(hd) + ',' + (body ? "\n    data='" + body + "'," : '') + '\n)\nprint(response.json())';
    return "const https = require('https');\n\nconst req = https.request('" + url + "', {\n  method: '" + method + "',\n  headers: " + JSON.stringify(hd, null, 4).replace(/\n/g, '\n  ') + "\n}, res => {\n  let data = '';\n  res.on('data', c => data += c);\n  res.on('end', () => console.log(data));\n});\n" + (body ? "req.write('" + body + "');\n" : '') + 'req.end();';
};

// JavaScript, over terser (the caller passes it: window.Terser on the page, require('terser') on the server).
const JS_MODES = { minify: { compress: true, mangle: false }, mangle: { compress: true, mangle: true }, whitespace: { compress: false, mangle: false } };
/** terser's parse error names the line and column; any other failure keeps its own message. */
async function terse(T, s, options) {
    try { return (await T.minify(s, options)).code || ''; } catch (err) {
        throw new Error(err && err.line ? 'Line ' + err.line + ', column ' + (err.col + 1) + ': ' + err.message : (err && err.message) || String(err));
    }
}
/** mode 'minify' (default), 'mangle' (also shortens local names) or 'whitespace' (only removes space and comments). */
E.jsMinify = (T, s, m) => terse(T, s, JS_MODES[m] || JS_MODES.minify);
E.jsFormat = (T, s) => terse(T, s, { compress: false, mangle: false, format: { beautify: true, comments: 'all', indent_level: 2 } });

// ── Frontend ─────────────────────────────────────────────────
/** '#rrggbb' or 'rgb(r, g, b)' → { hex, r, g, b, rgb, hsl, complement }. */
E.color = (s) => {
    let r, g, b; const v = s.trim();
    if (v.startsWith('#')) { const hx = v.slice(1); r = parseInt(hx.slice(0, 2), 16); g = parseInt(hx.slice(2, 4), 16); b = parseInt(hx.slice(4, 6), 16); }
    else if (v.startsWith('rgb')) { [r, g, b] = v.match(/\d+/g).map(Number); }
    else throw new Error('Enter HEX (#ff0000) or RGB (rgb(255,0,0))');
    if ([r, g, b].some(x => isNaN(x))) throw new Error('Invalid color value');
    const mx = Math.max(r, g, b) / 255, mn = Math.min(r, g, b) / 255, d = mx - mn; let h = 0, s2 = 0; const l = (mx + mn) / 2;
    if (d) { s2 = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); if (mx === r / 255) h = ((g / 255 - b / 255) / d + (g < b ? 6 : 0)) * 60; else if (mx === g / 255) h = ((b / 255 - r / 255) / d + 2) * 60; else h = ((r / 255 - g / 255) / d + 4) * 60; }
    const hex = '#' + [r, g, b].map(c => c.toString(16).padStart(2, '0')).join('');
    return { hex, r, g, b, rgb: 'rgb(' + r + ', ' + g + ', ' + b + ')', hsl: 'hsl(' + Math.round(h) + ', ' + Math.round(s2 * 100) + '%, ' + Math.round(l * 100) + '%)', complement: '#' + [255 - r, 255 - g, 255 - b].map(c => c.toString(16).padStart(2, '0')).join('') };
};

// ── Single-purpose tools ─────────────────────────────────────
/** Stylesheet minifier: strings and url() kept, comments and whitespace out, 0px → 0, #aabbcc → #abc. */
E.cssMinify = (s) => {
    const keep = []; s = s.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|url\([^)]*\))/g, (m) => { keep.push(m); return '\u0000' + (keep.length - 1) + '\u0000'; });
    s = s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/\s*([{}:;,>+~])\s*/g, '$1').replace(/;}/g, '}').replace(/(^|[\s:,(])0(?:px|em|rem|%|pt|vh|vw)(?=[\s;,)}]|$)/g, '$10').replace(/#([0-9a-f])\1([0-9a-f])\2([0-9a-f])\3\b/gi, '#$1$2$3').trim();
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[+i]);
};
E.cssFormat = (s) => {
    let out = '', depth = 0; const pad = () => '  '.repeat(depth); const min = E.cssMinify(s); let buf = '';
    for (let i = 0; i < min.length; i++) {
        const c = min[i];
        if (c === '{') { out += pad() + buf.trim() + ' {\n'; buf = ''; depth++; }
        else if (c === '}') { if (buf.trim()) out += pad() + buf.trim().replace(/:(?!\/\/)/, ': ') + ';\n'; buf = ''; depth = Math.max(0, depth - 1); out += pad() + '}\n' + (depth ? '' : '\n'); }
        else if (c === ';') { out += pad() + buf.trim().replace(/:(?!\/\/)/, ': ') + ';\n'; buf = ''; }
        else buf += c;
    }
    return out.trim();
};
/** HTML minifier: pre, textarea, script and style kept as they are; comments (not IE conditionals) out. */
E.htmlMinify = (s) => {
    const keep = []; let o = s.replace(/<(pre|textarea|script|style)\b[\s\S]*?<\/\1>/gi, (m) => { keep.push(m); return '\u0000' + (keep.length - 1) + '\u0000'; });
    o = o.replace(/<!--(?!\[if)[\s\S]*?-->/g, '').replace(/\s+/g, ' ').replace(/>\s+</g, '> <').replace(/>\s<(\/?(?:html|head|body|div|p|ul|ol|li|table|tr|td|th|thead|tbody|section|article|header|footer|nav|main|h[1-6]|meta|link|title|br|hr)\b)/gi, '><$1').trim();
    return o.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[+i]);
};

// XML 1.0 (fifth edition) names: any letter of any script may start one (<名前>), not only A-Z.
const XS = ':A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\u{10000}-\\u{EFFFF}';
const XNAME = `[${XS}][${XS}\\-.0-9\\u00B7\\u0300-\\u036F\\u203F\\u2040]*`;
const XQ = `"[^"]*"|'[^']*'`;
const XML = {
    badChar: /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u,
    nameStart: new RegExp(`[${XS}]`, 'uy'),
    name: new RegExp(XNAME, 'uy'),
    // A > or ] inside a quoted literal, a comment or a declaration does not end the DOCTYPE. Each part of the internal
    // subset matches one way only (a comment ends at its first -->, a declaration is never a comment), so a DOCTYPE
    // that never closes fails in time linear in its length, however many comments it holds.
    doctype: new RegExp(`<!DOCTYPE[ \\t\\r\\n]+(${XNAME})((?:[^>\\["']|${XQ})*)(?:\\[((?:[^\\]"'<]|${XQ}|<!--(?:[^-]|-(?!->))*-->|<\\?(?:[^?]|\\?(?!>))*\\?>|<!(?!--)(?:[^>"']|${XQ})*>)*)\\])?[ \\t\\r\\n]*>`, 'uy'),
    entityDecl: new RegExp(`<!ENTITY[ \\t\\r\\n]+(${XNAME})[ \\t\\r\\n]`, 'gu'),
    open: new RegExp(`<(${XNAME})((?:[ \\t\\r\\n]+${XNAME}[ \\t\\r\\n]*=[ \\t\\r\\n]*(?:"[^"<]*"|'[^'<]*'))*)[ \\t\\r\\n]*(/?)>`, 'uy'),
    attr: new RegExp(`(${XNAME})[ \\t\\r\\n]*=[ \\t\\r\\n]*(?:"([^"<]*)"|'([^'<]*)')`, 'gu'),
    close: new RegExp(`</(${XNAME})[ \\t\\r\\n]*>`, 'uy'),
    ref: new RegExp(`&(?:(${XNAME});|#([0-9]+);|#x([0-9a-fA-F]+);)?`, 'gu'),
    content: /[^ \t\r\n]/,
    decl: /<\?xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*(?:"1\.[0-9]+"|'1\.[0-9]+')(?:[ \t\r\n]+encoding[ \t\r\n]*=[ \t\r\n]*(?:"[A-Za-z][\w.-]*"|'[A-Za-z][\w.-]*'))?(?:[ \t\r\n]+standalone[ \t\r\n]*=[ \t\r\n]*(?:"(?:yes|no)"|'(?:yes|no)'))?[ \t\r\n]*\?>/y,
};
const xmlChar = (c) => c === 9 || c === 10 || c === 13 || (c >= 0x20 && c <= 0xD7FF) || (c >= 0xE000 && c <= 0xFFFD) || (c >= 0x10000 && c <= 0x10FFFF);

/**
 * XML as a browser's DOMParser reads it, without a DOM: the document in tokens ({ t, a, b }: cdata, comment, pi,
 * doctype, open, close, text over s.slice(a, b)), or a throw "Line n: …" where it is not well formed — characters
 * XML does not allow, tags that do not nest, one root, nothing but markup outside it, attributes written
 * name="value" once each, references that are defined, comments without --, namespace prefixes that are declared.
 */
function xmlScan(s) {
    const line = (i) => s.slice(0, i).split('\n').length;
    const fail = (i, msg) => { throw new Error(`Line ${line(i)}: ${msg}`); };
    const bad = XML.badChar.exec(s);
    if (bad) fail(bad.index, `U+${bad[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0')} is a character XML does not allow`);
    const first = s.charCodeAt(0) === 0xFEFF ? 1 : 0;
    const tokens = [], stack = [], ents = new Set(['amp', 'lt', 'gt', 'quot', 'apos']);
    let i = first, roots = 0, doctype = false, external = false;
    const refs = (str, at) => {
        XML.ref.lastIndex = 0; let r;
        while ((r = XML.ref.exec(str)) !== null) {
            const [all, name, dec, hex] = r;
            if (all === '&') fail(at + r.index, 'a bare & (write &amp;)');
            if (name !== undefined) { if (!ents.has(name) && !external) fail(at + r.index, `${all} is not defined (XML knows &amp; &lt; &gt; &quot; &apos; and what the DOCTYPE declares)`); }
            else if (!xmlChar(parseInt(dec !== undefined ? dec : hex, dec !== undefined ? 10 : 16))) fail(at + r.index, `${all} is a character XML does not allow`);
        }
    };
    const given = new Map();   // element → the prefixes its DOCTYPE declares for it
    const bound = (prefix, own) => prefix === 'xml' || own.has(prefix) || stack.some(e => e.ns.has(prefix));
    const qname = (name, at, own, what) => {
        const parts = name.split(':');
        if (parts.length > 2 || parts.some(p => !p)) fail(at, `${what} ${name} is not a namespace name (one colon at most, between a prefix and a name)`);
        if (parts.length === 2 && !bound(parts[0], own)) fail(at, `the prefix ${parts[0]} of ${what} ${name} is not declared (xmlns:${parts[0]}="…")`);
    };
    while (i < s.length) {
        const a = i, lt = s.indexOf('<', i);
        if (lt !== i) {
            const b = lt < 0 ? s.length : lt, x = s.slice(a, b);
            const cdEnd = x.indexOf(']]>');
            if (cdEnd >= 0) fail(a + cdEnd, ']]> in text (write ]]&gt;)');
            if (!stack.length && XML.content.test(x)) fail(a + x.search(XML.content), 'text outside the root element');
            refs(x, a);
            tokens.push({ t: 'text', a, b }); i = b; continue;
        }
        if (s.startsWith('<!--', i)) {
            const e = s.indexOf('-->', i + 4);
            if (e < 0) fail(i, 'a comment that is never closed (-->)');
            const body = s.slice(i + 4, e);
            if (body.includes('--') || body.endsWith('-')) fail(i, 'a comment may not hold -- or end in -');
            tokens.push({ t: 'comment', a, b: e + 3 }); i = e + 3; continue;
        }
        if (s.startsWith('<![CDATA[', i)) {
            if (!stack.length) fail(i, 'CDATA outside the root element');
            const e = s.indexOf(']]>', i + 9);
            if (e < 0) fail(i, 'a CDATA section that is never closed (]]>)');
            tokens.push({ t: 'cdata', a, b: e + 3 }); i = e + 3; continue;
        }
        if (s.startsWith('<?', i)) {
            const e = s.indexOf('?>', i + 2);
            if (e < 0) fail(i, 'a processing instruction that is never closed (?>)');
            XML.name.lastIndex = i + 2;
            const m = XML.name.exec(s), end = XML.name.lastIndex;
            if (!m || (end < e && !/[ \t\r\n]/.test(s[end]))) fail(i, 'a processing instruction needs a name: <?name …?>');
            if (m[0].toLowerCase() === 'xml' && (i !== first || m[0] !== 'xml')) fail(i, 'the XML declaration <?xml …?> may only come first, in lower case');
            if (m[0] === 'xml') { XML.decl.lastIndex = i; if (!XML.decl.test(s)) fail(i, 'the XML declaration is written <?xml version="1.0" encoding="UTF-8" standalone="yes"?>: version first, every value in quotes'); }
            tokens.push({ t: 'pi', a, b: e + 2 }); i = e + 2; continue;
        }
        if (s.startsWith('<!DOCTYPE', i)) {
            if (doctype || roots) fail(i, 'a DOCTYPE comes once, before the root element');
            XML.doctype.lastIndex = i;
            const m = XML.doctype.exec(s);
            if (!m) fail(i, 'a DOCTYPE that is not well formed or never closed');
            doctype = true;
            if (/(?:SYSTEM|PUBLIC)/.test(m[2].replace(/"[^"]*"|'[^']*'/g, ''))) external = true;   // its entities are not known here
            if (m[3]) {
                const sub = m[3].replace(/"[^"]*"|'[^']*'|<!--[\s\S]*?-->/g, '""');
                if (/%[^\s;%]+;/.test(sub)) external = true;
                for (const d of sub.matchAll(XML.entityDecl)) ents.add(d[1]);
                // A namespace the DOCTYPE gives one element by default: <!ATTLIST r xmlns:p CDATA "urn:p">. It holds in that element.
                for (const [, el, body] of sub.matchAll(/<!ATTLIST[ \t\r\n]+([^ \t\r\n>]+)([^>]*)>/g)) {
                    for (const d of body.matchAll(/[ \t\r\n]xmlns:([^ \t\r\n]+)[ \t\r\n]+CDATA[ \t\r\n]+(?:#FIXED[ \t\r\n]+)?""/g)) {
                        if (!given.has(el)) given.set(el, new Set());
                        given.get(el).add(d[1]);
                    }
                }
            }
            tokens.push({ t: 'doctype', a, b: XML.doctype.lastIndex }); i = XML.doctype.lastIndex; continue;
        }
        if (s.startsWith('<!', i)) fail(i, 'markup XML does not know: a comment is <!-- … -->, CDATA is <![CDATA[ … ]]>');
        if (s.startsWith('</', i)) {
            XML.close.lastIndex = i;
            const m = XML.close.exec(s);
            if (!m) fail(i, 'a closing tag that is not well formed (</name>)');
            const open = stack.pop();
            if (!open || open.name !== m[1]) fail(i, `</${m[1]}> ${open ? `closes <${open.name}>` : 'has no opening tag'}`);
            tokens.push({ t: 'close', a, b: XML.close.lastIndex }); i = XML.close.lastIndex; continue;
        }
        XML.open.lastIndex = i;
        const m = XML.open.exec(s);
        if (!m) {
            XML.nameStart.lastIndex = i + 1;
            if (!XML.nameStart.test(s)) fail(i, 'a < that does not start a tag (write &lt;)');
            fail(i, 'a tag that is not well formed (attributes are name="value", each once, apart by a space; no < in a value)');
        }
        const [, name, attrs, self] = m;
        if (!stack.length && roots++) fail(i, `a second root element <${name}> (XML has one)`);
        const seen = new Set(), ns = new Set(given.get(name)), names = [];
        const base = i + 1 + name.length;
        XML.attr.lastIndex = 0; let at;
        while ((at = XML.attr.exec(attrs)) !== null) {
            const [, an, v1, v2] = at, v = v1 !== undefined ? v1 : v2, where = base + at.index;
            if (seen.has(an)) fail(where, `the attribute ${an} is given twice in <${name}>`);
            seen.add(an);
            refs(v, where + at[0].length - v.length - 1);
            if (an.startsWith('xmlns:')) {
                if (!v) fail(where, `${an}="" does not declare a namespace`);
                ns.add(an.slice(6));
            } else if (an !== 'xmlns') names.push([an, where]);
        }
        if (name.startsWith('xmlns:')) fail(i, `<${name}>: the prefix xmlns is for declarations only`);
        qname(name, i, ns, 'the element');
        for (const [an, where] of names) qname(an, where, ns, 'the attribute');
        if (!self) stack.push({ name, ns });
        tokens.push({ t: 'open', a, b: XML.open.lastIndex }); i = XML.open.lastIndex;
    }
    if (stack.length) throw new Error(`<${stack[stack.length - 1].name}> is never closed`);
    if (!roots) throw new Error('No XML element found');
    return tokens;
}

/** XML well-formedness without a DOM, as DOMParser judges it (see xmlScan). Throws "Line n: …". */
E.xmlCheck = (s) => { xmlScan(s); };
/** XML minifier: checked first; comments out, whitespace-only text between tags out, the rest as it is. Careful where a space
 *  may be text: beside a CDATA section it stays, and a document that names xml:space or brings rules of its own (a DOCTYPE
 *  with an internal subset) keeps every space it has. */
E.xmlMinify = (s) => {
    const tokens = xmlScan(s), careful = s.includes('xml:space') || tokens.some((k) => k.t === 'doctype' && s.slice(k.a, k.b).includes('['));
    let out = '', text = '', last = '';
    for (const k of tokens) {
        if (k.t === 'comment') continue;                      // the text on both sides of it is one text
        if (k.t === 'text') { text += s.slice(k.a, k.b); continue; }
        if (careful || last === 'cdata' || k.t === 'cdata' || XML.content.test(text)) out += text;
        text = ''; last = k.t;
        out += s.slice(k.a, k.b);
    }
    return careful ? out + text : out;
};

/** Every match of a pattern: g always, plus any of i m s u y (the page uses gm). At most max matches (truncated: there
 *  were more); an empty match steps on by one character, a whole code point under u. */
E.regexMatches = (pattern, text, flags = 'gm', max = 1000) => {
    if (!pattern) throw new Error('Enter a regex pattern');
    const f = [...new Set('g' + String(flags).replace(/[^imsuy]/g, ''))].join('');
    let re; try { re = new RegExp(pattern, f); } catch (e) { throw new Error(e.message); }
    const unicode = f.includes('u');
    const none = (g) => (g === undefined ? null : g);
    const matches = []; let m, truncated = false;
    while ((m = re.exec(text)) !== null) {
        if (matches.length >= max) { truncated = true; break; }
        matches.push({ match: m[0], index: m.index, groups: m.slice(1).map(none), ...(m.groups && { named: Object.fromEntries(Object.entries(m.groups).map(([k, g]) => [k, none(g)])) }) });
        if (!m[0].length) {
            const c = text.charCodeAt(m.index), pair = unicode && c >= 0xD800 && c <= 0xDBFF && (text.charCodeAt(m.index + 1) & 0xFC00) === 0xDC00;
            re.lastIndex = m.index + (pair ? 2 : 1);
            if (re.lastIndex > text.length) break;
        }
    }
    return { matches, truncated };
};

/** JSON.parse with the line, column and a hint for the usual mistakes. */
function jsonWhere(s, e) {
    const m = /position (\d+)/.exec(e.message); if (!m) return e.message;
    const pos = +m[1], pre = s.slice(0, pos), line = pre.split('\n').length, col = pos - pre.lastIndexOf('\n');
    const near = s.slice(Math.max(0, pos - 20), pos + 1); let hint = '';
    if (/,\s*[}\]]$/.test(s.slice(0, pos + 1).replace(/\s+$/, '')) || /,\s*$/.test(pre)) hint = ' A trailing comma is not allowed in JSON.';
    else if (/'/.test(near)) hint = ' JSON strings and keys need double quotes.';
    else if (/\/\/|\/\*/.test(near)) hint = ' JSON has no comments.';
    else if (/[{,]\s*[A-Za-z_]\w*\s*:?$/.test(pre + s[pos])) hint = ' Keys must be in double quotes.';
    return `Line ${line}, column ${col}: ${e.message.replace(/ in JSON at position \d+.*/, '')}.${hint}`;
}
E.jsonIn = (s) => { try { return JSON.parse(s); } catch (e) { throw new Error(jsonWhere(s, e)); } };
const kind = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
E.jsonMinify = (s) => JSON.stringify(E.jsonIn(s));
/** { kind, size (items or keys; null for a scalar), values, depth } of valid JSON; throws with the position otherwise. */
E.jsonStats = (s) => {
    const v = E.jsonIn(s); let n = 0, depth = 0;
    (function walk(x, d) { n++; depth = Math.max(depth, d); if (x && typeof x === 'object') for (const k in x) walk(x[k], d + 1); })(v, 0);
    return { kind: kind(v), size: Array.isArray(v) ? v.length : v && typeof v === 'object' ? Object.keys(v).length : null, values: n, depth };
};
/** view 'Tree', 'Paths' (default) or 'Types'. */
E.jsonParse = (s, m) => {
    const v = E.jsonIn(s); if (m === 'Tree') return JSON.stringify(v, null, 2); const rows = [];
    (function walk(x, p) {
        if (x && typeof x === 'object') {
            if (m === 'Types') rows.push((p || '$') + '  ' + kind(x));
            const ks = Array.isArray(x) ? x.map((_, i) => i) : Object.keys(x);
            if (!ks.length && m !== 'Types') rows.push((p || '$') + ' = ' + JSON.stringify(x));
            for (const k of ks) walk(x[k], Array.isArray(x) ? p + '[' + k + ']' : (/^[A-Za-z_$][\w$]*$/.test(k) ? (p ? p + '.' : '') + k : p + '[' + JSON.stringify(k) + ']'));
        } else rows.push((p || '$') + (m === 'Types' ? '  ' + kind(x) : ' = ' + JSON.stringify(x)));
    })(v, '');
    return rows.join('\n');
};
/** mode 'Stringify' (default) or 'Parse string'. */
E.jsonStringify = (s, m) => {
    if (m === 'Parse string') { const t = s.trim(); const inner = JSON.parse(/^"/.test(t) ? t : '"' + t.replace(/"/g, '\\"') + '"'); return JSON.stringify(E.jsonIn(inner), null, 2); }
    return JSON.stringify(JSON.stringify(E.jsonIn(s)));
};

if (typeof module !== 'undefined' && module.exports) module.exports = E;
else root.DevEngine = E;
})(typeof window !== 'undefined' ? window : this);
