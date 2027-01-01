'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createWriteStream } = require('node:fs');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { MAX_FRAME, bytes, TYPES, problem } = require('../../worker/server/protocol');
// This is a fixed loopback channel, not a URL supplied by a job or a person.
function gatewayPort() {
    const port = Number(process.env.TOOLS_GATEWAY_INTERNAL_PORT || 4001);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('invalid gateway port');
    return port;
}
// A result a node sent back in pieces waits on the gateway; it comes here as a stream, checked as it arrives.
async function fetchResult(f, local, signal, fetchImpl = fetch) {
    if (!/^[a-f0-9]{32}$/.test(f.ref || '') || !Number.isInteger(f.size) || !/^[a-f0-9]{64}$/.test(f.sha256 || '')) throw new Error('invalid remote result');
    const r = await fetchImpl(`http://127.0.0.1:${gatewayPort()}/api/internal/workers/result/${f.ref}`, { signal, redirect: 'error' });
    if (!r.ok || !r.body) throw new Error('remote result unavailable');
    const h = crypto.createHash('sha256');
    let size = 0;
    await pipeline(Readable.fromWeb(r.body), new Transform({ transform(chunk, _e, cb) { size += chunk.length; if (size > f.size) return cb(new Error('remote result too large')); h.update(chunk); cb(null, chunk); } }), createWriteStream(local, { mode: 0o600 }));
    if (size !== f.size || h.digest('hex') !== f.sha256) throw new Error('remote result damaged');
}
async function requestPlacement(id, signal, fetchImpl = fetch) {
    const r = await fetchImpl(`http://127.0.0.1:${gatewayPort()}/api/internal/workers/dispatch`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ job_id: id }), signal, redirect: 'error',
    });
    if (!r.ok) throw new Error('gateway unavailable');
    let size = 0; const chunks = [];
    for await (const chunk of r.body) { size += chunk.length; if (size > MAX_FRAME) throw new Error('placement response too large'); chunks.push(chunk); }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
async function executePlaced({ row, def, context, receipt, request = requestPlacement, fetchRemote = fetchResult, loadAttempts = async () => [], now = Date.now }) {
    let placement = { mode: 'host', attempts: [] };
    if (TYPES.includes(row.type) && row.execution_prefer !== 'host') {
        try { placement = await request(row.id, context.signal); }
        catch {
            placement.attempts = (await loadAttempts()).map(a => ({ ...a, state: a.state === 'running' ? (context.signal.aborted ? 'cancelled' : 'disconnected') : a.state }));
            receipt.attempts = placement.attempts;
            if (context.signal.aborted) throw new Error('cancelled');
            // Whatever the workers did before the gateway went away, the host still runs it.
        }
    }
    receipt.attempts = placement.attempts || [];
    if (placement.mode === 'failed') {
        const last = receipt.attempts.at(-1);
        Object.assign(receipt, { worker: last.worker, location: last.location, took_ms: receipt.attempts.reduce((n, a) => n + a.took_ms, 0) });
        // The person's own fault comes back as the host would say it: the tool's status, code and sentence.
        const fault = problem(placement.problem);
        if (fault) throw Object.assign(new Error(fault.detail), { status: fault.status, code: fault.code, expose: true });
        throw new Error('The remote worker could not complete this job');
    }
    if (placement.mode === 'remote') {
        const last = receipt.attempts.at(-1);
        Object.assign(receipt, { worker: last.worker, location: last.location, took_ms: receipt.attempts.reduce((n, a) => n + a.took_ms, 0) });
        const files = [];
        try {
            for (const [i, f] of placement.result.files.entries()) {
                const local = path.join(context.outDir, `remote-${i}`);
                files.push({ path: local, name: path.basename(f.name), mime: f.mime });
                if (f.ref) await fetchRemote(f, local, context.signal); else await fs.writeFile(local, bytes(f));
            }
            return { files, data: { ...placement.result.data, execution: receipt } };
        } catch (err) {
            for (const f of files) await fs.rm(f.path, { force: true }).catch(() => {});
            if (context.signal.aborted) throw err;
            last.state = 'failed'; // the node's answer did not arrive whole: the host runs it
        }
    }
    const started = now();
    const attempt = { worker: 'host', location: 'host', took_ms: 0, state: 'failed' };
    receipt.attempts.push(attempt);
    Object.assign(receipt, { worker: 'host', location: 'host' });
    try {
        const out = await def.run(context);
        attempt.state = 'succeeded';
        return { ...out, data: { ...(out?.data || {}), execution: receipt } };
    } finally {
        attempt.took_ms = now() - started;
        if (context.signal.aborted) attempt.state = 'cancelled';
        receipt.took_ms = receipt.attempts.reduce((n, a) => n + a.took_ms, 0);
    }
}
module.exports = { executePlaced, requestPlacement, fetchResult };
