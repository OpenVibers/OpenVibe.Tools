'use strict';
// Network probes run on an official node, which stands in a home network. Outbound only. The name is resolved here,
// then the same egress guard as the server's runs on every answer (apps/_shared/egress.js: no private, shared
// 100.64/10, link-local, loopback, multicast or ULA address), and on top of it this node refuses its own addresses
// (every interface, and the public v4 and v6 the gateway sees; for v6 the whole /48 the home's prefix sits in) and
// its default gateways. Until the node knows its public IPv4 it refuses every probe. Only the checked address is dialled.
// A trace (mtr, as on the server: net/trace.js) gives back only the hops from the first public one that is not this
// node's own: the routers inside the home are cut, and no hop is looked up by name here.
const fs = require('node:fs');
const https = require('node:https');
const net = require('node:net');
const os = require('node:os');
const { createEgress, isPublicAddress, embeddedV4, TargetRefused } = require('../../_shared/egress');
const { tcpPing } = require('../../gateway/server/net/ping');
const { createTracer, outsideHome } = require('../../gateway/server/net/trace');
const { PROBES } = require('./protocol');

/** Next hops in /proc/net/route (little-endian hex) and /proc/net/ipv6_route. */
function gatewaysFrom(v4 = '', v6 = '') {
    const out = [];
    for (const line of String(v4).split('\n').slice(1)) {
        const hex = line.trim().split(/\s+/)[2];
        if (/^[0-9A-Fa-f]{8}$/.test(hex || '') && !/^0+$/.test(hex)) out.push([...Buffer.from(hex, 'hex').reverse()].join('.'));
    }
    for (const line of String(v6).split('\n')) {
        const hex = line.trim().split(/\s+/)[4];
        if (/^[0-9a-f]{32}$/i.test(hex || '') && !/^0+$/.test(hex)) out.push(hex.match(/.{4}/g).join(':'));
    }
    return out;
}
const readProc = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };

/** The public address the gateway sees for this node over one family (the My IP tool's run API), or null. */
function seenBy(gateway) {
    return (family) => new Promise((resolve) => {
        const req = https.request(new URL('/api/v1/tools/myip/run', gateway), { method: 'POST', family, timeout: 8000, headers: { 'content-type': 'application/json', accept: 'application/json' } }, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (d) => { body += d; if (body.length > 8192) req.destroy(); });
            res.on('end', () => { try { const ip = JSON.parse(body).result.data.ip; resolve(net.isIP(ip) === family ? ip : null); } catch { resolve(null); } });
        });
        req.on('timeout', () => req.destroy());
        req.on('error', () => resolve(null));
        req.end(JSON.stringify({ input: {} }));
    });
}

const TRACES = { 'net.trace': 'trace', 'net.mtr': 'mtr' };
const hasMtr = () => fs.existsSync(process.env.NET_MTR_BIN || '/usr/bin/mtr');

function createProbes({ gateway, tracer = createTracer(), canTrace = hasMtr(), whoami = seenBy(gateway), interfaces = os.networkInterfaces, gateways = () => gatewaysFrom(readProc('/proc/net/route'), readProc('/proc/net/ipv6_route')), lookup, tcpConnect, gapMs, max = 4, refreshMs = 10 * 60000, now = Date.now } = {}) {
    let own = null, learned = 0, running = 0;
    async function self() {
        if (own && now() - learned < refreshMs) return own;
        const [v4, v6] = await Promise.all([whoami(4), whoami(6)]);
        if (!v4) throw Object.assign(new Error('this node does not know its public address yet'), { code: 'worker.fault' });
        const block = new net.BlockList();
        const add = (ip) => { if (net.isIPv4(ip)) block.addAddress(ip, 'ipv4'); else if (net.isIPv6(ip)) block.addSubnet(ip.replace(/%.*$/, ''), 48, 'ipv6'); };
        for (const list of Object.values(interfaces() || {})) for (const a of list || []) add(a.address);
        for (const ip of [v4, v6, ...gateways()]) if (ip) add(ip);
        own = block; learned = now();
        return own;
    }
    const mine = (block, ip) => {
        const v4 = net.isIPv4(ip) ? ip : embeddedV4(ip);
        return (v4 && block.check(v4, 'ipv4')) || (net.isIPv6(ip) && block.check(ip, 'ipv6'));
    };
    // A node without mtr offers the ping only.
    const kinds = PROBES.filter((k) => !TRACES[k] || canTrace);
    async function run(kind, input) {
        if (!kinds.includes(kind)) throw Object.assign(new Error('probe refused'), { code: 'worker.fault' });
        const { target, count, family = 4 } = input || {};
        const shape = TRACES[kind] ? family === 4 || family === 6 : Number.isInteger(count) && count >= 1 && count <= 10;
        if (typeof target !== 'string' || !target || target.length > 253 || !shape) throw Object.assign(new Error('invalid probe'), { code: 'worker.fault' });
        if (running >= max) throw Object.assign(new Error('busy'), { code: 'worker.fault' });
        running++;
        try {
            const block = await self();
            const outside = (ip) => isPublicAddress(ip) && !mine(block, ip);
            const egress = createEgress({ isAllowed: outside, ...(lookup && { lookup }), ...(tcpConnect && { tcpConnect }) });
            const dest = await egress.resolve(target, { prefer: TRACES[kind] ? family : 4 });
            if (TRACES[kind]) {
                const { hops, reached, probes } = await tracer.run(TRACES[kind], dest);
                return { ip: dest.address, reached, probes, hops: outsideHome(hops, outside) };
            }
            return { ip: dest.address, results: await tcpPing(egress, dest.address, count, gapMs === undefined ? {} : { gapMs }) };
        } catch (err) {
            if (err instanceof TargetRefused) throw Object.assign(new Error('refused'), { code: 'worker.refused' });
            throw Object.assign(new Error('probe failed'), { code: 'worker.fault' });
        } finally { running--; }
    }
    return { run, kinds };
}

module.exports = { createProbes, gatewaysFrom };
