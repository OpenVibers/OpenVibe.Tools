'use strict';
// robots.txt, sitemap.xml and llms.txt of a tool's own host (2026-12-06). openvibe.tools always had them; json.openvibe.tools,
// pdf.openvibe.tools and about 180 others answered with the tool's page (200, text/html), a 404, or another family's sitemap,
// depending on which app served the host. They are answered here, at the door, from the registry, so every host has its own and
// an app cannot forget them:
//
//   robots.txt   every crawler, every page; the calls that run a tool (POST only) and sign-in are kept out
//   sitemap.xml  the tool's canonical address; a family's host also lists its tools
//   llms.txt     what the tool does, where it is, how to run it from code, and the tools beside it
//
// A short or mirror host answers the same files: they name the canonical host, as rel=canonical does.
const seo = require('openvibe-shared/seo');
const registry = require('./index');

const APEX = `https://${registry.APEX}`;
const NEAR = 12;

function robots(info) {
    return seo.robotsTxt({ sitemaps: [`https://${info.canonicalHost}/sitemap.xml`, `${APEX}/sitemap.xml`], disallow: ['/api/v1/tools/*/run', '/api/v1/jobs', '/auth/'], allowAI: true });
}

const toolsOf = (family) => registry.get().tools.filter((t) => !t.external && (t.family === family || (t.alsoIn || []).includes(family)));

function sitemap(info) {
    const own = { loc: `https://${info.canonicalHost}/`, changefreq: 'weekly', priority: 0.9 };
    return seo.sitemapXml([own, ...(info.kind === 'family' ? toolsOf(info.item.id).filter((t) => t.url !== own.loc).map((t) => ({ loc: t.url, changefreq: 'weekly', priority: 0.8 })) : [])]);
}

/** How a tool runs from code, from its own descriptor (registry/descriptors.js), or null when it does not. */
function runOf(id) {
    const d = (require('./descriptors').snapshot().tools || []).find((t) => t.id === id);
    return d && d.api && d.run && d.status !== 'unavailable' ? d.run : null;
}

function llms(info) {
    const x = info.item;
    const link = (t) => ({ title: t.name, url: t.url, html: true, note: t.tagline });
    const run = info.kind === 'tool' ? runOf(x.id) : null;
    const near = info.kind === 'tool' ? toolsOf(x.family).filter((t) => t.id !== x.id).slice(0, NEAR) : toolsOf(x.id);
    return seo.llmsTxt({
        name: x.name, summary: x.tagline, details: x.description,
        sections: [
            { title: 'Use it', links: [
                { title: x.name, url: `https://${info.canonicalHost}/`, html: true, note: 'in a browser, no account needed' },
                ...(run ? [
                    { title: 'Run it from code', url: `${APEX}/api/v1/tools/${x.id}`, html: true, note: `${run.method} ${APEX}${run.path}; this address describes its input, output and limits (JSON)` },
                    { title: 'As an MCP server', url: `${APEX}/mcp`, html: true, note: 'every tool that runs from code, for an agent' },
                ] : []),
            ] },
            ...(near.length ? [{ title: info.kind === 'tool' ? 'Tools beside it' : 'Its tools', links: near.map(link) }] : []),
        ],
        optional: [
            { title: 'Every OpenVibe tool', url: `${APEX}/llms.txt` },
            { title: 'The catalogue (JSON)', url: `${APEX}/api/catalog.json` },
            { title: 'Developer guide', url: `${APEX}/developers`, html: true },
        ],
    });
}

const FILES = {
    '/robots.txt': [robots, 'text/plain; charset=utf-8'],
    '/sitemap.xml': [sitemap, 'application/xml; charset=utf-8'],
    '/llms.txt': [llms, 'text/plain; charset=utf-8'],
};

/** Answer one of the three files for a tool's or a family's host. → true when it did. */
function answer(info, req, res) {
    const file = (req.method === 'GET' || req.method === 'HEAD') && Object.hasOwn(FILES, req.path) ? FILES[req.path] : null;
    if (!file || !info || !info.item || (info.kind !== 'tool' && info.kind !== 'family')) return false;
    res.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400').set('Content-Type', file[1]).send(file[0](info));
    return true;
}

module.exports = { answer };
