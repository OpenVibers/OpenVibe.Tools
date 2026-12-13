'use strict';
// The IP tool's offline source (12-13): country and network from IPinfo Lite's free database kept on this machine
// (server/net/mmdb.js reads the MaxMind DB format, server/net/ip-lite.js keeps the file fresh), so OpenVibe.Live can
// learn which networks its streamers broadcast from without sending an address to anyone.
//   - the reader: a small real .mmdb built here (an IPv6 tree with IPv4 under ::/96, 24-bit records, a data pointer):
//     an IPv4 address, the same address IPv4-mapped, an IPv6 address, one outside every network, and not an address;
//   - the refresh: no token, nothing fetched; a refused download keeps the old file and never logs the token; a good one
//     is checked, written and used;
//   - the route: GET /ip/<address>?source=offline answers from the file, with the attribution; a name is refused (no
//     resolver), and so is a lookup before the file is loaded.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const { openMmdb, addressBytes, MARKER } = require('../server/net/mmdb');
const { createIpLite } = require('../server/net/ip-lite');
const createNetRoutes = require('../server/net/routes');

// ── A tiny MaxMind DB writer (only what the test needs) ──
function sized(type, size) {
    const ext = type > 7;
    const head = (ext ? 0 : type << 5);
    let ctrl, more;
    if (size < 29) { ctrl = head | size; more = Buffer.alloc(0); }
    else if (size < 285) { ctrl = head | 29; more = Buffer.from([size - 29]); }
    else { ctrl = head | 30; more = Buffer.alloc(2); more.writeUInt16BE(size - 285); }
    return Buffer.concat([Buffer.from([ctrl]), ext ? Buffer.from([type - 7]) : Buffer.alloc(0), more]);
}
function enc(v) {
    if (v && v.pointer !== undefined) return Buffer.from([(1 << 5) | ((v.pointer >> 8) & 7), v.pointer & 0xff]);
    if (typeof v === 'string') { const b = Buffer.from(v, 'utf8'); return Buffer.concat([sized(2, b.length), b]); }
    if (typeof v === 'number') { const b = Buffer.alloc(4); b.writeUInt32BE(v); return Buffer.concat([sized(6, 4), b]); }
    if (typeof v === 'bigint') { const b = Buffer.alloc(8); b.writeBigUInt64BE(v); return Buffer.concat([sized(9, 8), b]); }
    if (Array.isArray(v)) return Buffer.concat([sized(11, v.length), ...v.map(enc)]);
    const keys = Object.keys(v);
    return Buffer.concat([sized(7, keys.length), ...keys.flatMap((k) => [enc(k), enc(v[k])])]);
}
function bitsOf(cidr) {
    const [ip, len] = cidr.split('/');
    let bytes = addressBytes(ip);
    let n = Number(len);
    if (bytes.length === 4) { bytes = Buffer.concat([Buffer.alloc(12), bytes]); n += 96; }
    return Array.from({ length: n }, (_, i) => (bytes[i >> 3] >> (7 - (i & 7))) & 1);
}
function buildMmdb(networks, shared) {
    // The data section: a shared string first (pointed at), then each network's map.
    const parts = [enc(shared)];
    let at = parts[0].length;
    const offsets = networks.map((n) => { const b = enc(n.data); parts.push(b); const o = at; at += b.length; return o; });
    const data = Buffer.concat(parts);
    const nodes = [[null, null]];
    networks.forEach((n, idx) => {
        const bits = bitsOf(n.cidr);
        let node = 0;
        bits.forEach((bit, i) => {
            if (i === bits.length - 1) { nodes[node][bit] = { data: idx }; return; }
            if (typeof nodes[node][bit] !== 'number') { nodes.push([null, null]); nodes[node][bit] = nodes.length - 1; }
            node = nodes[node][bit];
        });
    });
    const count = nodes.length;
    const tree = Buffer.alloc(count * 6);
    nodes.forEach((rec, i) => rec.forEach((r, bit) => {
        const v = r === null ? count : typeof r === 'number' ? r : count + 16 + offsets[r.data];
        tree.writeUIntBE(v, i * 6 + bit * 3, 3);
    }));
    const meta = enc({ node_count: count, record_size: 24, ip_version: 6, database_type: 'ipinfo_lite.mmdb', languages: ['en'],
        binary_format_major_version: 2, binary_format_minor_version: 0, build_epoch: 1797120000n, description: { en: 'test' } });
    return Buffer.concat([tree, Buffer.alloc(16), data, MARKER, meta]);
}

const google = { country: 'United States', country_code: 'US', continent: 'North America', continent_code: 'NA', asn: 'AS15169', as_name: 'Google LLC', as_domain: 'google.com' };
const jio = { country: 'India', country_code: 'IN', continent: 'Asia', continent_code: 'AS', asn: 'AS55836', as_name: { pointer: 0 }, as_domain: 'jio.com' };
const DB = buildMmdb([{ cidr: '8.8.8.0/24', data: google }, { cidr: '2405:200::/29', data: jio }], 'Reliance Jio Infocomm Limited');

(async () => {
    // ── the reader ──
    const r = openMmdb(DB);
    assert.strictEqual(r.metadata.ip_version, 6);
    assert.strictEqual(r.metadata.build_epoch, 1797120000);
    assert.deepStrictEqual(r.lookup('8.8.8.8'), { data: google, prefix: 24 });
    assert.deepStrictEqual(r.lookup('::ffff:8.8.8.8'), { data: google, prefix: 24 }, 'an IPv4-mapped address is its IPv4 address');
    assert.strictEqual(r.lookup('8.8.4.4'), null, 'outside every network');
    const v6 = r.lookup('2405:201:4000::1');
    assert.strictEqual(v6.data.as_name, 'Reliance Jio Infocomm Limited', 'a pointer resolves');
    assert.strictEqual(v6.data.asn, 'AS55836');
    assert.strictEqual(v6.prefix, 29);
    assert.strictEqual(r.lookup('not an address'), null);
    assert.strictEqual(r.lookup('2001:db8::1'), null);
    assert.deepStrictEqual([...addressBytes('::1.2.3.4')].slice(12), [1, 2, 3, 4]);
    assert.throws(() => openMmdb(Buffer.from('nothing here')), /not a MaxMind DB/);

    // ── the refresh ──
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ip-lite-'));
    const warned = [];
    const log = { log() {}, warn: (m) => warned.push(m) };
    let token = '';
    let answer = { ok: true, status: 200, arrayBuffer: async () => DB.buffer.slice(DB.byteOffset, DB.byteOffset + DB.length) };
    const asked = [];
    const lite = createIpLite({ dataDir, token: () => token, log, fetch: async (u) => { asked.push(u); return answer; } });
    assert.deepStrictEqual(await lite.refresh(), { ok: false, reason: 'no IPinfo token (NET_IPINFO_TOKEN)' });
    assert.strictEqual(asked.length, 0, 'nothing fetched without a token');
    assert.strictEqual(lite.lookup('8.8.8.8'), null, 'nothing loaded');
    token = 'secret-token-123';
    answer = { ok: false, status: 403, arrayBuffer: async () => new ArrayBuffer(0) };
    const refused = await lite.refresh();
    assert.strictEqual(refused.ok, false);
    assert.ok(warned.every((m) => !m.includes('secret-token-123')), 'the token never reaches the log');
    answer = { ok: true, status: 200, arrayBuffer: async () => DB.buffer.slice(DB.byteOffset, DB.byteOffset + DB.length) };
    assert.deepStrictEqual(await lite.refresh(), { ok: true, bytes: DB.length });
    assert.ok(asked.every((u) => u.startsWith('https://ipinfo.io/data/ipinfo_lite.mmdb?token=')));
    assert.ok(fs.existsSync(path.join(dataDir, 'ipinfo', 'ipinfo_lite.mmdb')), 'the file is kept for the next start');
    assert.deepStrictEqual(lite.lookup('8.8.8.8'), { country_code: 'US', country: 'United States', continent_code: 'NA', asn: 'AS15169', as_name: 'Google LLC', as_domain: 'google.com', prefix: 24 });
    assert.strictEqual(lite.status().built_at, new Date(1797120000 * 1000).toISOString());
    // A wrong file is refused and the good one stays in use.
    answer = { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(4096) };
    assert.strictEqual((await lite.refresh()).ok, false);
    assert.strictEqual(lite.lookup('8.8.8.8').asn, 'AS15169', 'the database in use is kept');
    // A new start reads the kept file without downloading.
    const again = createIpLite({ dataDir, token: () => '', log, fetch: async () => { throw new Error('no fetch expected'); } });
    again.start(); again.stop();
    assert.strictEqual(again.lookup('2405:200::9').asn, 'AS55836');

    // ── the route ──
    const app = express();
    app.use('/api/net', createNetRoutes(null, (_q, _s, n) => n(), { ipLite: lite, reverse: async () => { throw new Error('no resolver expected'); }, fetch: async () => { throw new Error('no outside call expected'); } }));
    const empty = express();
    empty.use('/api/net', createNetRoutes(null, (_q, _s, n) => n(), { ipLite: createIpLite({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'ip-lite-empty-')), log }) }));
    const servers = [app.listen(0, '127.0.0.1'), empty.listen(0, '127.0.0.1')];
    await Promise.all(servers.map((s) => new Promise((ok) => s.once('listening', ok))));
    const get = async (s, p) => { const res = await fetch(`http://127.0.0.1:${s.address().port}${p}`); return { status: res.status, json: await res.json() }; };
    try {
        const hit = await get(servers[0], '/api/net/ip/2405:201:4000::1?source=offline');
        assert.strictEqual(hit.status, 200, JSON.stringify(hit.json));
        assert.strictEqual(hit.json.source, 'offline');
        assert.deepStrictEqual(hit.json.network, { as: 'AS55836', asname: 'Reliance Jio Infocomm Limited', domain: 'jio.com', prefix: 29 });
        assert.strictEqual(hit.json.geo.countryCode, 'IN');
        assert.match(hit.json.attribution, /IPinfo.*CC BY-SA 4\.0/);
        const miss = await get(servers[0], '/api/net/ip/8.8.4.4?source=offline');
        assert.deepStrictEqual([miss.status, miss.json.network.as], [200, null], 'an unknown address answers with nothing, not an error');
        const name = await get(servers[0], '/api/net/ip/example.org?source=offline');
        assert.strictEqual(name.status, 400, 'a name is never resolved for the offline source');
        const notLoaded = await get(servers[1], '/api/net/ip/8.8.8.8?source=offline');
        assert.deepStrictEqual([notLoaded.status, /not loaded/.test(notLoaded.json.error)], [400, true]);
    } finally {
        servers.forEach((s) => s.close());
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
    console.log('ip offline: the reader, the refresh and the offline source all check out');
})().catch((e) => { console.error(e); process.exit(1); });
