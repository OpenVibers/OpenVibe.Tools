'use strict';

// ═══════════════════════════════════════════════════════════════
// Per-subdomain SEO rendering for the shared tool SPAs.
//
// dev.html and net.html are each served for dozens of subdomains. Without this, every one of
// those pages shipped the hub's <title>, the hub's description and a canonical pointing AT the
// hub — telling search engines that sixty-five distinct tools were all the same page, and that
// the real one was somewhere else. Nothing could rank.
//
// This module rewrites the <head> per request and appends a visible, crawlable content block
// (H1, intro, features, FAQ, related tools) so each tool page has genuine text and internal
// links even before the SPA boots. The content is visible rather than hidden: hidden keyword
// text is a penalty risk, and this copy is genuinely useful to a first-time visitor.
// ═══════════════════════════════════════════════════════════════

const fs = require('fs');
const path = require('path');
const { seoFor, relatedTo, BRAND } = require('./catalog');
const { FAMILY_MAP } = require('../registry/families');
const { frameFor, isFramed, assets } = require('./frame');

// A family's breadcrumb name and hub page (net.openvibe.tools, barcodes.openvibe.tools…).
const familyOf = (rec) => { const f = FAMILY_MAP.get(rec.family) || {}; return { name: f.name || 'Tools', url: f.hub ? `https://${f.hub}.openvibe.tools` : SITE, plural: String(f.name || 'tools').toLowerCase() }; };
const social = require('openvibe-shared/social');
// The look before the first paint, first in <head> (openvibe-shared/look-boot via apps/_shared/look.js).
const { lookFirst } = require('../../../_shared/look');
const lookBoot = require('openvibe-shared/look-boot');

const SITE = 'https://openvibe.tools';
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Page HTML is read once and cached; a tiny LRU keeps rendered variants hot.
const _base = new Map();
function baseHtml(file) {
    if (!_base.has(file)) _base.set(file, lookFirst(fs.readFileSync(file, 'utf8'), lookBoot));
    return _base.get(file);
}
const _rendered = new Map();

function jsonLd(rec, url, related) {
    const app = {
        '@context': 'https://schema.org', '@type': 'SoftwareApplication',
        name: rec.name, url, applicationCategory: 'DeveloperApplication',
        operatingSystem: 'Any (web browser)', description: rec.desc,
        publisher: { '@type': 'Organization', name: BRAND, url: SITE },
        featureList: rec.bullets || undefined,
    };
    const crumbs = {
        '@context': 'https://schema.org', '@type': 'BreadcrumbList',
        itemListElement: [
            { '@type': 'ListItem', position: 1, name: BRAND, item: SITE },
            { '@type': 'ListItem', position: 2, name: familyOf(rec).name, item: familyOf(rec).url },
            { '@type': 'ListItem', position: 3, name: rec.name, item: url },
        ],
    };
    const blocks = [app, crumbs];
    if ((rec.faq || []).length) {
        blocks.push({
            '@context': 'https://schema.org', '@type': 'FAQPage',
            mainEntity: rec.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
        });
    }
    if (related.length) {
        blocks.push({
            '@context': 'https://schema.org', '@type': 'ItemList',
            name: 'Related tools',
            itemListElement: related.map((r, i) => ({ '@type': 'ListItem', position: i + 1, name: r.name, url: `https://${r.sub}.openvibe.tools` })),
        });
    }
    return blocks.map(b => `<script type="application/ld+json">${JSON.stringify(b).replace(/</g, '\\u003c')}</script>`).join('\n');
}

/** The visible content block appended under the tool: real copy, real internal links. */
function contentBlock(rec, related) {
    const { url: hubUrl, plural: hubName } = familyOf(rec);
    return `
<section class="seo-about" id="about-this-tool">
  <div class="seo-about-inner">
    <h2>About the ${esc(rec.name)}</h2>
    <p>${esc(rec.about)}</p>
    ${(rec.bullets || []).length ? `<ul class="seo-features">${rec.bullets.map(b => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}
    ${(rec.faq || []).length ? `<h2>Questions</h2><div class="seo-faq">${rec.faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</div>` : ''}
    ${related.length ? `<h2>Related tools</h2><ul class="seo-related">${related.map(r => `<li><a href="https://${esc(r.sub)}.openvibe.tools"><strong>${esc(r.name)}</strong><span>${esc(r.desc)}</span></a></li>`).join('')}</ul>` : ''}
    <p class="seo-hub"><a href="${hubUrl}">Browse all ${hubName}</a> · <a href="${SITE}">${BRAND} home</a> · <a href="https://openvibe.live">Live streaming</a></p>
  </div>
</section>
<style>
.seo-about{position:relative;z-index:1;max-width:1100px;margin:32px auto 0;padding:20px 16px 28px;border-top:1px solid var(--brd,rgba(255,255,255,.07));color:var(--tx2,#a0a8c4);font-size:.92rem;line-height:1.6}
.seo-about h2{color:var(--tx,#f1f4fb);font-size:1.05rem;font-weight:700;margin:22px 0 10px}
.seo-about h2:first-child{margin-top:0}
.seo-about p{margin:0 0 12px;max-width:72ch}
.seo-features{margin:0 0 4px;padding-left:20px}.seo-features li{margin:4px 0}
.seo-faq{display:grid;gap:6px}.seo-faq details{border:1px solid var(--brd,rgba(255,255,255,.07));border-radius:12px;background:var(--bg2,#12131c)}
.seo-faq summary{cursor:pointer;list-style:none;padding:11px 14px;color:var(--tx,#f1f4fb);font-weight:600}.seo-faq summary::-webkit-details-marker{display:none}
.seo-faq summary::after{content:'+';float:right;color:var(--tx3,#5e6580)}.seo-faq details[open] summary::after{content:'\\2212'}
.seo-faq details p{margin:0;padding:0 14px 12px;max-width:72ch}
.seo-related{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,230px),1fr));gap:8px}
.seo-related a{display:block;padding:10px 12px;border-radius:12px;background:var(--bg2,#12131c);border:1px solid var(--brd,rgba(255,255,255,.07));transition:border-color .15s,transform .15s}
.seo-related a:hover{border-color:var(--ac,#a78bfa);transform:translateY(-1px)}
.seo-related strong{display:block;color:var(--tx,#f1f4fb);font-size:.88rem;font-weight:600}
.seo-related span{display:block;font-size:.76rem;color:var(--tx3,#5e6580);margin-top:2px;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.seo-hub{margin-top:18px;font-size:.84rem}.seo-hub a{color:var(--ac,#a78bfa)}
</style>`;
}

/**
 * Render the SPA file for one subdomain with its own metadata and content.
 * Returns the original HTML untouched when the subdomain is not catalogued.
 */
const MODE_ALIASES = { Text: 'Plain text' };

function renderTool(file, sub, canonicalHost, query = {}) {
    const rec = seoFor(sub);
    if (!rec) return baseHtml(file);
    const framed = isFramed(rec);
    // The tool's own input name (q, and the older aliases) fills the box, so a Try or a shared link runs on open.
    const q = framed ? String(query.q || query.target || query.domain || query.ip || '').slice(0, 2048) : '';
    // ?mode= in a shared link chooses one of the tool's own modes (12-08 walk: mode=To Date opened on Now). Only a real
    // mode is part of the page (and of its cache key), so no other value is echoed or kept. A mode since renamed (the
    // reader's Text -> Plain text) stays linked through its alias, so old shared links keep that mode.
    const wanted = MODE_ALIASES[String(query.mode || '')] || String(query.mode || '');
    const mode = framed && Array.isArray(rec.modes) && rec.modes.includes(wanted) ? wanted : '';
    const key = `${file}::${sub}::${canonicalHost || ''}::${framed ? q : ''}::${mode}`;
    if (_rendered.has(key)) return _rendered.get(key);

    // The registry decides the canonical host (a custom domain may own the tool).
    const url = `https://${canonicalHost || sub + '.openvibe.tools'}`;
    const related = relatedTo(sub, framed ? 3 : 6);   // the frame shows three; a family/hub block shows six
    const title = `${rec.title} | ${BRAND}`;
    let html = baseHtml(file);

    // <head>: title, description, canonical, social cards — each replaced rather than appended
    // so we never ship two competing values.
    html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${esc(title)}</title>`);
    html = html.replace(/<meta\s+name=["']description["'][^>]*>/i, `<meta name="description" content="${esc(rec.desc)}">`);
    html = html.replace(/<meta\s+property=["']og:title["'][^>]*>/i, `<meta property="og:title" content="${esc(rec.title)}">`);
    html = html.replace(/<meta\s+property=["']og:description["'][^>]*>/i, `<meta property="og:description" content="${esc(rec.desc)}">`);
    html = html.replace(/<meta\s+property=["']og:url["'][^>]*>/i, `<meta property="og:url" content="${url}">`);
    html = html.replace(/<link\s+rel=["']canonical["'][^>]*>/i, `<link rel="canonical" href="${url}">`);

    // A tool page whose own HTML names no share image gets the Tools card (its large-image Twitter card had nothing to
    // show: dev, dns, fancy, logo, net, regex, ssl and whois, 2026-10-15). A page with its own image keeps it.
    const card = `https://openvibe.tools${social.url('tools')}`;
    const image = /<meta\s+property=["']og:image["']/i.test(html) ? [] : [
        `<meta property="og:image" content="${card}">`, '<meta property="og:image:width" content="1200">', '<meta property="og:image:height" content="630">',
        `<meta name="twitter:image" content="${card}">`,
    ];
    const frameAssets = framed ? assets() : null;
    const extraHead = [
        ...image,
        ...(frameAssets ? frameAssets.css.map((href) => `<link rel="stylesheet" href="${href}">`) : []),
        `<meta name="ov-tool" content="${esc(sub)}">`,   // the page script reads this: the host may be descriptive, a mirror or a custom domain
        `<meta name="keywords" content="${esc(rec.kw || '')}">`,
        '<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">',
        '<meta name="twitter:card" content="summary_large_image">',
        `<meta name="twitter:title" content="${esc(rec.title)}">`,
        `<meta name="twitter:description" content="${esc(rec.desc)}">`,
        `<meta property="og:site_name" content="${BRAND}">`,
        '<meta property="og:locale" content="en_US">',
        jsonLd(rec, url, related),
    ].join('\n');
    html = html.replace(/<\/head>/i, `${extraHead}\n</head>`);

    // The tool frame (openvibe-shared 4.55.0): replace the old hero, chips and search bar in one go, and keep the
    // page's own run code (it fills .ovk-tool-out). The ?q= value is already in the box.
    if (framed) {
        const frame = frameFor(rec, { q, mode });
        if (/<!-- ov-frame:start -->/.test(html)) html = html.replace(/<!-- ov-frame:start -->[\s\S]*?<!-- ov-frame:end -->/, frame);
        html = html.replace(/<body(\s[^>]*)?>/i, (m, attrs = '') => { const cls = /\sclass="([^"]*)"/.exec(attrs || ''); const next = cls ? attrs.replace(cls[0], ` class="${cls[1]} ov-tool-page"`) : `${attrs || ''} class="ov-tool-page"`; return `<body${next}>`; });
        if (frameAssets) html = html.replace(/<\/body>/i, `${frameAssets.js.map((src) => `<script src="${src}"></script>`).join('\n')}\n</body>`);
    }

    // Visible content + internal links, under the tool and above the footer. It used to go before </body>, after the
    // footer (the owner, 2026-10-28: "is it intentional to have content after the bottom nav bar like this?"); a page
    // without a footer mount still gets it before </body>.
    if (!framed) {
        const block = contentBlock(rec, related);
        html = /<div id="ov-footer"/i.test(html) ? html.replace(/<div id="ov-footer"/i, `${block}\n<div id="ov-footer"`) : html.replace(/<\/body>/i, `${block}\n</body>`);
    }

    if (_rendered.size > 200) _rendered.clear();
    _rendered.set(key, html);
    return html;
}

module.exports = { renderTool, SITE };
