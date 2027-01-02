/* openvibe.tools — progressive enhancement for the server-rendered pages.
 * Without this file every page still works: search is a plain GET form. With it: shared navbar and
 * footer, instant search from the cached catalog, and the query kept in the URL (?q=) so results
 * can be shared, reloaded and reached with Back. */
(function () {
    'use strict';
    var cookie = function (n) { var m = document.cookie.match(new RegExp('(?:^|; )' + n + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : null; };
    var token = null; try { token = cookie('ov_token') || localStorage.getItem('ov_token'); } catch (e) { token = cookie('ov_token'); }
    // The phone's bottom bar (12-09, UI note #382: Tools was one of four sites without it, so a phone reached All tools,
    // Make and Developers only through the menu). A category page (/text-tools …) lights All tools.
    var here = location.pathname;
    var appBar = [
        { label: 'Home', href: '/', icon: 'home', active: here === '/' },
        { label: 'All tools', href: '/all-tools', icon: 'grid', active: here === '/all-tools' || /^\/[a-z-]+-tools$/.test(here) || here === '/maps-and-food' },
        { label: 'Make', href: '/make', icon: 'hammer', active: here.indexOf('/make') === 0 },
        { label: 'Developers', href: '/developers', icon: 'code', active: here.indexOf('/developers') === 0 },
    ];
    var links = Array.from(document.querySelectorAll('#navbar-mount [data-ov-nav-link]')).map(function (a) { return { label: a.textContent, href: a.getAttribute('href') }; });
    try { if (window.OpenVibeNavbar) OpenVibeNavbar.init({ service: 'tools', links: links, apiBase: 'https://openvibe.network', token: token, history: { type: 'tool', title: document.title, image_url: document.querySelector('meta[property="og:image"]')?.content || null }, silentLogin: 'https://openvibe.tools/auth/login?silent=1&next={url}', appBar: appBar }); } catch (e) { /* non-critical */ }
    // The shared footer redraws itself in the browser (footer.js render(): the live Frame's links replace the
    // server-printed ones), which would undo the server's own treatment in siteFooter: a site the registry calls
    // placeholder or retired linked again, and no plain-words label on any site link (the dot pause). The server names
    // the sites it does not link on the footer element (data-ovt-unlinked: ids, data-ovt-unlinked-origins), which the
    // redraw leaves in place, and the same treatment is re-applied after it and after every later redraw (the live
    // Frame answering replaces the mount again). Only those sites go: a site missing from the printed snapshot is not
    // down, the live Frame may simply know it first (a new alpha site). A column a removal touched gets its folded
    // header rebuilt from the links left (the first four marks, or the count), or goes when none are left. Our own
    // changes re-fire the observer once and then change nothing, so it settles. No printed footer, nothing to hold.
    var footerEl = document.getElementById('ov-footer');
    var words = function (v) { return String(v || '').split(/\s+/).filter(Boolean); };
    var downSites = new Set(footerEl ? words(footerEl.getAttribute('data-ovt-unlinked')) : []);
    var downOrigins = new Set(footerEl ? words(footerEl.getAttribute('data-ovt-unlinked-origins')) : []);
    var originOf = function (href) { try { return new URL(href).origin; } catch (e) { return ''; } };
    function holdFooterSites() {
        if (!footerEl) return;
        var touched = [];
        footerEl.querySelectorAll('a[data-ovf-site]').forEach(function (a) {
            if (downSites.has(a.getAttribute('data-ovf-site')) || downOrigins.has(originOf(a.getAttribute('href')))) {
                var col = a.closest ? a.closest('nav.ovf-site-group') : null;
                if (col && touched.indexOf(col) < 0) touched.push(col);
                a.remove();
                return;
            }
            if (a.hasAttribute('aria-label')) return;
            var span = a.querySelector('span'), shown = span ? span.textContent : '';
            if (shown) a.setAttribute('aria-label', shown.replace(/\.(?=[A-Za-z])/g, ' '));
        });
        touched.forEach(function (col) {
            var left = Array.prototype.slice.call(col.querySelectorAll('a[data-ovf-site]'));
            if (!left.length) { col.remove(); return; }
            var head = col.querySelector('.ovf-fold-n');
            if (!head) return;
            if (/^\s*\d+\s+links?\s*$/.test(head.textContent)) { head.textContent = left.length + (left.length === 1 ? ' link' : ' links'); return; }
            head.textContent = '';
            left.slice(0, 4).forEach(function (l) { var i = l.querySelector('i'); if (i) head.appendChild(i.cloneNode(true)); });
        });
    }
    try { if (window.OpenVibeFooter) OpenVibeFooter.init({ service: 'tools', variant: 'full', mount: '#ov-footer', apiBase: 'https://openvibe.network', updates: '/updates', links: [{ heading: 'OpenVibe.Tools', items: [{ name: 'Tools API & developer docs', url: '/developers' }, { name: 'OpenAPI document', url: '/api/v1/openapi.json' }, { name: 'llms.txt', url: '/llms.txt' }] }, { heading: 'For AI agents & developers', items: [{ name: 'Agent manifest', url: '/.well-known/agent.json' }, { name: 'MCP servers', url: '/.well-known/mcp.json' }, { name: 'llms.txt', url: '/llms.txt' }, { name: 'OpenVibe for agents', url: 'https://openvibe.network/agents' }] }] }); } catch (e) { /* */ }
    holdFooterSites();
    if (footerEl && typeof MutationObserver !== 'undefined') {
        try { new MutationObserver(holdFooterSites).observe(footerEl, { childList: true, subtree: true }); } catch (e) { /* the one hold above stands */ }
    }

    // Cards link to the search-friendly host; people go straight to the short one (no redirect hop).
    document.addEventListener('click', function (e) {
        var a = e.target.closest && e.target.closest('a[data-go]');
        if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault(); location.href = a.getAttribute('data-go');
    });

    // The home's live example: real client-side transforms of what the visitor types. The server
    // renders the same defaults, so the promo card still reads without this file.
    var demo = document.getElementById('demo-text');
    if (demo) {
        var demoFancy = document.getElementById('demo-fancy');
        var demoCase = document.getElementById('demo-case');
        var demoCount = document.getElementById('demo-count');
        function demoBold(s) {
            return Array.from(s).map(function (ch) {
                var u = ch.codePointAt(0);
                if (u >= 65 && u <= 90) return String.fromCodePoint(0x1D4D0 + u - 65);
                if (u >= 97 && u <= 122) return String.fromCodePoint(0x1D4EA + u - 97);
                return ch;
            }).join('');
        }
        function demoTitle(s) { return s.replace(/\S+/g, function (w) { return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); }); }
        function demoCountText(s) { var w = (s.trim().match(/\S+/g) || []).length, n = Array.from(s).length; return w + ' word' + (w === 1 ? '' : 's') + ' · ' + n + ' character' + (n === 1 ? '' : 's'); }
        function updateDemo() {
            var v = demo.value || '';
            if (demoFancy) demoFancy.textContent = demoBold(v);
            if (demoCase) demoCase.textContent = demoTitle(v);
            if (demoCount) demoCount.textContent = demoCountText(v);
        }
        demo.addEventListener('input', updateDemo);
        updateDemo();
    }

    // On a phone the hero's search box shows about half the long placeholder, so it was cut mid-quote
    // (2026-10-29 review). Keep the hint whole below 640 px; the server still renders the full one.
    var heroInput = document.querySelector('.search input[name="q"]');
    if (heroInput) {
        var wideHint = heroInput.getAttribute('placeholder') || '', narrowHint = 'Try “merge pdf” or “dns lookup”';
        var fitHint = function () { if (!heroInput.value) heroInput.setAttribute('placeholder', window.innerWidth < 640 ? narrowHint : wideHint); };
        fitHint();
        window.addEventListener('resize', fitHint);
    }

    var input = document.getElementById('q'), results = document.getElementById('results');
    if (!input || !results) return;
    var grid = document.getElementById('results-grid'), empty = document.getElementById('results-empty');
    // Lists include the category grid and checkbox folds, which are divs rather than sections.
    var catalog = null, loading = null, others = [].slice.call(document.querySelectorAll('main > section:not(#results):not(#recent), main > .jobs, main > .fold-block'));
    var recentSec = document.getElementById('recent'), recentReady = false;

    function load() {
        if (catalog) return Promise.resolve(catalog);
        if (loading) return loading;
        loading = fetch('/api/catalog.json').then(function (r) { if (!r.ok) throw new Error('Catalog did not answer'); return r.json(); }).then(function (j) {
            catalog = j.tools.map(function (t) { return { t: t, name: t.name.toLowerCase(), kw: (t.keywords || []).join(' ').toLowerCase(), hay: [t.tagline, t.description, t.id].join(' ').toLowerCase() }; });
            return catalog;
        }).catch(function () { loading = null; return []; });
        return loading;
    }
    function find(q, entries) {
        var terms = q.toLowerCase().split(/[^a-z0-9.+#]+/).filter(Boolean).slice(0, 8);
        return entries.map(function (c) {
            var s = 0;
            for (var i = 0; i < terms.length; i++) { var w = terms[i]; var hit = 0; if (c.name.indexOf(w) >= 0) hit += 5; if (c.t.id === w) hit += 4; if (c.kw.indexOf(w) >= 0) hit += 3; else if (c.hay.indexOf(w) >= 0) hit += 1; if (!hit) return null; s += hit; }
            return { s: s, t: c.t };
        }).filter(Boolean).sort(function (a, b) { return b.s - a.s || a.t.name.localeCompare(b.t.name); }).slice(0, 24).map(function (x) { return x.t; });
    }
    function card(t) {
        var a = document.createElement('a'); a.className = 'tool'; a.href = t.url; if (t.hosts.short) a.setAttribute('data-go', 'https://' + t.hosts.short + '/');
        var ic = document.createElement('span'); ic.className = 'ov-icon'; ic.dataset.icon = t.icon; ic.dataset.fx = 'none'; ic.style.setProperty('--ovi-size', '36px');
        var box = document.createElement('span'); box.className = 'tool-t';
        var b = document.createElement('b'); b.textContent = t.name; var s = document.createElement('small'); s.textContent = t.tagline; var i = document.createElement('i'); i.textContent = t.hosts.short || t.hosts.canonical;
        box.appendChild(b); box.appendChild(s); box.appendChild(i); a.appendChild(ic); a.appendChild(box); return a;
    }
    // Favourites (signed in: the account's, on every device and my.openvibe.network; otherwise this
    // browser's). Each card can be starred wherever it is shown; every star for a tool stays in step.
    var favs = [], favReady = null, heading = results.querySelector('h2');
    function isFav(id) { return favs.indexOf(id) >= 0; }
    function starred(t) {
        var w = document.createElement('div'); w.className = 'tool-wrap';
        var b = document.createElement('button'); b.type = 'button'; b.className = 'fav'; b.setAttribute('data-tool', t.id);
        paint(b, t.name, isFav(t.id));
        b.addEventListener('click', function () {
            var on = b.getAttribute('aria-pressed') !== 'true'; b.disabled = true;
            fetch('/api/v1/me/favorites/' + encodeURIComponent(t.id), { method: on ? 'PUT' : 'DELETE', credentials: 'same-origin' })
                .then(function (r) { return r.ok ? r.json() : null; })
                .then(function (res) { if (res && res.favorites) { favs = res.favorites; syncStars(); } })
                .catch(function () { /* unchanged */ })
                .then(function () { b.disabled = false; });
        });
        w.appendChild(card(t)); w.appendChild(b); return w;
    }
    function paint(b, name, on) { b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.textContent = on ? '\u2605' : '\u2606'; b.setAttribute('aria-label', (on ? 'Remove ' : 'Add ') + name + (on ? ' from' : ' to') + ' favourites'); }
    function syncStars() {
        [].forEach.call(document.querySelectorAll('button.fav[data-tool]'), function (b) {
            var id = b.getAttribute('data-tool'), c = catalog && catalog.filter(function (x) { return x.t.id === id; })[0];
            paint(b, c ? c.t.name : id, isFav(id));
        });
    }
    // Ctrl+K (or /) on an empty search: your favourites, ready to open with the keyboard.
    function showFavorites() {
        if (input.value.trim()) return;
        (favReady || Promise.resolve()).then(load).then(function (entries) {
            if (input.value.trim() || !favs.length) return;
            var byId = {}; entries.forEach(function (c) { byId[c.t.id] = c.t; });
            var list = favs.map(function (id) { return byId[id]; }).filter(Boolean);
            if (!list.length) return;
            heading.textContent = 'Your favourites'; empty.hidden = true;
            grid.replaceChildren.apply(grid, list.map(starred));
            results.hidden = false; others.forEach(function (x) { x.hidden = true; }); if (recentSec) recentSec.hidden = true;
            mountIcons(grid);
        });
    }
    var shownQ = '';   // the words whose matches the grid shows
    function show(q, push) {
        q = q.trim(); shownQ = '';
        heading.textContent = 'Results';
        var url = new URL(location.href); if (q) url.searchParams.set('q', q); else url.searchParams.delete('q');
        if (url.href !== location.href) history[push ? 'pushState' : 'replaceState']({ q: q }, '', url);
        if (!q) { results.hidden = true; others.forEach(function (s) { s.hidden = false; }); if (recentSec) recentSec.hidden = !recentReady; return; }
        load().then(function (entries) {
            if (input.value.trim() !== q) return;
            var hits = find(q, entries);
            hits = hits.filter(function (t) { return isFav(t.id); }).concat(hits.filter(function (t) { return !isFav(t.id); }));
            grid.replaceChildren.apply(grid, hits.map(starred)); empty.hidden = hits.length > 0; shownQ = hits.length ? q : '';
            results.hidden = false; others.forEach(function (s) { s.hidden = true; }); if (recentSec) recentSec.hidden = true;
            mountIcons(grid);
        });
    }
    var timer = null;
    input.addEventListener('focus', load, { once: true });
    input.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(function () { show(input.value, false); }, 90); });
    // The home's box is "Ask Vibe which tool" too: Enter goes to the first tool shown under it; words that match none ("I want
    // to merge PDFs") go to the form's /ask-tool, which opens the one clear tool or the search.
    input.form.addEventListener('submit', function (e) {
        var q = input.value.trim(), first = q && q === shownQ && grid.querySelector('a');
        if (q && !first && /\/ask-tool$/.test(input.form.action)) return;
        e.preventDefault(); if (first) { clearTimeout(timer); first.focus(); } else show(input.value, true);   // a pending redraw would lose this focus
    });
    window.addEventListener('popstate', function () { var q = new URL(location.href).searchParams.get('q') || ''; input.value = q; show(q, false); });
    document.addEventListener('keydown', function (e) {
        var k = (e.key || '').toLowerCase();
        if ((k === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey) || (e.key === '/' && document.activeElement !== input && !/input|textarea|select/i.test(document.activeElement.tagName))) { e.preventDefault(); input.focus(); input.select(); showFavorites(); }
        else if (e.key === 'Escape' && !input.value.trim() && !results.hidden) show('', false);
    });

    // Your tools: favourites first (signed in: starred here or on my.openvibe.network), then recent tools,
    // this person's (every device they sign in to) or this browser's. Filled in after load.
    function mountIcons(el) { if (window.OpenVibeIcons) OpenVibeIcons.mount(el); else if (!document.getElementById('ov-icons-loader')) { var sc = document.createElement('script'); sc.id = 'ov-icons-loader'; sc.src = '/shared/ov-icons.js'; document.head.appendChild(sc); } }
    favReady = fetch('/api/v1/me/recent-tools', { credentials: 'same-origin' }).then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) { favs = (d && d.favorites) || []; if (catalog) syncStars(); return d; }).catch(function () { return null; });
    if (recentSec) favReady.then(function (d) {
        if (!d || ((!d.recent || !d.recent.length) && !favs.length)) return null;
        return load().then(function (entries) {
            var byId = {}; entries.forEach(function (c) { byId[c.t.id] = c.t; });
            var ids = favs.concat(d.recent.map(function (e) { return e.tool; }).filter(function (id) { return favs.indexOf(id) < 0; }));
            var list = ids.map(function (id) { return byId[id]; }).filter(Boolean).slice(0, Math.max(8, favs.length));
            if (!list.length) return;
            var g = document.getElementById('recent-grid');
            g.replaceChildren.apply(g, list.map(starred));
            document.getElementById('recent-note').textContent = d.mode === 'account' ? 'On every device you sign in to' : 'On this browser';
            recentReady = true; if (!input.value.trim()) recentSec.hidden = false;
            mountIcons(g);
        });
    }).catch(function () { /* optional */ });
    var q0 = new URL(location.href).searchParams.get('q'); if (q0) { input.value = q0; show(q0, false); }
})();

// The headline's phrases are links already in the page; this shows them in turn, once through, then rests on the
// first. The button pauses, or plays it again. Motion off keeps the first; Calm rotates as usual. Never an aria-live region.
(function () {
    const el = document.getElementById('tool-headline');
    const items = el ? Array.from(el.querySelectorAll('.hm-ph')) : [];
    if (items.length < 2) return;
    const still = () => document.documentElement.getAttribute('data-ov-motion') === 'off';
    const control = document.getElementById('headline-motion');
    let i = 0, timer = 0, paused = false, rested = false;
    const show = (n) => {
        const from = items[i], to = items[n];
        if (from === to) return;
        from.classList.add('is-out'); from.classList.remove('is-on'); from.setAttribute('aria-hidden', 'true'); from.tabIndex = -1;
        setTimeout(() => from.classList.remove('is-out'), 500);
        to.classList.add('is-on'); to.removeAttribute('aria-hidden'); to.removeAttribute('tabindex');
        i = n;
    };
    const update = () => {
        clearInterval(timer); timer = 0;
        if (control) control.hidden = still();
        if (still()) { show(0); return; }
        if (!paused && !rested && !document.hidden) timer = setInterval(() => {
            if (el.matches(':hover') || el.contains(document.activeElement)) return;
            const next = (i + 1) % items.length;
            show(next);
            if (next === 0) { rested = true; update(); }
        }, 3200);
        if (!control) return;
        const say = paused || rested ? 'Play the headline' : 'Pause the headline';
        control.setAttribute('aria-label', say); control.title = say; control.classList.toggle('is-paused', paused || rested);
    };
    if (control) control.addEventListener('click', () => { if (rested) rested = paused = false; else paused = !paused; update(); });
    window.addEventListener('ov:display', update);
    document.addEventListener('visibilitychange', update);
    update();
})();
