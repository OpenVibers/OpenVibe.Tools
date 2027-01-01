'use strict';
// Ping from several places: the server and every official node we placed, one row a place.
// Part 1: the node's own guard (probes.js) refuses every home, shared and own address after resolving there.
// Part 2: a real hub on 127.0.0.1 with fake signed workers (different answers, a liar, rubbish, one that leaves
// halfway, an unplaced one, an old one), the real net route with a mock egress, and a guard that counts.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { EventEmitter, once } = require('node:events');
const WebSocket = require('../../gateway/node_modules/ws');
const express = require('../../gateway/node_modules/express');
const { hash, sign } = require('../server/protocol');
const { createProbes, gatewaysFrom } = require('../server/probes');
const { createHub } = require('../../gateway/server/workers/hub');
const { createPlaces, placesFrom, SAYS } = require('../../gateway/server/workers/places');
const { createEgress } = require('../../_shared/egress');
const createNetRoutes = require('../../gateway/server/net/routes');

const DNS = { 'public.example': ['93.184.216.34'], 'lan.example': ['10.0.0.5'], 'home.example': ['81.2.69.160'], 'mixed.example': ['93.184.216.34', '192.168.1.7'] };
const lookup = (host, _o, cb) => (DNS[host] ? cb(null, DNS[host].map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))) : cb(Object.assign(new Error('nx'), { code: 'ENOTFOUND' })));
const dialled = [];
const tcpConnect = ({ host }) => { dialled.push(host); const s = new EventEmitter(); s.setTimeout = () => {}; s.destroy = () => {}; process.nextTick(() => s.emit('connect')); return s; };

(async () => {
    // ── Part 1: on the node ──
    assert.deepEqual(gatewaysFrom('Iface\tDestination\tGateway\neth0\t00000000\t0101A8C0\t0003\neth0\t0001A8C0\t00000000\t0001', 'fe800000000000000000000000000000 40 00000000000000000000000000000000 00 fe800000000000000000000000000001 00000400'), ['192.168.1.1', 'fe80:0000:0000:0000:0000:0000:0000:0001']);
    const node = (whoami) => createProbes({ gateway: new URL('https://gw.example'), whoami, lookup, tcpConnect, gapMs: 0,
        interfaces: () => ({ eth0: [{ address: '192.168.1.20' }, { address: '2a02:c7f:1:2::10' }, { address: 'fe80::1%eth0' }] }), gateways: () => ['192.168.1.1', '81.2.69.161'] });
    const home = node(async (f) => (f === 4 ? '81.2.69.160' : '2a02:c7f:1:2::99'));
    const refused = ['10.0.0.1', '172.16.0.1', '192.168.1.1', '100.64.0.1', '100.127.255.254', '169.254.169.254', 'fe80::1', '127.0.0.1', '::1', '224.0.0.1', 'ff02::1',
        'fd00::1', 'fc00::1', '81.2.69.160', '::ffff:81.2.69.160', '2a02:c7f:1:2::10', '2a02:c7f:1:2::99', '2a02:c7f:1:ff::9', '81.2.69.161', 'lan.example', 'home.example', 'mixed.example', 'localhost'];
    for (const target of refused) {
        const err = await home.run('net.ping', { target, count: 1 }).then(() => null, (e) => e);
        assert.equal(err && err.code, 'worker.refused', `${target} is refused on the node`);
    }
    assert.deepEqual(dialled, [], 'a refused target is never dialled');
    const okRun = await home.run('net.ping', { target: 'public.example', count: 2 });
    assert.equal(okRun.ip, '93.184.216.34'); assert.deepEqual(okRun.results.map((r) => r.status), ['ok', 'ok']);
    assert.deepEqual(dialled, ['93.184.216.34', '93.184.216.34']);
    dialled.length = 0;
    const blind = await node(async () => null).run('net.ping', { target: 'public.example', count: 1 }).catch((e) => e);
    assert.equal(blind.code, 'worker.fault', 'without its own public address the node refuses every probe'); assert.deepEqual(dialled, []);
    assert.equal((await home.run('img.process', {}).catch((e) => e)).code, 'worker.fault');
    console.log('node guard: private, shared, link-local, loopback, multicast, ULA, own v4/v6 (/48), gateway refused');

    // ── Part 2: through the gateway ──
    const keys = new Map(), ids = {};
    const hub = createHub({ WebSocketServer: WebSocket.WebSocketServer, store: { lookup: async (id) => (keys.has(id) ? { token_hash: keys.get(id), location: 'home', draining: false } : null) } });
    const server = http.createServer();
    server.on('upgrade', (req, sock, head) => hub.upgrade(req, sock, head));
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const url = `ws://127.0.0.1:${server.address().port}/api/v1/workers/connect`;
    const asked = [];
    async function worker(name, answer, { probes = ['net.ping'] } = {}) {
        const token = crypto.randomBytes(32).toString('base64url'), id = `wrk_${crypto.createHash('sha256').update(name).digest('hex').slice(0, 24)}`;
        keys.set(id, hash(token)); ids[name] = id;
        const ws = new WebSocket(url, { headers: sign(token, id) });
        await once(ws, 'open');
        ws.on('message', (raw) => {
            const m = JSON.parse(String(raw));
            if (m.type !== 'job') return;
            asked.push(name);
            assert.deepEqual([m.jobType, m.input], ['net.ping', { target: 'public.example', count: 2 }]);
            if (answer === 'leave') return ws.terminate();
            setTimeout(() => ws.send(JSON.stringify({ type: 'result', id: m.id, ...answer })), 10);
        });
        ws.send(JSON.stringify({ type: 'status', tools: [], capabilities: [], slots: 2, free: 2, load: 0, ...(probes && { probes }) }));
        await once(ws, 'message');
        return ws;
    }
    const good = (ip, ms, status2 = 'ok') => ({ ok: true, result: { ip, results: [{ seq: 1, ms, status: 'ok' }, { seq: 2, ms: ms + 2, status: status2 }] } });
    const sockets = [
        await worker('seattle', { ...good('93.184.216.34', 21), place: 'Tokyo, Japan', host: 'alex-desktop.lan' }),
        await worker('amsterdam', good('93.184.216.99', 140, 'ECONNREFUSED')),
        await worker('liar', good('10.0.0.1', 1)),
        await worker('rubbish', { ok: true, result: { ip: '93.184.216.34', results: 'fast', stats: { avg: 0 } } }),
        await worker('gone', 'leave'),
        await worker('refuses', { ok: false, error: 'worker.refused' }),
        await worker('unplaced', good('93.184.216.34', 5)),
        await worker('old', good('93.184.216.34', 5), { probes: null }),
    ];
    const words = { seattle: 'Seattle area', amsterdam: 'Amsterdam', liar: 'Chicago', rubbish: 'Dallas', gone: 'Denver', refuses: 'Miami', old: 'Old node' };
    const places = createPlaces({ hub, places: placesFrom(JSON.stringify(Object.fromEntries(Object.entries(words).map(([k, v]) => [ids[k], v])))), here: 'Hillsboro, Oregon' });
    assert.equal(places.places.size, 7); assert.equal(placesFrom('not json').size, 0); assert.equal(placesFrom('{"wrk_x":"A"}').size, 0);

    const counted = { quota: 0, target: 0 };
    const guard = {
        tool: (id) => ({ id, egress: true, limits: { perTargetPerMinute: 6 } }), capabilityRule: () => true,
        toolQuota: () => (_req, _res, next) => { counted.quota++; next(); }, target: () => { counted.target++; return true; },
    };
    const app = express();
    app.use('/api/net', createNetRoutes(null, null, { egress: createEgress({ lookup, tcpConnect }), guard, places }));
    const web = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    const get = async (p) => { const r = await fetch(`http://127.0.0.1:${web.address().port}${p}`); return { status: r.status, body: await r.json() }; };
    try {
        const { status, body } = await get('/api/net/ping?target=public.example&count=2');
        assert.equal(status, 200);
        // Old callers still find the server's own answer where it was.
        assert.equal(body.ip, '93.184.216.34'); assert.equal(body.results.length, 2); assert.equal(body.stats.loss, 0);
        const rows = Object.fromEntries(body.places.map((p) => [p.place, p]));
        assert.equal(body.places[0].place, 'Hillsboro, Oregon'); assert.equal(body.places[0].on, 'server');
        assert.deepEqual(Object.keys(rows).sort(), ['Amsterdam', 'Chicago', 'Dallas', 'Denver', 'Hillsboro, Oregon', 'Miami', 'Seattle area']);
        assert.deepEqual([rows['Seattle area'].ok, rows['Seattle area'].ip, rows['Seattle area'].stats], [true, '93.184.216.34', { min: 21, max: 23, avg: 22, loss: 0 }]);
        assert.deepEqual([rows.Amsterdam.ip, rows.Amsterdam.stats.loss, rows.Amsterdam.on], ['93.184.216.99', 50, 'node']);
        assert.deepEqual([rows.Chicago.ok, rows.Chicago.error], [false, SAYS.rubbish], 'a private address from a node is rubbish');
        assert.deepEqual([rows.Dallas.ok, rows.Dallas.error], [false, SAYS.rubbish]);
        assert.deepEqual([rows.Denver.ok, rows.Denver.error], [false, SAYS.gone], 'a node that goes away halfway');
        assert.deepEqual([rows.Miami.ok, rows.Miami.error], [false, SAYS.refused]);
        assert.deepEqual(asked.sort(), ['amsterdam', 'gone', 'liar', 'refuses', 'rubbish', 'seattle'], 'unplaced and old workers are not asked');
        // Nothing the node says about itself, and no id, label or location of a node, leaves the gateway.
        const text = JSON.stringify(body);
        for (const leak of ['Tokyo', 'alex-desktop', 'wrk_', 'home', '127.0.0.1', 'host']) assert.ok(!text.includes(leak), `${leak} stays in the gateway`);
        assert.deepEqual(counted, { quota: 1, target: 1 }, 'the person\'s limits are counted once for all places');

        // The server refuses first: no node is asked.
        asked.length = 0;
        const lan = await get('/api/net/ping?target=lan.example&count=2');
        assert.equal(lan.status, 403); assert.deepEqual(asked, []);
        console.log('places: one row a place, our words only, liars/rubbish/gone rows, limits counted once, old shape kept');
    } finally {
        for (const ws of sockets) ws.terminate();
        hub.close(); await new Promise((r) => server.close(r)); await new Promise((r) => web.close(r));
    }
})().catch((e) => { console.error(e); process.exitCode = 1; });
