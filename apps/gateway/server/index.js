'use strict';

// ═══════════════════════════════════════════════════════════════
// openvibe.tools — Gateway Server
//
// Serves the apex directory page plus the Host-header-routed tool
// subdomains: Net.OpenVibe (38 network tools), Dev.OpenVibe
// (26 developer tools), and Paste.OpenVibe (backed by OpenVibe.Community).
//
// Identity lives on OpenVibe.Network — this service is an OAuth2
// CLIENT (`tools`). See server/auth/routes.js for the session layer.
// No local database: config falls back to defaults and auth is
// verified offline against the Network's public key.
// ═══════════════════════════════════════════════════════════════

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const path = require('path');

const config = require('./config');
// IndexNow: with INDEXNOW_KEY set, serve its key file; Tools publishes no user-created pages, so nothing pings.
const { mountToolsIndexNow } = require('./seo/indexnow');
const { BRAND } = require('openvibe-shared/brand');
const { createAuthClient, createAuthRoutes, extractToken, fedcmCors } = require('./auth/routes');
const createNetRoutes = require('./net/routes');
const { NET_TOOL_MAP, NET_ALIASES } = require('./net/config');
const createDevRoutes = require('./dev/routes');
const { DEV_TOOL_MAP, DEV_ALIASES } = require('./dev/config');
const { CODES } = require('./seo/catalog');
const { createGuard, TRUST_PROXY } = require('../../_shared/guard');
const { createNetworkSender } = require('openvibe-sdk/account-data');   // ADR-033: Tools' part of an export, back to Network

const app = express();
// SEO-3: /openapi.json, where agents look first, is the gateway's own document (server/openapi.js).
app.get('/openapi.json', (req, res) => res.redirect(308, '/api/v1/openapi.json'));
// Network's sign-out-everywhere cutoffs for every Tools app (./revocation-events.js): before any body parser.
app.post('/internal/events', ...require('./revocation-events').handler());
// What this deploy runs (ADR-016); the shared navbar's release-watch polls it on every tool host.
const release = require('../../_shared/release').toolsRelease('gateway', require);   // its components: apps/_shared/release.js

// The satellites on this host (ports), for readiness, the analytics roll-up, the run API and the
// jobs facade. TOOLS_SATELLITE_PORTS="img=5012,yt=5013" overrides single entries (tests, a moved unit).
const SATELLITES = require('../../_shared/tools/satellites').satellitePorts();
const SATELLITE_BY_PORT = new Map(Object.entries(SATELLITES).map(([name, port]) => [port, name]));

// Metrics (GET /metrics, direct loopback callers only) and readiness (roadmap Track O). The metrics
// middleware goes first so it sees every request, proxied ones included; /api/ready is mounted after
// the host router, so on a satellite's host it is the satellite's own.
const { observe, checks: ready } = require('../../_shared/observe');
const registry = require('./registry');
// Every tool's descriptor (tools.tool@1, ADR-027) for GET /api/v1/tools[/:id[/schema]]; checked with
// openvibe-contracts on every build, a failure is the tool_registry readiness row, never a crash.
const toolRegistry = require('./registry/descriptors');
const { createToolsApi, exceptRegistry } = require('../../_shared/tools/http');
let auth = null;   // created below; the key check reads it at request time

// ── Guard (apps/_shared/guard) ───────────────────────────────
// Who is asking (Network sign-in with aud openvibe.tools, service tokens, the browser session, else
// the address), the tools-api quota, the net and dev tools' quotas by descriptor, the per-target
// throttle, the port-scan cap, webhook bin caps and the abuse log (PostgreSQL guard_abuse). The Network key is
// the OAuth client's (loaded and retried by it). TOOLS_GUARD=enforce (default) refuses; report records
// what it would refuse.
// The one `tools` database and the shared Valkey (plan T8, decisions 3 and 4).
const toolsDb = require('../../_shared/db').openToolsDb({ createDb: require('openvibe-sdk/db').createDb, service: 'tools-gateway' });
const workerStore = require('./workers/store').createStore(toolsDb.db);
const workerHub = require('./workers/hub').createHub({ WebSocketServer: require('ws').WebSocketServer, store: workerStore });
const workerRouter = require('./workers/router').createRouter({ hub: workerHub, store: workerStore, db: toolsDb.db, dir: require('path').resolve(__dirname, '../data/worker-results') });
// A result a node sent back in pieces, streamed once to the satellite that runs the job.
app.get('/api/internal/workers/result/:ref', (req, res) => {
    if (!require('../../_shared/internal-token').loopbackOnly(req)) return res.sendStatus(404);
    workerRouter.serve(req.params.ref, res);
});
app.post('/api/internal/workers/dispatch', (req, res, next) => {
    if (!require('../../_shared/internal-token').loopbackOnly(req)) return res.sendStatus(404);
    next();
}, express.json({ limit: '1kb' }), async (req, res) => {
    if (!/^job_[0-9A-HJKMNP-TV-Z]{26}$/.test(req.body?.job_id || '')) return res.sendStatus(400);
    const ctrl = new AbortController();
    res.on('close', () => { if (!res.writableFinished) ctrl.abort(); });
    try { res.json(await workerRouter.route(req.body.job_id, ctrl.signal)); }
    catch { if (!res.headersSent) res.status(503).json({ error: 'Worker placement unavailable' }); }
});

app.get('/worker/install.sh', (_req, res) => { res.type('text/plain'); res.sendFile(require('path').resolve(__dirname, '../../worker/install.sh')); });
app.get('/api/v1/workers/status', async (_req, res) => {
    try { res.json({ protocol: 1, dry_run: true, transport: 'outbound-websocket', accepts: ['img.process', 'docs.process', 'audio.process'], routing_enabled: !!(await workerStore.routing())?.enabled, strategy: 'owner-order/free-slots/recent-latency', fallback: 'host' }); }
    catch { res.status(503).json({ error: 'Worker registry unavailable' }); }
});
const toolsValkey = require('../../_shared/db').openToolsValkey({ createValkey: require('openvibe-sdk/valkey').createValkey });
// The account export and deletion (ADR-033, ./account-data.js): what Tools holds about a person, and the erasure
// of it. The network sender posts Tools' part of an export back to Network with Tools' own token.
const accountData = require('./account-data').create({ db: toolsDb.db, log: console });
const accountSend = config.oauth.clientSecret ? createNetworkSender({
    networkInternalUrl: config.networkInternalUrl, clientId: config.oauth.clientId, clientSecret: config.oauth.clientSecret,
}) : null;
require('./revocation-events').configure({ db: toolsDb.db, valkey: toolsValkey, account: accountData, send: accountSend });
const guard = createGuard({
    app: 'gateway', db: toolsDb.db, valkey: toolsValkey, contracts: require('openvibe-contracts'),
    specs: [...require('./net/descriptors').SPECS, ...require('./dev/descriptors').SPECS],
    issuer: config.networkUrl,
    keys: { get: () => (auth && auth.client.publicKey) || null, ensure: () => (auth ? auth.ensureKey() : Promise.resolve(null)) },
});
// Serve only once the schema is in: the first PGlite migration must not run inside a request (it
// would block the event loop and time out a satellite's readiness check).
app.use((req, res, next) => toolsDb.ready.then(() => next(), next));
const { telemetry } = require('openvibe-sdk/service');   // request telemetry (apps/_shared/observe.js, plan T1)
const { createPgTelemetrySink, startTelemetryRetention } = require('openvibe-sdk/telemetry');
const obs = observe({ telemetry,
    app, metrics: require('openvibe-shared/metrics'), ready: require('openvibe-shared/ready'),
    service: 'tools', release: release.release, mountReady: false,
    normalize: (req) => {
        if (req.ovHost && req.ovHost.port) return `proxy:${SATELLITE_BY_PORT.get(req.ovHost.port) || 'other'}`;
        if (req.baseUrl === '/api/pastes') return '/api/pastes/*';
        if (isNetHost(req)) return 'page:net';
        if (isDevHost(req)) return 'page:dev';
        if (isCodesHost(req)) return 'page:codes';
        return null;
    },
    checks: [
        {
            name: 'catalog', required: true, description: 'the tool catalog every apex page, host route and proxy decision is built from',
            check: () => { const n = registry.get().tools.length; return n > 0 ? { ok: true, detail: { tools: n } } : 'catalog is empty'; },
        },
        ready.postgres('tools_db', () => toolsDb.db, { description: 'the one tools database (guard_abuse, revocations)' }),
        ready.networkKey('network_key', () => auth && auth.client.publicKey, { description: 'verifies signed-in visitors offline; signed-out use works without it' }),
        {
            name: 'service_directory', required: false, description: 'other services\' origins from the Network registry (a built-in fallback list is used without it)',
            check: () => { const s = registry.services.status(); return s.source === 'registry' ? { ok: true, detail: { as_of: s.as_of, last_ok: s.last_ok } } : `using the built-in fallback list${s.last_error ? ` (${s.last_error})` : ''}`; },
        },
        ready.upstream('community', `${config.communityUrl}/api/ready`, { description: 'paste API proxy (pastes.openvibe.tools)' }),
        toolRegistry.readyCheck(),
        ...Object.entries(SATELLITES).map(([name, port]) => ready.upstream(`satellite_${name}`, `http://127.0.0.1:${port}/api/ready`, { description: `${name} satellite (port ${port}); its hosts fail without it` })),
    ],
});
guard.attachMetrics(obs.registry);
// GET /release.json (ADR-016) and POST /release-metrics, which the shared navbar's release-watch reports
// its update outcomes to (release_client_updates_total on /metrics): openvibe-shared release.mount.
release.mount(app, { registry: obs.registry });

function getRequestHost(req) {
    return String(req.headers.host || '').split(':')[0].toLowerCase();
}

// ── Security ─────────────────────────────────────────────────
// One hop: the host's nginx, which applies Cloudflare's real IP (real_ip_header CF-Connecting-IP) and
// sets X-Forwarded-For to $remote_addr, on loopback (TRUST_PROXY). req.ip is that address; anything a
// client put in its own X-Forwarded-For is never believed (myip, rate limits, forwarded IPs). The
// satellites this gateway proxies to get req.ip as their one hop (registry/host-middleware.js).
app.set('trust proxy', TRUST_PROXY);

app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            // 'wasm-unsafe-eval': the barcode scanner's ZXing reader is WebAssembly (codes.html), served from /vendor here.
            scriptSrc: ["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'", "https://openvibe.network", "https://openvibe.live", "cdn.jsdelivr.net", "https://static.cloudflareinsights.com"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            fontSrc: ["'self'"],
            imgSrc: ["'self'", "data:", "blob:", "https://openvibe.network", "https://openvibe.media"],
            // openvibe.events: release notifications (release-watch's EventSource, openvibe-shared 2.13.0).
            // The navbar's Messages count asks Chat (openvibe-shared 4.130.0).
            connectSrc: ["'self'", "https://openvibe.chat", "https://cloudflareinsights.com", "https://openvibe.network", "https://openvibe.quest", "https://openvibe.tools", "https://*.openvibe.tools", "https://openvibe.media", "https://openvibe.live", "https://openvibe.games", "https://openvibe.events"],
            // the hidden /sso/check sign-in probe, and the sandbox a code tool people made runs in (made/sandbox.js)
            frameSrc: ["https://openvibe.network", "'self'", "https://openvibe.chat"],
            scriptSrcAttr: ["'unsafe-inline'"],
        },
    },
    crossOriginEmbedderPolicy: false,
}));
// ── Host roles: aliases redirect, unknown hosts leave, satellite hosts are proxied ──
const { hostRoles } = require('./registry/host-middleware');
const registryTimer = registry.start();
// Tool opens (registry/opens.js): one count per tool per day for the people count in the home's Popular list.
const toolOpens = require('./registry/opens').createOpens({ db: toolsDb.db });
toolOpens.start();
app.use(hostRoles({
    onOpen: (tool, req) => toolOpens.record(tool, req.ip),
    hostOf: getRequestHost,
    enforce: config.isProduction || process.env.OV_ENFORCE_HOSTS === '1',
    // Gateway-served subdomains that predate the catalog (tool aliases, the pastes hand-off).
    isLegacyHost: (sub) => NET_TOOL_MAP.has(sub) || !!NET_ALIASES[sub] || DEV_TOOL_MAP.has(sub) || !!DEV_ALIASES[sub] || ['pastes', 'paste', 'my', 'login'].includes(sub),
}));

app.get('/api/ready', obs.readiness.handler);

app.use(cookieParser());
// The run API and the jobs facade read their own bodies: uploads and SSE stream through to the
// satellites untouched, and a local run parses its JSON itself (run/index.js).
const { isRunPath } = require('../../_shared/tools/run');
const { isJobsPath } = require('./run/jobs-facade');
const jsonBody = express.json({ limit: '1mb' });
const formBody = express.urlencoded({ extended: true });
const streamed = (req) => isRunPath(req.path) || isJobsPath(req.path);
app.use((req, res, next) => (streamed(req) ? next() : jsonBody(req, res, next)));
app.use((req, res, next) => (streamed(req) ? next() : formBody(req, res, next)));

// ── CORS ─────────────────────────────────────────────────────
// Every *.openvibe.tools subdomain (satellites included) may call the
// gateway APIs with credentials, as may the sibling network services.
const STATIC_ORIGINS = new Set([
    'https://openvibe.tools',
    'https://openvibe.network',
    'https://openvibe.media',
    'https://openvibe.live', 'https://www.openvibe.live',
    'https://openvibe.games', 'https://www.openvibe.games',
]);

function isAllowedOrigin(origin) {
    if (STATIC_ORIGINS.has(origin)) return true;
    try {
        const u = new URL(origin);
        if (u.protocol === 'https:' && u.hostname.endsWith('.openvibe.tools')) return true;
        if (!config.isProduction && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return true;
    } catch { /* ignore */ }
    return false;
}

// POST /auth/fedcm is the one credentialed cross-origin call satellites make to the apex;
// it gets its own, stricter gate (openvibe.tools zone only) and must answer its own
// preflight before the wider allow-list below gets a chance to.
app.use('/auth/fedcm', fedcmCors);

// The tool registry (/api/v1/tools…) is public and read-only: open to every origin, no credentials.
// The run API and the jobs facade take any site's page with a token: CORS without credentials for an
// origin that is not ours (so no cookie rides along), the credentialed rules below for ours.
app.use(exceptRegistry(cors({
    origin(origin, callback) {
        if (!origin) return callback(null, true); // curl / server-to-server
        if (isAllowedOrigin(origin)) return callback(null, true);
        return callback(new Error('Origin not allowed by CORS'));
    },
    credentials: true,
    exposedHeaders: ['Location', 'Idempotent-Replayed', 'Retry-After', 'RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset', 'X-OpenVibe-Request-Id', 'Deprecation', 'Sunset', 'Link'],
}), { isFirstParty: isAllowedOrigin }));

// ── Who is asking, then the guard's quotas (sign-in first, so a signed-in tier applies) ──
app.use(guard.identify);
// A signed-in person's page view of a tool goes into their tools.usage module (the launchers' recent tools).
app.use(require('../../_shared/usage').usagePages({ snapshot: toolRegistry.snapshot }));
app.use('/api/', guard.apiQuota);
// /auth/me is the navbar's who-is-signed-in read on every page, so it is not counted with sign-ins: 60 page views in 15 minutes made a signed-in visitor look signed out.
// /auth/health is a monitor's read of the OAuth client, not a sign-in attempt: it must answer even when the limit is spent.
app.use('/auth/', rateLimit({ windowMs: 15 * 60_000, max: 60, skip: (req) => req.path === '/me' || req.path === '/health', keyGenerator: (req) => guard.caller(req).ipKey }));

// ── Tool registry (ADR-027, capability tools.tool.read) ──────
// GET /api/v1/tools (tools.tool-list@1), /api/v1/tools/:id (tools.tool@1), /api/v1/tools/:id/schema.
// Every tool, every family; satellite hosts answer the same routes for their own tools. Counted by
// the /api/ quota above. /api/catalog.json stays as it is (Network reads it).
// Per-actor limits (apps/_shared/actor-limits.js, roadmap WS-R task 4): signed-in registry reads, a backstop above the
// guard's quotas on runs and on the jobs facade's submits, and the admin analytics route.
const actorLimits = require('../../_shared/actor-limits').createToolsLimits({ app: 'gateway', createActorLimiter: require('openvibe-sdk/limits').createActorLimiter, guard, registry: obs.registry });
app.use(actorLimits.registryReads);
const discovery = require('./registry/discovery').createDiscovery({ db: toolsDb.db, registry });
app.use(discovery.router());
// The one feed (12-11): new tools and the week's risers, read by Network at /api/v1/feed/public (openvibe-shared/feed-source).
{
    const { createFeedSource, FEED_PATH } = require('openvibe-shared/feed-source');
    app.get(FEED_PATH, createFeedSource({ site: 'tools', siteName: 'Tools', origin: 'https://openvibe.tools', list: () => discovery.feedItems() }));
}
app.use(createToolsApi({ snapshot: toolRegistry.snapshot }));

// The launcher's recent tools: a signed-in person's tools.usage module (every device), otherwise this
// browser's ov_recent_tools cookie. Only tools the registry still lists; never cached. Guest conversion
// (WS-B task 8): the first time an account asks from a browser, the tools this browser used as a guest
// join the account's list (once per account and browser: ov_recent_merged). Favourites likewise: the
// account's, or this browser's ov_tool_favs cookie; a guest's starred tools join the account at sign-in.
app.get('/api/v1/me/recent-tools', async (req, res) => {
    const usage = require('../../_shared/usage');
    res.set('Cache-Control', 'private, no-store');
    const known = new Set((toolRegistry.snapshot().tools || []).filter((t) => t.status !== 'unavailable').map((t) => t.id));
    const sid = req.user && req.user.subject_id;
    const fromCookie = usage.recentFromCookie(req);
    let mode = 'device', recent = fromCookie.map((tool) => ({ tool }));
    if (sid && usage.recorder().enabled) {
        try {
            recent = await usage.recorder().recent(sid); mode = 'account';
            const merged = usage.mergeGuestTools(req, res, sid, recent, fromCookie);
            if (merged.length) recent = [...merged.map((tool) => ({ tool })), ...recent];
        } catch { /* the cookie list stands in */ }
    }
    let favorites = mode === 'account' ? [] : usage.favoritesFromCookie(req);
    if (mode === 'account') {
        try { favorites = (await usage.mergeGuestFavorites(req, res, sid, req.hostname)) || await usage.recorder().favorites(sid); } catch { /* optional */ }
    }
    res.json({ mode, recent: recent.filter((e) => e && known.has(e.tool)).slice(0, 12), favorites: favorites.filter((id) => known.has(id)) });
});

// Favourite tools: PUT stars a tool, DELETE unstars it. Signed in: the account's tools.usage v2
// `favorites` (every device, my.openvibe.network too); otherwise this browser's ov_tool_favs cookie.
// Cross-site pages cannot send these (PUT/DELETE need a CORS preflight the gateway refuses).
for (const method of ['put', 'delete']) {
    app[method]('/api/v1/me/favorites/:tool', async (req, res) => {
        res.set('Cache-Control', 'private, no-store');
        const usage = require('../../_shared/usage');
        const sid = req.user && req.user.subject_id;
        const tool = String(req.params.tool || '');
        if (!(toolRegistry.snapshot().tools || []).some((t) => t.id === tool)) return res.status(404).json({ error: 'No such tool', code: 'tools.not_found' });
        if (!sid || !usage.recorder().enabled) return res.json({ mode: 'device', favorites: usage.setCookieFavorite(req, res, tool, method === 'put', req.hostname) });
        try {
            res.json({ mode: 'account', favorites: await usage.recorder().setFavorite(sid, tool, method === 'put') });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Could not save your favourites', code: 'tools.favorites.unavailable' });
        }
    });
}

// ── Net.OpenVibe and Dev.OpenVibe routes (the pages' API; the run API calls the same handlers) ──
// Domain history (net/history.js, migration 0008): the WHOIS and RDAP tools keep each domain's public facts over time,
// and anyone reads them at /api/v1/domains (net/history-routes.js: the WHOIS page's History card, the API, the SDK).
const domainHistory = require('./net/history').createDomainHistory({ db: toolsDb.db });
// IPinfo Lite on this machine (net/ip-lite.js, 12-13): the IP tool's offline source, refreshed daily with
// NET_IPINFO_TOKEN; Live asks it which networks its streamers broadcast from, and no address leaves the machine.
const ipLite = require('./net/ip-lite').createIpLite({ dataDir: require('path').resolve(__dirname, '..', process.env.DATA_DIR || 'data'), token: () => process.env.NET_IPINFO_TOKEN || '' });
if (process.env.NODE_ENV !== 'test') ipLite.start();
// Ping from several places (workers/places.js): the server and every official node named in TOOLS_PROBE_PLACES.
const probePlaces = require('./workers/places').createPlaces({ hub: workerHub });
const netRouter = createNetRoutes(null, requireAuth, { guard, history: domainHistory, ipLite, places: probePlaces });
app.use('/api/v1/domains', actorLimits.backstop('tools.tool.run'), require('./net/history-routes').createDomainHistoryRoutes({ history: domainHistory }));
const devRouter = createDevRoutes(null, requireAuth, { guard });

// ── Run API and jobs facade (ADR-027) ────────────────────────
// POST /api/v1/tools/:id/run (tools.run-request@1 → tools.run@1) for every tool with an API: net and
// Open Graph through their routes, dev and text engines in a worker pool, img/audio/docs streamed to
// their satellite. /api/v1/jobs… fronts every satellite's job routes (routed by type, then by job id).
const { createGatewayRun } = require('./run');
const { createJobsFacade, createJobIndex } = require('./run/jobs-facade');
const { ajvFrom } = require('../../_shared/tools/run');
const jobIndex = createJobIndex();
const runApi = createGatewayRun({
    onSuccess: (id) => require('../../_shared/tools/discovery-usage').recordUse(toolsDb.db, id),
    guard, contracts: require('openvibe-contracts'), toolRegistry, routers: { net: netRouter, dev: devRouter },
    ports: () => SATELLITES, parseJson: jsonBody, jobIndex, ...ajvFrom(require),
});
const jobsFacade = createJobsFacade({ ports: () => SATELLITES, index: jobIndex, contracts: require('openvibe-contracts') });
// The backstop above the guard's quotas (actorLimits, above), before a run or a submit does any work:
// a satellite counts the same run or submit again when the gateway streams it there.
app.post('/api/v1/tools/:id/run', actorLimits.backstop('tools.tool.run'));
app.post(['/api/v1/jobs', '/api/v1/jobs/:id/retry'], actorLimits.backstop('tools.job.create'));
// POST /api/v1/tools/batch (11-15): up to 16 runs at once for an agent, each through the run API above over loopback
// with the caller's own credentials and address (every rule of one run applies to each); a sign-in or a token only.
const { createBatch } = require('./run/batch');
const batchApi = createBatch({ address: () => { try { return server.address(); } catch { return null; } } });
app.post('/api/v1/tools/batch', actorLimits.backstop('tools.tool.run'), express.json({ limit: '2mb' }), (req, res) => batchApi.handle(req, res));
// One tool system (11-15; made/routes.js): a tool people made answers at every tool's address. POST /api/v1/tools/mtl_…/run
// is its run (as the caller, paid from their allowance), GET /api/v1/tools/mtl_… is its tools.made-tool@1, and
// /api/v1/tools/:id/triggers sets schedules and private links on any tool, catalogue tools too.
const MADE_TOOL_ID = /^mtl_[0-9A-HJKMNP-TV-Z]{26}$/;
const madeRunBody = express.json({ limit: '256kb' });
app.post('/api/v1/tools/:id/run', (req, res, next) => (MADE_TOOL_ID.test(req.params.id) ? madeRunBody(req, res, (err) => (err ? next(err) : madeRoutes.runRoute(req, res))) : next()));
app.get('/api/v1/tools/:id', (req, res, next) => (MADE_TOOL_ID.test(req.params.id) ? res.redirect(308, `/api/v1/made-tools/${req.params.id}`) : next()));
app.use('/api/v1/tools', (req, res, next) => (/^\/[^/]+\/triggers(\/|$)/.test(req.path) ? madeRoutes.anyTools(req, res, next) : next()));
app.use(runApi.handle);
app.use((req, res, next) => { jobsFacade.handle(req, res, next); });

// ── Auth (OAuth2 client of OpenVibe.Network) ─────────────────
auth = createAuthClient(config);
app.locals.auth = auth;
app.locals.config = config;

app.use('/auth', createAuthRoutes(config, auth));
const workerOwner = require('./workers/owner').ownerGuard({ verify: token => auth.verify(token), extractToken, origin: new URL(config.baseUrl).origin });
app.use('/api/v1/owner', require('./workers/admin').createAdmin({ express, guard: workerOwner, store: workerStore, hub: workerHub, ports: SATELLITES, measure: workerRouter.measure }));

// Tools people make (plan 2026-11-13 §AD.7 step 2; tools.made-tool@1; migration 0016): /api/v1/made-tools. A prompt
// tool runs through OpenVibe.AI as the person who runs it (Tools' token: ai.run.create on openvibe.ai, ai.complete).
const madeTools = require('./made/store').createMadeTools({ db: toolsDb.db, baseUrl: config.baseUrl });
const madeRunner = require('./made/prompt').createPromptRunner({
    aiUrl: config.ai.url,
    tokens: config.oauth.clientSecret ? require('openvibe-contracts').serviceAuth.createTokenClient({
        tokenUrl: `${config.networkInternalUrl}/oauth/token`, clientId: config.oauth.clientId, clientSecret: config.oauth.clientSecret,
        audience: config.ai.audience, scope: 'ai.run.create',
    }) : null,
});
// MCP (plan §AD.12 (a)): every tool to any agent at POST /mcp (find_tools, run_tool, run_tools and the person's own
// made tools); every run goes through the run API over loopback with the caller's own credentials.
const toolsMcp = require('./mcp').createToolsMcp({
    address: () => { try { return server.address(); } catch { return null; } },
    // A delegated person token naming Tools is accepted here (Connect's /mcp/all, as the person); sign-in pages keep verify.
    snapshot: () => toolRegistry.snapshot(), store: madeTools, verify: (token) => auth.verifyAgent(token), extractToken,
});
app.options('/mcp', (req, res) => { res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Session-Id, MCP-Protocol-Version, Mcp-Method, Mcp-Name', 'Access-Control-Max-Age': '600' }); res.status(204).end(); });
app.get('/mcp', (req, res) => res.status(405).set('Allow', 'POST').json({ error: 'POST one JSON-RPC request (MCP Streamable HTTP); this server keeps no stream' }));
app.post('/mcp', actorLimits.backstop('tools.tool.run'), express.json({ limit: '1mb' }), (req, res) => toolsMcp.handle(req, res));
app.post('/api/v1/made-tools/:id/run', actorLimits.backstop('tools.tool.run'));
// Where a code tool people made runs in the browser (made/sandbox.js): its own policy, no network.
app.get('/made-sandbox', require('./made/sandbox').sandboxPage);
// Triggers (plan §AD.12 (g); migration 0019): a made tool runs from a secret link or on a schedule, as its owner.
const madeTriggers = require('./made/triggers').createTriggers({ db: toolsDb.db, baseUrl: config.baseUrl });
// Code tools on machines (§AD.13 (2)): OpenVibe.Run function jobs on the skill runner (Link v0.70.0).
const madeCodeRunner = require('./made/run-code').createCodeRunner({
    runUrl: config.run.url, subject: config.run.subject, project: config.run.project,
    tokens: config.oauth.clientSecret ? require('openvibe-contracts').serviceAuth.createTokenClient({
        tokenUrl: `${config.networkInternalUrl}/oauth/token`, clientId: config.oauth.clientId, clientSecret: config.oauth.clientSecret,
        audience: config.run.audience, scope: 'run.job.submit run.job.read',
    }) : null,
});
const madeRoutes = require('./made/routes').createMadeToolRoutes({
    store: madeTools, runner: madeRunner, models: require('./made/models').createModelList({ exchangeUrl: config.exchange.url }),
    // /mcp's made-tool calls come here on loopback with the caller's token, a delegated one too (verifyAgent).
    verify: (token) => auth.verifyAgent(token), extractToken,
    // Actor's and Codes' agents (tools.made.run, Contracts 0.437.0) act for the person in X-OV-Subject.
    verifyService: (token) => require('../../_shared/guard/tokens').verifyServiceToken(token, { publicKey: auth && auth.client.publicKey, issuer: config.networkUrl, contracts: require('openvibe-contracts') }),
    origin: new URL(config.baseUrl).origin, ...ajvFrom(require),
    // A chain's steps go through the run API on loopback (made/chain.js).
    address: () => { try { return server.address(); } catch { return null; } },
    triggers: madeTriggers,
    codeRunner: madeCodeRunner,
    // Catalogue tools take triggers too (their descriptors: one tool system, 11-15).
    snapshot: () => toolRegistry.snapshot(),
});
app.use('/api/v1/made-tools', madeRoutes);
// Every trigger the person has, on any tool (the make page's Automations).
app.get('/api/v1/me/triggers', (req, res) => madeRoutes.mineRoute(req, res));
// A link trigger: GET or POST https://openvibe.tools/hooks/<mth_…> runs its tool as the owner (made/routes.js hook).
app.options('/hooks/:token', (req, res) => { res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' }); res.status(204).end(); });
app.get('/hooks/:token', actorLimits.backstop('tools.tool.run'), (req, res) => madeRoutes.hook(req, res));
app.post('/hooks/:token', actorLimits.backstop('tools.tool.run'), express.json({ limit: '256kb' }), express.text({ type: ['text/*', 'application/x-www-form-urlencoded'], limit: '256kb' }), (req, res) => madeRoutes.hook(req, res));
// The schedules run here, one process's loop (a schedule is claimed before it runs, so two processes never run one twice).
// Each run's answer goes to its owner as a Network notification (made/notify.js; Network #1021 grants the push).
const madeNotifier = require('./made/notify').createRunNotifier({
    networkUrl: config.networkInternalUrl, baseUrl: config.baseUrl,
    tokens: config.oauth.clientSecret ? require('openvibe-contracts').serviceAuth.createTokenClient({
        tokenUrl: `${config.networkInternalUrl}/oauth/token`, clientId: config.oauth.clientId, clientSecret: config.oauth.clientSecret,
        audience: 'openvibe.network', scope: 'network.notifications.push',
    }) : null,
});
if (process.env.NODE_ENV !== 'test' && process.env.TOOLS_TRIGGERS !== 'off') madeTriggers.start({ run: madeRoutes.runTrigger, told: (row, out) => madeRoutes.toldTrigger(row, out, madeNotifier) });


/** 401 unless a valid ov_token is presented. */
async function requireAuth(req, res, next) {
    const token = extractToken(req);
    if (!token) return res.status(401).json({ error: 'Authentication required' });
    const claims = await auth.verify(token);
    if (!claims) return res.status(401).json({ error: 'Invalid or expired token' });
    req.user = claims;
    req.token = token;
    next();
}

// ── Basic API ────────────────────────────────────────────────
app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'openvibe-tools-gateway', version: '2.0.0', registry: registry.services.status(), run: runApi.stats(), jobs: jobsFacade.stats(), search_index: searchIndex.indexer ? searchIndex.indexer.stats() : { enabled: false, reason: searchIndex.reason } });
});

app.get('/api/brand', (_req, res) => res.json(BRAND));

// ── Paste.OpenVibe → OpenVibe.Community proxy ────────────────
// The paste front-end talks to /api/pastes/* on this gateway; we proxy server-side to OpenVibe.Community,
// which owns pastes (roadmap Wave 5). The visitor's Network JWT goes along: Community verifies it and
// files writes under the person's canonical subject, so no site has to translate ids any more. The
// client address goes along too, for Community's anonymous-write limits.
app.use('/api/pastes', async (req, res) => {
    try {
        const target = `${config.communityUrl}/api/pastes${req.url}`;
        // The path is the visitor's: "/api/pastes/../../internal/x" (or %2e%2e) resolves to another of
        // Community's routes, carrying the visitor's token; an encoded slash or backslash becomes one
        // once Community decodes it. Only Community's paste API is proxied.
        let resolved = null;
        try { resolved = new URL(target).pathname; } catch { /* not a URL: refused below */ }
        if (!resolved || (resolved !== '/api/pastes' && !resolved.startsWith('/api/pastes/')) || /%(2f|5c)/i.test(resolved) || resolved.includes('\\')) {
            return res.status(404).json({ error: 'Not found' });
        }
        const fetchOpts = { method: req.method, headers: {} };
        // Forward the visitor's JWT — Community verifies it and maps it to their subject.
        const userToken = extractToken(req);
        if (userToken) fetchOpts.headers['Authorization'] = `Bearer ${userToken}`;
        // Community rate-limits anonymous writes by client address. Without this every
        // visitor arriving through this gateway would share one bucket and one identity.
        if (req.ip) fetchOpts.headers['X-Forwarded-For'] = req.ip;
        if (req.method !== 'GET' && req.method !== 'HEAD' && req.body && Object.keys(req.body).length) {
            fetchOpts.headers['Content-Type'] = 'application/json';
            fetchOpts.body = JSON.stringify(req.body);
        }
        const upstream = await fetch(target, fetchOpts);
        const ct = upstream.headers.get('content-type') || '';
        res.status(upstream.status);
        if (ct) res.setHeader('Content-Type', ct);
        const raw = Buffer.from(await upstream.arrayBuffer());
        return res.send(raw);
    } catch (err) {
        console.error('[PasteProxy]', err.message);
        return res.status(502).json({ error: 'Could not reach the paste service' });
    }
});

// ── Dev.OpenVibe — the webhook bins' own API ─────────────────
// The rest of /api/dev is gone (network probes and lookups run through /api/v1/tools/<id>/run).
// Webhook bins are created and deleted with the browser's session cookie: those writes must come from
// our pages (the /in URL a bin receives on is anyone's to call).
const { createWebhookRouter } = require('./dev/routes');
const devOrigin = guard.originCheck();
app.use('/api/dev/webhook', (req, res, next) => (/^\/bins\/[^/]+\/in(\/|$)/.test(req.path) ? next() : devOrigin(req, res, next)), createWebhookRouter({ guard }));

// ── Host-header subdomain routing ────────────────────────────
function subdomainOf(req) {
    // A mirror or custom domain is the tool it points at.
    if (req.ovHost && req.ovHost.tool) return req.ovHost.tool;   // descriptive hosts, mirrors and custom domains all resolve to a tool id
    return getRequestHost(req).replace(/\.openvibe\.tools$/, '');
}

function isNetHost(req) {
    const sub = subdomainOf(req);
    return NET_TOOL_MAP.has(sub) || NET_ALIASES[sub];
}

function isDevHost(req) {
    const sub = subdomainOf(req);
    return DEV_TOOL_MAP.has(sub) || DEV_ALIASES[sub];
}

function isCodesHost(req) {
    return Object.prototype.hasOwnProperty.call(CODES, subdomainOf(req));
}

function isStaticPath(reqPath) {
    return /\.(js|css|ico|png|svg|jpg|xml|txt|woff2?|webmanifest)$/.test(reqPath);
}

// Every tool subdomain gets its OWN title, description, canonical, structured data and a
// crawlable content block (server/seo). They used to share the hub's <head>, which told search
// engines that ~65 distinct tools were one page.
const { renderTool } = require('./seo/render');
const NET_HTML = path.join(__dirname, '..', 'public', 'net.html');
const DEV_HTML = path.join(__dirname, '..', 'public', 'dev.html');
const CODES_HTML = path.join(__dirname, '..', 'public', 'codes.html');
function sendTool(req, res, file) {
    try {
        res.set('Content-Type', 'text/html; charset=utf-8');
        return res.send(renderTool(file, subdomainOf(req), req.ovHost && req.ovHost.canonicalHost, req.query));
    } catch (err) {
        console.error('[SEO] render failed:', err.message);
        return require('../../_shared/look').sendPage(res, file, require('openvibe-shared/look-boot'));
    }
}

// ── Internal analytics (Network admin + ranking) ─────────────
// The gateway keeps no analytics of its own; it adds up the satellites'. Loopback only, with a Network
// service token (capability tools.analytics.read, apps/_shared/internal-token.js).
{
    const { requireInternalAccess } = require('../../_shared/internal-token');
    // After the token check, before the fan-out: per-actor limit (actorLimits.admin, 30 a minute).
    app.get('/api/internal/analytics', requireInternalAccess({ keys: guard.keys, issuer: guard.issuer, audience: guard.audience, contracts: require('openvibe-contracts') }), actorLimits.admin, async (req, res) => {
        const days = Math.min(parseInt(req.query.days, 10) || 30, 365);
        const hours = req.query.hours ? Math.min(parseInt(req.query.hours, 10), 8760) : null;
        // The caller's Bearer is what the satellites get (the same audience, no key any more).
        const forward = { Authorization: req.ovInternal.bearer };
        const parts = await Promise.all(Object.entries(SATELLITES).map(async ([name, port]) => {
            try {
                const r = await fetch(`http://127.0.0.1:${port}/api/internal/analytics?days=${days}${hours ? '&hours=' + hours : ''}`, { headers: forward, signal: AbortSignal.timeout(5000) });
                const j = r.ok ? await r.json() : null;
                return j && j.analytics ? { name, analytics: j.analytics } : null;
            } catch { return null; }
        }));
        const live = parts.filter(Boolean);
        const summary = {};
        for (const p of live) for (const [k, v] of Object.entries(p.analytics.summary || {})) if (typeof v === 'number' && !/^avg_/.test(k)) summary[k] = (summary[k] || 0) + v;
        const avg = live.map(p => Number(p.analytics.summary && p.analytics.summary.avg_response_ms) || 0).filter(Boolean);
        if (avg.length) summary.avg_response_ms = Math.round(avg.reduce((a, b) => a + b, 0) / avg.length);
        const realtime = {};
        for (const p of live) for (const [k, v] of Object.entries(p.analytics.realtime || {})) if (typeof v === 'number') realtime[k] = (realtime[k] || 0) + v;
        // The busiest satellite's detail tables stand in for the family; per-app numbers are listed beside them.
        const lead = live.slice().sort((a, b) => (b.analytics.summary?.total_pageviews || 0) - (a.analytics.summary?.total_pageviews || 0))[0];
        res.set('Cache-Control', 'no-store').json({ ok: true, analytics: Object.assign({}, lead ? lead.analytics : {}, { summary, realtime, apps: live.map(p => ({ name: p.name, ...(p.analytics.summary || {}) })) }) });
    });
}

// Terms, Privacy and DMCA — the same documents on the apex and on every tool host.
{ const legal = require('openvibe-shared/legal'); app.get(legal.PATHS, legal.handler({ id: 'tools', service: 'tools', host: 'openvibe.tools', name: 'OpenVibe.Tools', profile: 'tools' })); app.get('/tos', (_req, res) => res.redirect(301, '/terms')); }

// The barcode tools' libraries, from this app's pinned node_modules (package.json): bwip-js draws every code, the
// ZXing reader (zxing-wasm) reads them. The version is in the path, so the files are cached for a year.
app.use(require('./codes/vendor').router());
// …and every code as an image URL (GET /api/codes/<symbology>.svg|png?text=…), no account, cached for a year.
app.use(require('./codes/image').router());

// The apex is server-rendered from the registry: index, families, tool pages, search,
// sitemap.xml, robots.txt, llms.txt and /api/catalog.json (server/pages/site.js).
// This site's own pinned copy of the OpenVibe Frame's browser files (/shared, openvibe-shared/serve) is
// mounted with the release routes: apps/_shared/release.js.
app.use(require('./pages/site').createSiteRouter({ opens: toolOpens, discovery }));

// Net tool subdomains → net.html SPA
app.use((req, res, next) => {
    if (!isNetHost(req)) return next();
    if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) return next();
    if (isStaticPath(req.path)) return next();
    return sendTool(req, res, NET_HTML);
});

// Paste subdomain → hands over to openvibe.community
app.use((req, res, next) => {
    if (getRequestHost(req) !== 'pastes.openvibe.tools') return next();
    if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) return next();
    if (isStaticPath(req.path)) return next();
    // Pastes live on openvibe.community. Old links keep their paste: /<slug> and /p/<slug> → /p/<slug> there
    // (the page used to drop the slug and show the index). Signed-in visitors go through its silent sign-in.
    const COMMUNITY = (process.env.OV_COMMUNITY_URL || registry.services.origin('community', 'https://openvibe.community')).replace(/\/$/, '');   // Community's origin from Network's registry
    const m = /^\/(?:p\/)?([A-Za-z0-9][A-Za-z0-9_-]{1,80})\/?$/.exec(req.path);
    const target = m && !['new', 'my', 'pastes'].includes(m[1]) ? `/p/${m[1]}` : (req.path === '/new' ? '/new' : req.path === '/my' ? '/my' : '/pastes');
    if (/(?:^|;\s*)ov_sso_hint=account(?:;|$)/.test(String(req.headers.cookie || ''))) {
        res.set({ 'Cache-Control': 'private, no-store', Vary: 'Cookie' });
        return res.redirect(302, `${COMMUNITY}/auth/login?silent=1&next=${encodeURIComponent(target)}`);
    }
    return res.redirect(301, COMMUNITY + target);
});

// Dev tool subdomains → dev.html SPA
app.use((req, res, next) => {
    if (!isDevHost(req)) return next();
    if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) return next();
    if (isStaticPath(req.path)) return next();
    return sendTool(req, res, DEV_HTML);
});

// Barcode & QR tool hosts (barcodes., qr., barcode., scan., gs1. …) → codes.html, one page for the family
app.use((req, res, next) => {
    if (!isCodesHost(req)) return next();
    if (req.path.startsWith('/api/') || req.path.startsWith('/auth/') || req.path.startsWith('/vendor/')) return next();
    if (isStaticPath(req.path)) return next();
    return sendTool(req, res, CODES_HTML);
});

// ── Web-push service worker (same-origin, scope "/") ─────────
app.get('/openvibe-sw.js', (req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Service-Worker-Allowed', '/');
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(require('openvibe-shared/files').path('openvibe-sw.js'));
});

// ── Static Files ─────────────────────────────────────────────
// IndexNow's key file (openvibe-shared/indexnow) comes first: /<key>.txt must answer its own text,
// not fall through to the SPA/static handlers. Unset INDEXNOW_KEY → off, nothing mounted (404).
mountToolsIndexNow(app, config.baseUrl, config.indexnow.key);
// The agent layer (openvibe-shared/agent-layer): /.well-known/agent.json and the Markdown twins of the directory and
// tool pages. Mounted after the site routes, so a browser gets the page's own head and cache and only a twin request
// reaches it; before the static files and the catch-all, so an unknown .md is a 404.
require('openvibe-shared/agent-layer').mount(app, {
    descriptor: require('./agent-descriptor'),
    render: require('./pages/agent-pages').createAgentPages({ opens: toolOpens, discovery }).renderPublicPage,
});
// The .html files go out with the look first in <head>, not raw (apps/_shared/look.js; express.static would send the old script).
app.use(require('../../_shared/look').lookPages(path.join(__dirname, '..', 'public'), require('openvibe-shared/look-boot')));
app.use(express.static(path.join(__dirname, '..', 'public'), {
    setHeaders(res, filePath) {
        if (filePath.endsWith('.js') || filePath.endsWith('.css')) {
            res.setHeader('Cache-Control', 'no-cache');
        }
    },
}));

// ── Fallback ─────────────────────────────────────────────────
app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) {
        return res.status(404).json({ error: 'Not found' });
    }
    // A tool's old address on this host (openvibe.tools/timestamp?q=…, before each tool moved to its own subdomain; UI note
    // #248, 12-08: every such link answered 404): a permanent redirect to the tool, with the query kept.
    const seg = /^\/([a-z0-9][a-z0-9-]{0,40})\/?$/.exec(req.path);
    if (seg) {
        const names = (t) => { const h = t.hosts || {}; return [t.id, h.canonical, h.short, ...(Array.isArray(h.aliases) ? h.aliases : [])].filter(Boolean).map((x) => String(x).replace(/\.openvibe\.tools$/, '')); };
        const tool = registry.get().tools.find((t) => names(t).includes(seg[1]));
        if (tool && /^https:\/\//.test(tool.url || '')) {
            const q = req.originalUrl.indexOf('?');
            return res.redirect(301, tool.url + (q >= 0 ? req.originalUrl.slice(q) : ''));
        }
    }
    // Unknown page: a real 404 that still helps (search + every family), never a soft-200 copy of the index.
    res.status(404).set('Cache-Control', 'no-store').type('html').send(require('./pages/site').renderNotFound());
});

// ── Start ────────────────────────────────────────────────────
// What each satellite says about its own tools (a program missing on the host → unavailable here too).
const satellitePolling = toolRegistry.startSatellitePolling(SATELLITES);

// Every tool as an OpenVibe.Search document (owner tools), kept in step with the registry (S9).
const searchIndex = require('./search-index').searchIndexerFromEnv({ snapshot: toolRegistry.snapshot, dataDir: require('path').resolve(__dirname, '..', process.env.DATA_DIR || 'data'),
    // The public tools people make are found in every OpenVibe search too (one tool system, 11-15).
    madeTools: () => madeTools.listForSearch() });
if (searchIndex.indexer) searchIndex.indexer.start(); else console.log(`[SearchIndex] off: ${searchIndex.reason}`);

// Zero-downtime restarts (as OpenVibe.Live): when systemd owns the listener (deploy/systemd/openvibe-tools.socket) it
// hands it over as file descriptor 3, and connections that arrive during a restart wait in the kernel's accept queue
// instead of being refused (11 refused connections on 2026-10-17 on openvibe.tools). Without the socket unit this is the
// usual listen.
const socketActivated = process.env.LISTEN_FDS === '1' && Number(process.env.LISTEN_PID) === process.pid;
if (socketActivated) console.log('[Server] socket-activated: listening on the socket systemd handed over (fd 3)');
const server = app.listen(...(socketActivated ? [{ fd: 3 }] : [config.port, config.host]), () => {
    // Subscribe to Network's token cutoffs (retried a few times; off without EVENTS_URL / TOOLS_EVENTS_SECRET).
    const subscribe = (n) => require('./revocation-events').ensureSubscription({ port: config.port }).catch((e) => {
        console.warn('[Events] token cutoff subscription not ready:', e.message);
        if (n < 5) setTimeout(() => subscribe(n + 1), 60_000 * n).unref();
    });
    subscribe(1);
    console.log(`\n╔════════════════════════════════════════════╗`);
    console.log(`║   🔧 openvibe.tools — Tools Gateway         ║`);
    console.log(`╠════════════════════════════════════════════╣`);
    console.log(`║  Port:    ${String(config.port).padEnd(32)}║`);
    console.log(`║  URL:     ${config.baseUrl.padEnd(32)}║`);
    console.log(`║  SSO:     ${config.networkUrl.padEnd(32)}║`);
    console.log(`║  Pastes:  ${config.communityUrl.padEnd(32)}║`);
    console.log(`╚════════════════════════════════════════════╝\n`);
});
server.on('upgrade', (req, socket, head) => { workerHub.upgrade(req, socket, head).then(handled => { if (!handled) socket.destroy(); }, () => socket.destroy()); });


// ── Stop (roadmap WS-P lifecycle; apps/_shared/graceful.js) ──
// SIGTERM: the catalog, services and satellite pollers and the search indexer stop; the server stops
// taking connections and lets requests in flight finish (4 s at most; event streams are closed and
// reconnect); then recent-tool writes are flushed (1 s at most), the engine pool, the guard and the
// cutoff store close, and the process exits 0 — within the manifest's 5 s.
// Request telemetry (openvibe-sdk/service, plan T1): one aggregated sample per route template, method and status class
// each minute, into the tools database's telemetry_samples table; the gateway keeps it to 14 days for every app.
telemetry.init({ service: 'tools', sink: createPgTelemetrySink({ db: toolsDb.db, log: console }), skipPrefixes: ['/shared'], intervalMs: 60_000 });
const telemetryRetention = startTelemetryRetention({ db: toolsDb.db, log: console, olderThanDays: 14 });
require('../../_shared/graceful').gracefulStop({
    name: 'Tools gateway', server,
    stop: [
        () => clearInterval(registryTimer),
        () => registry.services.stop(),
        () => satellitePolling.stop(),
        () => { if (searchIndex.indexer) searchIndex.indexer.stop(); },
    ],
    close: [
        () => require('../../_shared/usage').stopRecorder(800),
        () => runApi.pool.close(),
        () => workerHub.close(),
        () => guard.close(),
        async () => { await telemetryRetention.stop(); await telemetry.stop(); },
        () => toolOpens.stop(),
        () => toolsDb.db.close(),
        () => toolsValkey && toolsValkey.close(),
        () => require('./revocation-events').close(),
    ],
});
