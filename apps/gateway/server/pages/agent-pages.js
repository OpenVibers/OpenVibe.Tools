'use strict';
// The Markdown twins of openvibe.tools' public pages (openvibe-shared/agent-layer): the directory, every family and
// /all-tools. A tool's twin lives in site.js's /tool/:id.md with the tool's primary host as canonical (a /tool page
// would be a second canonical). They are the same pageIndex/pageFamily/pageAll renderers the site serves,
// so a twin cannot drift from its page; /developers too. The noindex search page and the API pages have no twin.
const site = require('./site');
const registry = require('../registry');

function createAgentPages({ opens = null, discovery = null } = {}) {
    async function renderPublicPage(path) {
        const p = String(path || '/').replace(/\/+$/, '') || '/';
        if (p === '/') {
            // The same two reads as the home's own route (site.js): the week's opens and the usage snapshot, so the twin's
            // "Tools people use" has the page's uses, risers and new tools; a read that fails says so, as the page does.
            const top = opens ? await opens.top(7, 12).catch(() => []) : [];
            const activity = discovery ? await discovery.snapshot().catch(() => ({ available: false })) : { available: false };
            return { html: site.pageIndex(top, activity) };
        }
        if (p === '/all-tools') return { html: site.pageAll() };
        // The API guide (11-03: llms.txt listed it as HTML; for an agent it is the page that matters most).
        if (p === '/developers') return { html: site.pageDevelopers() };
        // Make a tool (11-28: llms.txt listed /make.md and agents got a 404).
        if (p === '/make') return { html: site.pageMake() };
        const f = registry.get().families.find((x) => x.path === p);
        return f ? { html: site.pageFamily(f) } : null;
    }

    return { renderPublicPage };
}

module.exports = { createAgentPages };
