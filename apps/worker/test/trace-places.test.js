'use strict';
// Traceroute and MTR from several places: the server and every placed node at once, one route a place.
// Part 1: on the node (probes.js), the hops inside the home are cut: every hop up to the first public one that is
// not the node's own; no host names; a node without mtr offers only the ping; a home target is never traced.
// Part 2: a real hub on 127.0.0.1 with signed fake nodes and the real /trace and /mtr routes with a fake mtr: the
// gateway cuts the home again, hides a later private hop, drops host names, works out "reached" itself, gives a
// node the trace's own time limit, and keeps a node newer than itself (a probe it does not know) connected.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { once } = require('node:events');
const WebSocket = require('../../gateway/node_modules/ws');
const express = require('../../gateway/node_modules/express');
const { hash, sign } = require('../server/protocol');
const { createProbes } = require('../server/probes');
const { createHub } = require('../../gateway/server/workers/hub');
const { createPlaces, placesFrom, SAYS } = require('../../gateway/server/workers/places');
const { createEgress } = require('../../_shared/egress');
const createNetRoutes = require('../../gateway/server/net/routes');

const DNS = { 'public.example': ['93.184.216.34'], 'lan.example': ['10.0.0.5'] };
const lookup = (host, _o, cb) => (DNS[host] ? cb(null, DNS[host].map((address) => ({ address, family: 4 }))) : cb(Object.assign(new Error('nx'), { code: 'ENOTFOUND' })));
const hop = (n, ip, ms = n) => ({ hop: n, ip, asn: ip ? 'AS1299' : null, loss: 0, sent: 3, last: ip ? ms : null, avg: ip ? ms : null, best: ip ? ms : null, worst: ip ? ms : null, stdev: ip ? 0 : null, host: ip ? `router-${n}.lan` : null });

(async () => {
    // ── Part 1: on the node ──
    const traced = [];
    const homePath = [hop(1, '192.168.1.1'), hop(2, null), hop(3, '81.2.69.160'), hop(4, '100.64.0.1'), hop(5, '62.115.1.1', 9), hop(6, '10.9.9.9', 11), hop(7, '93.184.216.34', 14)];
    const tracer = { run: async (mode, dest) => { traced.push([mode, dest.address]); return { hops: homePath.map((h) => ({ ...h })), reached: true, probes: mode === 'mtr' ? 10 : 3 }; } };
    const node = (o = {}) => createProbes({ gateway: new URL('https://gw.example'), whoami: async (f) => (f === 4 ? '81.2.69.160' : null), lookup, tracer, canTrace: true,
        interfaces: () => ({ eth0: [{ address: '192.168.1.20' }] }), gateways: () => ['192.168.1.1'], ...o });
    const home = node();
    assert.deepEqual(home.kinds, ['net.ping', 'net.trace', 'net.mtr']);
    const t = await home.run('net.trace', { target: 'public.example', family: 4 });
    assert.deepEqual(traced, [['trace', '93.184.216.34']], 'mtr is given the checked address');
    assert.deepEqual(t.hops.map((h) => [h.hop, h.ip]), [[1, '62.115.1.1'], [2, '10.9.9.9'], [3, '93.184.216.34']], 'the home, the silent hop, its own address and the shared hop are cut; the rest renumbered');
    assert.ok(t.hops.every((h) => h.host === null), 'no host names from the node');
    assert.deepEqual([t.ip, t.reached, t.probes], ['93.184.216.34', true, 3]);
    assert.equal((await home.run('net.mtr', { target: 'public.example' })).probes, 10);
    traced.length = 0;
    for (const target of ['lan.example', '192.168.1.1', '81.2.69.160', '127.0.0.1']) assert.equal((await home.run('net.trace', { target }).catch((e) => e)).code, 'worker.refused', `${target} is not traced`);
    assert.deepEqual(traced, [], 'a refused target never reaches mtr');
    assert.equal((await home.run('net.trace', { target: 'public.example', family: 5 }).catch((e) => e)).code, 'worker.fault');
    const noMtr = node({ canTrace: false });
    assert.deepEqual(noMtr.kinds, ['net.ping'], 'a node without mtr offers only the ping');
    assert.equal((await noMtr.run('net.trace', { target: 'public.example' }).catch((e) => e)).code, 'worker.fault');
    console.log('node trace: home hops cut up to the first public one, no names, refused targets untraced, no mtr → ping only');

    // ── Part 2: through the gateway ──
    const keys = new Map(), ids = {};
    const hub = createHub({ WebSocketServer: WebSocket.WebSocketServer, store: { lookup: async (id) => (keys.has(id) ? { token_hash: keys.get(id), location: 'home', draining: false } : null) } });
    const server = http.createServer();
    server.on('upgrade', (req, sock, head) => hub.upgrade(req, sock, head));
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const url = `ws://127.0.0.1:${server.address().port}/api/v1/workers/connect`;
    const asked = [];
    async function worker(name, answer, probes = ['net.ping', 'net.trace', 'net.mtr']) {
        const token = crypto.randomBytes(32).toString('base64url'), id = `wrk_${crypto.createHash('sha256').update(name).digest('hex').slice(0, 24)}`;
        keys.set(id, hash(token)); ids[name] = id;
        const ws = new WebSocket(url, { headers: sign(token, id) });
        await once(ws, 'open');
        ws.on('message', (raw) => {
            const m = JSON.parse(String(raw));
            if (m.type !== 'job') return;
            asked.push([name, m.jobType]);
            assert.deepEqual(m.input, { target: 'public.example', family: 4 });
            setTimeout(() => ws.send(JSON.stringify({ type: 'result', id: m.id, ...answer })), 10);
        });
        ws.send(JSON.stringify({ type: 'status', tools: [], capabilities: [], slots: 2, free: 2, load: 0, probes }));
        await once(ws, 'message');
        return ws;
    }
    // An older node version that did not cut (or a broken one): private hops first, a private hop later, host names.
    const loose = { ok: true, result: { ip: '93.184.216.34', reached: false, probes: 3, hops: [hop(1, '192.168.1.1'), hop(2, null), hop(3, '62.115.1.1', 9), hop(4, '10.9.9.9', 11), hop(5, '93.184.216.34', 14)] } };
    const sockets = [
        await worker('seattle', loose),
        await worker('newer', { ok: true, result: { ip: '93.184.216.34', reached: true, probes: 3, hops: [hop(1, '93.184.216.34', 30)] } }, ['net.ping', 'net.trace', 'net.mtr', 'net.future']),
        await worker('rubbish', { ok: true, result: { ip: '93.184.216.34', hops: [{ hop: 1, ip: 'router', sent: 'x' }] } }),
        await worker('pingonly', loose, ['net.ping']),
    ];
    assert.equal(sockets[1].readyState, WebSocket.OPEN, 'a node newer than the gateway stays connected');
    const words = { seattle: 'Seattle area', newer: 'Amsterdam', rubbish: 'Dallas', pingonly: 'Denver' };
    const places = createPlaces({ hub, places: placesFrom(JSON.stringify(Object.fromEntries(Object.entries(words).map(([k, v]) => [ids[k], v])))), here: 'Hillsboro, Oregon' });
    const waits = [];
    const dispatch = hub.dispatch;
    hub.dispatch = (c, job, signal) => { waits.push(job.timeoutMs); return dispatch(c, job, signal); };
    const serverPath = [hop(1, '10.0.0.1'), hop(2, '93.184.216.34', 4)].map((h) => ({ ...h, host: h.ip === '10.0.0.1' ? null : 'example.net' }));
    const serverTracer = { run: async (mode) => ({ hops: serverPath, reached: true, probes: mode === 'mtr' ? 10 : 3 }) };
    const guard = { tool: (id) => ({ id, egress: true, limits: {} }), capabilityRule: () => true, toolQuota: () => (_q, _s, next) => next(), target: () => true };
    const app = express();
    app.use('/api/net', createNetRoutes(null, null, { egress: createEgress({ lookup }), guard, places, tracer: serverTracer }));
    const web = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    const get = async (p) => { const r = await fetch(`http://127.0.0.1:${web.address().port}${p}`); return { status: r.status, body: await r.json() }; };
    try {
        const { status, body } = await get('/api/net/trace?target=public.example');
        assert.equal(status, 200);
        assert.deepEqual(body.hops, serverPath, 'the server\'s own route stays at the top, as before'); assert.equal(body.reached, true);
        const rows = Object.fromEntries(body.places.map((p) => [p.place, p]));
        assert.deepEqual(body.places.map((p) => [p.place, p.on]), [['Hillsboro, Oregon', 'server'], ['Amsterdam', 'node'], ['Dallas', 'node'], ['Seattle area', 'node']]);
        const sea = rows['Seattle area'];
        assert.deepEqual(sea.hops.map((h) => [h.hop, h.ip, h.asn, h.avg]), [[1, '62.115.1.1', 'AS1299', 9], [2, null, null, null], [3, '93.184.216.34', 'AS1299', 14]], 'home cut again, a later private hop shows no address');
        assert.ok(sea.hops.every((h) => h.host === null), 'no host names from a node');
        assert.equal(sea.reached, true, 'reached is worked out here, not taken from the node');
        assert.deepEqual([rows.Amsterdam.ok, rows.Amsterdam.hops.length], [true, 1], 'a newer node still gets the probes it shares with this gateway');
        assert.deepEqual([rows.Dallas.ok, rows.Dallas.error], [false, SAYS.rubbish]);
        assert.deepEqual(asked.map(([n]) => n).sort(), ['newer', 'rubbish', 'seattle'], 'a node that offers only the ping is not asked to trace');
        assert.ok(asked.every(([, kind]) => kind === 'net.trace'));
        assert.deepEqual(waits, [35000, 35000, 35000], 'a node gets the trace\'s own time limit');
        const text = JSON.stringify(body.places.slice(1));
        for (const leak of ['.lan', '192.168.', '10.9.9.9', 'wrk_', 'home']) assert.ok(!text.includes(leak), `${leak} stays out of the node rows`);

        asked.length = 0; waits.length = 0;
        const mtr = await get('/api/net/mtr?target=public.example');
        assert.equal(mtr.status, 200); assert.equal(mtr.body.probes, 10);
        assert.ok(asked.length === 3 && asked.every(([, kind]) => kind === 'net.mtr')); assert.deepEqual(waits, [50000, 50000, 50000]);

        asked.length = 0;
        const lan = await get('/api/net/trace?target=lan.example');
        assert.equal(lan.status, 403); assert.deepEqual(asked, [], 'a target the server refuses is traced from no node');
        console.log('trace places: one route a place, home cut again, later private hop hidden, no names, newer node kept, time limit per mode');
    } finally {
        for (const ws of sockets) ws.terminate();
        hub.close(); await new Promise((r) => server.close(r)); await new Promise((r) => web.close(r));
    }
})().catch((e) => { console.error(e); process.exitCode = 1; });
