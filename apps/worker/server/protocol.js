'use strict';
const crypto = require('node:crypto');
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_FRAME = 48 * 1024 * 1024;
const TYPES = ['img.process', 'docs.process', 'audio.process'];
// Network probes a node runs from where it stands (probes.js). Sent apart from TYPES, so an older gateway ignores them.
const PROBES = ['net.ping', 'net.trace', 'net.mtr'];
const hash = token => crypto.createHash('sha256').update(token).digest('hex');
const signature = (key, id, timestamp, nonce) => crypto.createHmac('sha256', key).update(`${id}\n${timestamp}\n${nonce}`).digest('hex');
function sign(token, id) {
    const timestamp = String(Date.now()), nonce = crypto.randomBytes(16).toString('hex');
    return { authorization: `Bearer ${token}`, 'x-worker-id': id, 'x-worker-time': timestamp, 'x-worker-nonce': nonce, 'x-worker-signature': signature(token, id, timestamp, nonce) };
}
function verify(key, headers, now = Date.now()) {
    const id = headers['x-worker-id'], ts = headers['x-worker-time'], nonce = headers['x-worker-nonce'], sig = headers['x-worker-signature'];
    if (!/^wrk_[a-f0-9]{24}$/.test(id || '') || !/^\d{13}$/.test(ts || '') || Math.abs(now - Number(ts)) > 30000 || !/^[a-f0-9]{32}$/.test(nonce || '') || !/^[a-f0-9]{64}$/.test(sig || '')) return false;
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(headers.authorization || '')?.[1];
    if (!token || !crypto.timingSafeEqual(Buffer.from(hash(token), 'hex'), Buffer.from(key, 'hex'))) return false;
    return crypto.timingSafeEqual(Buffer.from(signature(token, id, ts, nonce), 'hex'), Buffer.from(sig, 'hex'));
}
function bytes(file) {
    if (!file || typeof file.bytes !== 'string' || file.bytes.length > Math.ceil(MAX_BYTES / 3) * 4) throw new Error('invalid file bytes');
    const b = Buffer.from(file.bytes, 'base64');
    if (!b.length || b.length > MAX_BYTES || b.toString('base64') !== file.bytes) throw new Error('file exceeds worker transfer limit');
    return b;
}
// A fault of the person's own file or options, as a tool says it on the host: a 4xx it chose, its tools.* code and
// its sentence. Cancel (409), too many (429) and timeouts (408) are never the person's fault here.
function problem(p) {
    if (!p || typeof p !== 'object' || !Number.isInteger(p.status) || p.status < 400 || p.status > 499 || [408, 409, 429].includes(p.status)) return null;
    if (typeof p.code !== 'string' || !/^tools\.[a-z0-9_.]{1,80}$/.test(p.code) || p.code === 'tools.job.cancelled') return null;
    if (typeof p.detail !== 'string' || !p.detail.trim() || p.detail.length > 500 || /[\u0000-\u001f\u007f]/.test(p.detail)) return null;
    return { status: p.status, code: p.code, detail: p.detail };
}
module.exports = { MAX_BYTES, MAX_FRAME, TYPES, PROBES, hash, sign, verify, bytes, problem };
