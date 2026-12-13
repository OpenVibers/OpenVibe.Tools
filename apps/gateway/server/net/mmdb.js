'use strict';
// ═══════════════════════════════════════════════════════════════
// A MaxMind DB (.mmdb) reader, read-only, from one Buffer (12-13). The format is open
// (https://maxmind.github.io/MaxMind-DB/): a binary search tree over the address's bits, a data section of typed
// values, and a metadata map at the end. IPinfo Lite ships as one (net/ip-lite.js). No dependency: the file is opened
// once and every lookup walks at most 128 nodes and decodes one small map.
// ═══════════════════════════════════════════════════════════════
const net = require('net');

const MARKER = Buffer.concat([Buffer.from([0xab, 0xcd, 0xef]), Buffer.from('MaxMind.com')]);

/** The value at off (pointers resolved against base): → [value, next offset]. */
function decode(buf, off, base, depth = 0) {
    if (depth > 64) throw new Error('mmdb: nested too deep');
    if (off >= buf.length) throw new Error('mmdb: read past the end');
    const ctrl = buf[off++];
    let type = ctrl >> 5;
    if (type === 1) {
        const ss = (ctrl >> 3) & 3, vvv = ctrl & 7;
        let p;
        if (ss === 0) { p = (vvv << 8) | buf[off]; off += 1; }
        else if (ss === 1) { p = ((vvv << 16) | (buf[off] << 8) | buf[off + 1]) + 2048; off += 2; }
        else if (ss === 2) { p = (vvv * 0x1000000 + (buf[off] << 16) + (buf[off + 1] << 8) + buf[off + 2]) + 526336; off += 3; }
        else { p = buf.readUInt32BE(off); off += 4; }
        return [decode(buf, base + p, base, depth + 1)[0], off];
    }
    if (type === 0) type = 7 + buf[off++];
    let size = ctrl & 0x1f;
    if (type !== 14) {
        if (size === 29) size = 29 + buf[off++];
        else if (size === 30) { size = 285 + buf.readUInt16BE(off); off += 2; }
        else if (size === 31) { size = 65821 + (buf[off] << 16) + (buf[off + 1] << 8) + buf[off + 2]; off += 3; }
    }
    const uint = () => { let v = 0; for (let i = 0; i < size; i++) v = v * 256 + buf[off + i]; return v; };
    switch (type) {
        case 2: return [buf.toString('utf8', off, off + size), off + size];
        case 3: return [buf.readDoubleBE(off), off + 8];
        case 4: return [Buffer.from(buf.subarray(off, off + size)), off + size];
        case 5: case 6: case 9: case 10: return [uint(), off + size];
        case 8: { let v = uint(); if (size === 4 && v >= 0x80000000) v -= 0x100000000; return [v, off + size]; }
        case 7: {
            const out = {};
            for (let i = 0; i < size; i++) {
                const [k, a] = decode(buf, off, base, depth + 1);
                const [v, b] = decode(buf, a, base, depth + 1);
                out[k] = v; off = b;
            }
            return [out, off];
        }
        case 11: {
            const out = [];
            for (let i = 0; i < size; i++) { const [v, b] = decode(buf, off, base, depth + 1); out.push(v); off = b; }
            return [out, off];
        }
        case 14: return [size !== 0, off];
        case 15: return [buf.readFloatBE(off), off + 4];
        default: throw new Error(`mmdb: unknown data type ${type}`);
    }
}

/** An address as its bytes (4 or 16), an IPv4-mapped IPv6 address as its IPv4 bytes; null for anything else. */
function addressBytes(ip) {
    ip = String(ip || '').trim();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
    if (mapped) ip = mapped[1];
    const kind = net.isIP(ip);
    if (kind === 4) return Buffer.from(ip.split('.').map(Number));
    if (kind !== 6) return null;
    let s = ip.replace(/%.*$/, '');
    const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
    if (v4) { const b = v4[1].split('.').map(Number); s = s.slice(0, -v4[1].length) + ((b[0] << 8) | b[1]).toString(16) + ':' + ((b[2] << 8) | b[3]).toString(16); }
    const [head, tail] = s.includes('::') ? s.split('::') : [s, null];
    const h = head ? head.split(':') : [];
    const t = tail ? tail.split(':') : [];
    const groups = tail === null ? h : [...h, ...Array(8 - h.length - t.length).fill('0'), ...t];
    if (groups.length !== 8) return null;
    const out = Buffer.alloc(16);
    groups.forEach((g, i) => out.writeUInt16BE(parseInt(g || '0', 16), i * 2));
    return out;
}

/** Open a database held in buf: → { metadata, lookup(ip) → { data, prefix } | null }. Throws on a file that is not one. */
function openMmdb(buf) {
    const at = buf.lastIndexOf(MARKER);
    if (at < 0) throw new Error('mmdb: not a MaxMind DB file (no metadata marker)');
    const metaStart = at + MARKER.length;
    const metadata = decode(buf, metaStart, metaStart)[0];
    const nodeCount = Number(metadata.node_count), recordSize = Number(metadata.record_size), ipVersion = Number(metadata.ip_version);
    if (!Number.isInteger(nodeCount) || nodeCount < 1 || ![24, 28, 32].includes(recordSize) || ![4, 6].includes(ipVersion)) {
        throw new Error('mmdb: metadata without node_count, record_size 24/28/32 and ip_version 4/6');
    }
    const nodeBytes = (recordSize * 2) / 8;
    const treeSize = nodeBytes * nodeCount;
    if (treeSize + 16 > at) throw new Error('mmdb: the search tree runs past the data');
    const dataStart = treeSize + 16;
    const record = (node, bit) => {
        const o = node * nodeBytes;
        if (recordSize === 24) { const b = o + bit * 3; return (buf[b] << 16) | (buf[b + 1] << 8) | buf[b + 2]; }
        if (recordSize === 28) {
            return bit === 0 ? (((buf[o + 3] & 0xf0) << 20) | (buf[o] << 16) | (buf[o + 1] << 8) | buf[o + 2])
                : (((buf[o + 3] & 0x0f) << 24) | (buf[o + 4] << 16) | (buf[o + 5] << 8) | buf[o + 6]);
        }
        return buf.readUInt32BE(o + bit * 4);
    };
    // An IPv4 address in an IPv6 tree starts where ::/96 ends.
    let v4Start = 0;
    if (ipVersion === 6) { for (let i = 0; i < 96 && v4Start < nodeCount; i++) v4Start = record(v4Start, 0); }

    function lookup(ip) {
        const bytes = addressBytes(ip);
        if (!bytes) return null;
        if (bytes.length === 16 && ipVersion === 4) return null;
        let node = bytes.length === 4 && ipVersion === 6 ? v4Start : 0;
        const bits = bytes.length * 8;
        let depth = 0;
        for (; depth < bits && node < nodeCount; depth++) node = record(node, (bytes[depth >> 3] >> (7 - (depth & 7))) & 1);
        if (node <= nodeCount) return null;   // == nodeCount: no data for it
        const offset = dataStart + (node - nodeCount - 16);
        if (offset >= at) throw new Error('mmdb: a record points past the data');
        return { data: decode(buf, offset, dataStart)[0], prefix: depth };
    }
    return { metadata, lookup };
}

module.exports = { openMmdb, addressBytes, decode, MARKER };
