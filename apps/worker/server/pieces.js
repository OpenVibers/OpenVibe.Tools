'use strict';
// Big files move in 1 MiB pieces over the signed channel, both ways. The receiver pulls each piece, checks its
// sha256, pulls a broken or lost piece again (never the whole file) and checks the whole file's sha256 at the end.
// At most WINDOW pieces are in flight, so neither side ever holds a whole file in memory.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const PIECE = 1024 * 1024, HEAD = 54, WINDOW = 4, TRIES = 3;
const E = (message, code) => Object.assign(new Error(message), { code, nodeFault: true });
const count = size => Math.ceil(size / PIECE);
const sha = data => crypto.createHash('sha256').update(data).digest();
// Frame: job id (16 bytes), side (0 = into the node, 1 = back from it), file, piece (uint32), sha256 of the data, data.
function frame(id, side, file, piece, data) {
    const head = Buffer.alloc(HEAD);
    Buffer.from(id, 'hex').copy(head, 0); head[16] = side; head[17] = file; head.writeUInt32BE(piece, 18); sha(data).copy(head, 22);
    return Buffer.concat([head, data]);
}
function parse(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < HEAD || buf.length > HEAD + PIECE) return null;
    const data = buf.subarray(HEAD);
    return { id: buf.toString('hex', 0, 16), side: buf[16], file: buf[17], piece: buf.readUInt32BE(18), data, ok: sha(data).equals(buf.subarray(22, HEAD)) };
}
const valid = m => /^[a-f0-9]{32}$/.test(m?.id || '') && [0, 1].includes(m.side) && Number.isInteger(m.file) && m.file >= 0 && m.file < 256 && Number.isInteger(m.piece) && m.piece >= 0 && m.piece < 2 ** 32;
// One per connection: the pieces this side is waiting for.
function createLink({ send, timeoutMs = 30000 }) {
    const waiting = new Map();
    const key = (id, side, file, piece) => `${id}:${side}:${file}:${piece}`;
    function pull(id, side, file, piece) {
        return new Promise((resolve, reject) => {
            const k = key(id, side, file, piece);
            const timer = setTimeout(() => { waiting.delete(k); reject(E('piece timeout', 'worker.piece_timeout')); }, timeoutMs);
            waiting.set(k, { resolve, reject, timer });
            send({ type: 'pull', id, side, file, piece });
        });
    }
    function arrive(buf) {
        const p = parse(buf), k = p && key(p.id, p.side, p.file, p.piece), w = k && waiting.get(k);
        if (!w) return false;
        waiting.delete(k); clearTimeout(w.timer); w.resolve(p);
        return true;
    }
    function drop(id, err = E('cancelled', 'worker.cancelled')) {
        for (const [k, w] of waiting) if (!id || k.startsWith(`${id}:`)) { waiting.delete(k); clearTimeout(w.timer); w.reject(err); }
    }
    return { pull, arrive, drop, size: () => waiting.size };
}
// Pull one file into `file`; `pull(piece)` asks the other side for it.
async function receive({ pull, size, sha256, file, signal }) {
    const fh = await fs.open(file, 'w', 0o600), whole = crypto.createHash('sha256'), inflight = new Map(), n = count(size);
    async function get(i) {
        const want = Math.min(PIECE, size - i * PIECE);
        for (let t = 1; ; t++) {
            if (signal?.aborted) throw E('cancelled', 'worker.cancelled');
            try {
                const p = await pull(i);
                if (p.ok && p.data.length === want) return p.data;
                if (t >= TRIES) throw E('piece checksum', 'worker.checksum');
            } catch (err) { if (err.code !== 'worker.piece_timeout' || t >= TRIES) throw err; }
        }
    }
    try {
        for (let i = 0, next = 0; i < n; i++) {
            while (next < n && next < i + WINDOW) { const p = get(next); p.catch(() => {}); inflight.set(next++, p); }
            const data = await inflight.get(i); inflight.delete(i);
            whole.update(data);
            await fh.write(data, 0, data.length, i * PIECE);
        }
    } finally { await fh.close(); }
    if (whole.digest('hex') !== sha256) throw E('file checksum', 'worker.checksum');
}
async function read(file, piece, size) {
    const at = piece * PIECE, len = Math.min(PIECE, size - at);
    if (!(len > 0)) throw new Error('no such piece');
    const fh = await fs.open(file, 'r');
    try { const b = Buffer.alloc(len); const { bytesRead } = await fh.read(b, 0, len, at); if (bytesRead !== len) throw new Error('short piece'); return b; }
    finally { await fh.close(); }
}
async function digest(file) {
    const h = crypto.createHash('sha256');
    for await (const chunk of require('node:fs').createReadStream(file, { highWaterMark: PIECE })) h.update(chunk);
    return h.digest('hex');
}
module.exports = { PIECE, HEAD, WINDOW, count, frame, parse, valid, createLink, receive, read, digest };
